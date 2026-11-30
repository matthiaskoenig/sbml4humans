"""Bound remote metadata lookups independently from the API thread pool."""

import asyncio
import functools
import logging
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any, Literal

import requests
from pymetadata.webservices.webservice import get_session
from requests.adapters import HTTPAdapter

from sbml4humans import isolation


logger = logging.getLogger(__name__)

METADATA_BUDGET = isolation.Budget(
    name="metadata",
    timeout=15.0,
    memory=512 * 1024**2,
    variable="",
    concurrency=3,
    waiting=3,
)
MAX_RESOURCE_RESPONSE = 256 * 1024
MAX_STRUCTURE_RESPONSE = 1024 * 1024
UPSTREAM_TIMEOUT = (2, 3)
Kind = Literal["resource", "structure"]


class MetadataUnavailable(RuntimeError):
    """A temporarily unavailable annotation result."""


class MetadataWorkers:
    """Share in-flight keys before admitting work to a dedicated executor."""

    def __init__(self, capacity: int) -> None:
        """Size the executor to the maximum total running and waiting lookups."""
        self._capacity = capacity
        self._lock = threading.Lock()
        self._pending: dict[tuple[Kind, str], Future[Any]] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=capacity, thread_name_prefix="metadata"
        )

    def close(self) -> None:
        """Join the bounded executor, for shutdown and isolated tests."""
        self._executor.shutdown()

    async def lookup[T](self, key: tuple[Kind, str], task: Callable[[], T]) -> T:
        """Wait for one lookup without claiming a FastAPI threadpool slot."""
        with self._lock:
            future = self._pending.get(key)
            started = future is None
            if future is None:
                if len(self._pending) >= self._capacity:
                    raise MetadataUnavailable("Metadata is busy. Try again shortly.")
                future = self._executor.submit(task)
                self._pending[key] = future
        if started:
            future.add_done_callback(lambda done: self._forget(key, done))
        # A departing caller must not cancel work another caller is using.
        async_future = asyncio.wrap_future(future)
        try:
            return await asyncio.shield(async_future)
        except asyncio.CancelledError:
            # Consume a later exception when this caller no longer observes the Future.
            async_future.add_done_callback(
                lambda done: None if done.cancelled() else done.exception()
            )
            raise

    def _forget(self, key: tuple[Kind, str], future: Future[Any]) -> None:
        with self._lock:
            if self._pending.get(key) is future:
                del self._pending[key]


@functools.cache
def metadata_workers() -> MetadataWorkers:
    """Get the independent process waiter pool for this server."""
    return MetadataWorkers(isolation.admission_capacity(METADATA_BUDGET))


class _ShortRequests(HTTPAdapter):
    """Give the metadata library time to use stale cache under the hard job deadline."""

    def send(
        self,
        request: requests.PreparedRequest,
        stream: bool = False,
        timeout: Any = None,
        verify: Any = True,
        cert: Any = None,
        proxies: Any = None,
    ) -> requests.Response:
        """Use short connect and read deadlines without upstream retries."""
        return super().send(
            request,
            stream=stream,
            timeout=UPSTREAM_TIMEOUT if timeout is None else timeout,
            verify=verify,
            cert=cert,
            proxies=proxies,
        )


def _configure_transport() -> None:
    session = get_session()
    # Avoid reading netrc credentials or forwarding metadata to ambient proxies.
    session.trust_env = False
    session.max_redirects = 3
    for prefix in ("https://", "http://"):
        session.get_adapter(prefix).close()
        session.mount(prefix, _ShortRequests(max_retries=0))


def _metadata_job(
    job: tuple[Kind, str],
) -> Iterator[tuple[str, bytes | None]]:
    # Provider logs contain request inputs and URLs. Only the parent logs a fixed outcome.
    logging.disable(logging.CRITICAL)
    kind, value = job
    try:
        from sbml4humans.annotations import ChebiQuery, resolve_resource

        _configure_transport()
        if kind == "resource":
            result = resolve_resource(value).model_dump_json().encode()
            maximum = MAX_RESOURCE_RESPONSE
        else:
            result = ChebiQuery.structure(value)
            maximum = MAX_STRUCTURE_RESPONSE
        if result is not None and len(result) > maximum:
            yield "unavailable", None
        else:
            yield "value", result
    except MemoryError:
        raise
    except ValueError:
        yield ("invalid" if kind == "resource" else "unavailable"), None
    except Exception:
        # The isolation layer includes the traceback from uncaught exceptions.
        yield "unavailable", None


def fetch_metadata(kind: Kind, value: str) -> bytes | None:
    """Run one cancellable child with an absolute time and address-space budget."""
    run = isolation.run_isolated(_metadata_job, (kind, value), METADATA_BUDGET)
    if run.interruption is not None or not run.results:
        raise MetadataUnavailable("The metadata service did not respond in time.")
    status, result = run.results[0]
    if status == "invalid":
        raise ValueError("The annotation resource could not be recognized.")
    if status == "unavailable":
        logger.warning("An annotation provider did not return a usable response.")
        raise MetadataUnavailable("The metadata service could not be reached.")
    return result
