"""The http api of sbml4humans.

Served with `uvicorn sbml4humans.api:api`.

Failures use HTTP status codes and a shared errors/warnings/info payload.
Source identifiers, query values and tracebacks are excluded from error payloads
and application logs. Busy validation retains its typed skipped response with
HTTP 503 and Retry-After. Private source responses use Cache-Control: no-store.

The body of a request is read up to `limits.MAX_CONTENT_SIZE`
(`BodyLimitMiddleware`), so that the size of an upload does not depend on the
proxy in front of the api, and the url of `GET /api/url` is downloaded from
public addresses alone (`download.py`).

Compression: a response of at least `GZIP_MINIMUM_SIZE` bytes is gzipped for a
client which accepts it. The report of an example is built once and kept
gzipped (`example_report_gzip`), so that a request for it is answered without
building or compressing it again.

The report of a source of a request and the validation of libsbml of it both
run in a child process bounded in time and memory (`isolation.py`), waited for
in a thread of a limiter of their own (`report_limiter`, `validation_limiter`),
so that they never hold a thread of the other endpoints, and cancelled when
their client disconnects (`run_report`, `run_validation`): the child is killed
and the admission freed at once. Work beyond the admission of the server is
busy: a report says so as an error of the contract, since the report is the
answer of its request, a validation as a `ValidationResponse` without entries,
since it is one part of a page the frontend shows without it. The ODE file of a
source of a request (`/api/ode/...`) reads that source through sbmlsim-core and
libsbml as well, so it is admitted, run and cancelled by `run_report` with the
budget of the reports; the file of an example is written in the process of the
server, as its report is.

A report endpoint answers the gzipped JSON of its `ReportResponse`, which was
written once where the report was built: by pydantic in the child of a request
(`report.report_gzip_for_bytes`) or in the server for an example
(`example_report_gzip`). The JSON applies the configuration of the model:
camelCase keys and an infinite value or a value which is not a number as the
strings `"Infinity"`, `"-Infinity"` and `"NaN"`. `report_response` sends those
bytes to a client which accepts gzip and the JSON to one which does not.

The validation of a source is answered by endpoints of its own below
`/api/validation/`, which take the sources of the report endpoints with their
limits and their trust and answer a `ValidationResponse`, so that a report is
shown before its validation has ended. The validation of an example is kept
(`example_validations`) unless a limit ended it.
"""

import asyncio
import contextlib
import gzip
import io
import json
import logging
import tempfile
import threading
import time
from collections.abc import AsyncGenerator, Callable, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from pathlib import Path
from typing import Annotated, Any, BinaryIO

import httpx
from anyio import CapacityLimiter, create_task_group, to_thread
from anyio.lowlevel import RunVar
from fastapi import Depends, FastAPI, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import RequestResponseEndpoint
from starlette.middleware.gzip import GZipMiddleware
from starlette.responses import Response, StreamingResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from sbml4humans import __version__, isolation, limits, native
from sbml4humans.annotations import (
    CHEBI_ID,
    MAX_RESOURCE_LENGTH,
    AnnotationResource,
    MetadataUnavailable,
    lookup_resource,
    lookup_structure,
)
from sbml4humans.biomodels import (
    MAX_OFFSET as BIOMODELS_MAX_OFFSET,
)
from sbml4humans.biomodels import (
    MAX_QUERY_LENGTH as BIOMODELS_MAX_QUERY_LENGTH,
)
from sbml4humans.biomodels import (
    BioModelsDetail,
    BioModelsNotFound,
    BioModelsQueryError,
    BioModelsResults,
    BioModelsUnavailable,
    CurationFilter,
    biomodels,
)
from sbml4humans.download import DownloadTimeoutError, UrlNotAllowedError, download_path
from sbml4humans.example_catalog import (
    CatalogRelease,
    CatalogResponse,
    CatalogUnavailable,
    NoCatalogRelease,
    example_catalog,
)
from sbml4humans.examples import (
    ExampleMetaData,
    load_examples,
    ode_for_example,
    validation_for_example,
)
from sbml4humans.http_policy import HTTPPolicyMiddleware
from sbml4humans.limits import ContentTooLargeError, format_size
from sbml4humans.model import ReportResponse, ValidationResponse
from sbml4humans.report import (
    REPORT_GZIP_LEVEL as GZIP_LEVEL,
)
from sbml4humans.report import (
    OdeFile,
    ReportInterruptedError,
    Work,
    isolated_report_for_path,
    ode_for_bytes,
    report_gzip_for_bytes,
    source_path,
    validation_for_bytes,
)
from sbml4humans.sourcecache import (
    SOURCE_HEADER,
    SourceSnapshotExpiredError,
    snapshot_path,
    snapshot_store,
    source_key,
)
from sbml4humans.uploads import (
    CLEANUP_INTERVAL,
    Upload,
    UploadNotFoundError,
    UploadStore,
    UploadStoreFullError,
    upload_store,
)
from sbml4humans.workcache import CachedWork, WorkCache


logger = logging.getLogger(__name__)

# responses below this size are sent as they are, in bytes
GZIP_MINIMUM_SIZE = 1000
# completed example artifacts are bounded by both entries and compressed bytes
EXAMPLE_CACHE_SIZE = 32


class ExampleNotFoundError(KeyError):
    """Raised for an unknown example id."""

    def __init__(self, example_id: str) -> None:
        """Create the error for the unknown example id."""
        super().__init__(example_id)
        self.example_id = example_id

    def __str__(self) -> str:
        """Message for the frontend."""
        return f"example for id does not exist '{self.example_id}'"


class ValidationBusyError(Exception):
    """Validation has no worker capacity; keep its typed skipped response."""


class SourceReceiveTimeoutError(TimeoutError):
    """A client exhausted the request body deadline."""


async def remove_expired_uploads(store: UploadStore) -> None:
    """Delete the expired uploads now and every `CLEANUP_INTERVAL`.

    A failure of one cleanup is logged, the next one runs: the loop ends only with
    the api.
    """
    while True:
        try:
            await asyncio.to_thread(store.remove_expired)
        except Exception:
            logger.exception("The cleanup of the expired uploads failed")
        await asyncio.sleep(CLEANUP_INTERVAL)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
    """Read the examples on startup, and delete the expired uploads while the api runs.

    The examples are read and the forkserver of the validations is started on
    startup, so that the first requests are fast.
    """
    native._reader()
    load_examples()
    isolation.start_forkserver()
    cleanups = [
        asyncio.create_task(remove_expired_uploads(store))
        for store in (upload_store(), snapshot_store())
    ]
    try:
        yield
    finally:
        for cleanup in cleanups:
            cleanup.cancel()
        await asyncio.gather(*cleanups, return_exceptions=True)


class ApiErrorResponse(BaseModel):
    """A safe HTTP failure without source identifiers or diagnostic traces."""

    errors: list[str]
    warnings: list[str]
    info: dict[str, str]


ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    status: {"model": ApiErrorResponse, "description": HTTPStatus(status).phrase}
    for status in (400, 403, 404, 405, 408, 410, 413, 422, 429, 500, 502, 503, 504)
}
ERROR_RESPONSES[503] = {
    "model": ApiErrorResponse | ValidationResponse,
    "description": "Server capacity exhausted; validation may return skipped=busy.",
}


api = FastAPI(
    title="sbml4humans",
    description="sbml4humans backend api",
    version=__version__,
    responses=ERROR_RESPONSES,
    terms_of_service="https://github.com/matthiaskoenig/sbml4humans/blob/main/frontend/privacy_notice.md",
    contact={
        "name": "Matthias König",
        "url": "https://livermetabolism.com",
        "email": "konigmatt@googlemail.com",
    },
    license_info={
        "name": "MIT",
        "url": "https://opensource.org/license/MIT",
    },
    openapi_tags=[
        {"name": "examples", "description": "Query examples."},
        {"name": "reports", "description": "Create report data."},
        {
            "name": "validation",
            "description": "Validate the source of a report with libsbml.",
        },
        {"name": "metadata", "description": "Query metadata."},
    ],
    lifespan=lifespan,
)


def error_response(request: Request, exc: Exception) -> JSONResponse:
    """Return meaningful HTTP failures without source URLs, capabilities or traces."""
    if isinstance(exc, ValidationBusyError):
        return JSONResponse(
            ValidationResponse(skipped="busy").model_dump(mode="json", by_alias=True),
            status_code=503,
            headers={"Cache-Control": "no-store", "Retry-After": "5"},
        )
    status, message = 500, "The request could not be completed."
    if isinstance(exc, StarletteHTTPException):
        status = exc.status_code
        message = str(exc.detail) if isinstance(exc.detail, str) else "Invalid request."
    elif isinstance(exc, RequestValidationError):
        status, message = 422, "Invalid request parameters."
    elif isinstance(exc, ContentTooLargeError):
        status, message = 413, str(exc)
    elif isinstance(exc, SourceReceiveTimeoutError):
        status, message = 408, "The source body was not received in time."
    elif isinstance(exc, UrlNotAllowedError):
        status, message = (
            403,
            "The URL is not downloaded: only public HTTP(S) addresses are allowed.",
        )
    elif isinstance(exc, SourceSnapshotExpiredError):
        status, message = 410, str(exc)
    elif isinstance(
        exc, (ExampleNotFoundError, UploadNotFoundError, FileNotFoundError)
    ):
        status, message = 404, "The requested source does not exist or has expired."
    elif isinstance(exc, ReportInterruptedError):
        status = (
            503
            if exc.interruption == "busy"
            else 504
            if exc.interruption == "timeout"
            else 422
        )
        message = str(exc)
    elif isinstance(exc, (DownloadTimeoutError, httpx.TimeoutException, TimeoutError)):
        status, message = 504, "The source service did not respond in time."
    elif isinstance(exc, (httpx.HTTPError, ConnectionError)):
        status, message = (
            502,
            "The source service could not provide the requested content.",
        )
    elif isinstance(exc, UploadStoreFullError):
        status, message = 503, "Source storage is busy. Try again shortly."
    elif isinstance(exc, ValueError):
        status, message = 422, "The source or request is invalid."
    route = request.scope.get("route")
    logger.warning(
        "%s %s failed (%s, HTTP %s)",
        request.method,
        getattr(route, "path", "[unmatched route]"),
        type(exc).__name__,
        status,
    )
    return JSONResponse(
        status_code=status,
        content={"errors": [message], "warnings": [], "info": {}},
        headers={
            **(
                {
                    key: value
                    for key, value in (exc.headers or {}).items()
                    if key.lower() in {"allow", "www-authenticate", "retry-after"}
                }
                if isinstance(exc, StarletteHTTPException)
                else {}
            ),
            "Cache-Control": "no-store",
            **({"Retry-After": "5"} if status in {429, 503} else {}),
        },
    )


class BodyLimitMiddleware:
    """Refuse a request whose body is larger than `limits.MAX_CONTENT_SIZE`.

    A declared `Content-Length` beyond the limit is refused before the body is
    read. A body without length is counted while it is read, and the request
    fails at the first byte beyond the limit. FastAPI answers a failure while it
    parses a form with a 400 of its own, so the response of a request which
    went beyond the limit is replaced by the error response of the contract.
    """

    def __init__(self, app: ASGIApp) -> None:
        """Wrap the app."""
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Pass the request on with a receive which counts its body."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        limit = limits.MAX_CONTENT_SIZE
        too_large = ContentTooLargeError(
            f"The content is larger than the limit of {format_size(limit)}."
        )
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and (len(declared) > 20 or int(declared) > limit):
            await error_response(request, too_large)(scope, receive, send)
            return

        received = 0
        replaced = False
        body_done = False
        failure: Exception | None = None
        deadline = time.monotonic() + limits.SOURCE_RECEIVE_TIMEOUT

        async def counting_receive() -> Message:
            """Receive the body, up to the limit."""
            nonlocal received, body_done, failure
            try:
                if body_done:
                    message = await receive()
                else:
                    async with asyncio.timeout(max(0, deadline - time.monotonic())):
                        message = await receive()
            except TimeoutError as exc:
                failure = SourceReceiveTimeoutError(
                    f"The source body took longer than {limits.SOURCE_RECEIVE_TIMEOUT:g} s."
                )
                raise failure from exc
            if message["type"] == "http.request":
                body_done = not message.get("more_body", False)
                received += len(message.get("body", b""))
                if received > limit:
                    failure = too_large
                    raise too_large
            return message

        async def replacing_send(message: Message) -> None:
            """Send the response, the error response once the limit was exceeded."""
            nonlocal replaced
            if replaced:
                return
            if failure is not None and message["type"] == "http.response.start":
                replaced = True
                await error_response(request, failure)(scope, receive, send)
                return
            await send(message)

        await self.app(scope, counting_receive, replacing_send)


ADMITTED_STATE = "sbml4humans_admitted_work"


class SourceAdmissionMiddleware:
    """Reserve source-request capacity before FastAPI reads or parses any body.

    The reservation lasts through response streaming, bounding both buffered
    inputs and completed results. Worker semaphores still bound actual native
    work independently of requests waiting for a child.
    """

    def __init__(self, app: ASGIApp) -> None:
        """Wrap the source endpoints of the public application."""
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Refuse busy source requests without consuming their body."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path, method = scope["path"], scope["method"]
        source = (
            method == "POST"
            and path
            in {
                "/api/file",
                "/api/content",
                "/api/upload",
                "/api/validation/file",
                "/api/validation/content",
                "/api/ode/file",
                "/api/ode/content",
            }
        ) or (
            method == "GET"
            and (
                path in {"/api/url", "/api/validation/url", "/api/ode/url"}
                or any(
                    path.startswith(prefix)
                    for prefix in (
                        "/api/upload/",
                        "/api/validation/upload/",
                        "/api/ode/upload/",
                    )
                )
            )
        )
        if not source:
            await self.app(scope, receive, send)
            return
        budget = (
            isolation.VALIDATION_BUDGET
            if path.startswith("/api/validation/")
            else isolation.REPORT_BUDGET
        )
        state = scope.setdefault("state", {})
        with isolation.admission(budget) as admitted:
            if not admitted:
                response = (
                    JSONResponse(
                        ValidationResponse(skipped="busy").model_dump(
                            mode="json", by_alias=True
                        ),
                        status_code=503,
                        headers={"Cache-Control": "no-store", "Retry-After": "5"},
                    )
                    if budget is isolation.VALIDATION_BUDGET
                    else error_response(
                        Request(scope),
                        ReportInterruptedError(
                            "busy",
                            "ode system" if path.startswith("/api/ode/") else "report",
                        ),
                    )
                )
                await response(scope, receive, send)
                return
            state[ADMITTED_STATE] = budget.name
            try:
                await self.app(scope, receive, send)
            finally:
                state.pop(ADMITTED_STATE, None)


def add_error_contract(app: FastAPI) -> None:
    """Normalize HTTP failures without leaking source identifiers.

    Starlette's own exception handling runs in the outermost
    `ServerErrorMiddleware`, outside a `CORSMiddleware`, so its responses carry
    no CORS headers. The middleware of the contract has to be added before the
    `CORSMiddleware`, which makes it the innermost one (Starlette wraps
    middleware in the order they are added, most recent outermost), so the
    `CORSMiddleware` wraps it and adds its headers to the error response as it
    would to any other response.
    """

    @app.middleware("http")
    async def error_response_middleware(
        request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        """Turn an exception of any endpoint into an error response."""
        try:
            return await call_next(request)
        except Exception as exc:
            return error_response(request, exc)

    # Safety net for exceptions raised outside the middleware stack above, for
    # example during request parsing before `error_response_middleware` runs.
    app.add_exception_handler(Exception, error_response)
    app.add_exception_handler(RequestValidationError, error_response)
    app.add_exception_handler(StarletteHTTPException, error_response)


def add_gzip(app: FastAPI) -> None:
    """Gzip the responses of the app for a client which accepts it.

    Added last, the middleware is the outermost one and compresses the error
    responses of the contract and the headers of CORS alike.
    """
    app.add_middleware(
        GZipMiddleware, minimum_size=GZIP_MINIMUM_SIZE, compresslevel=GZIP_LEVEL
    )


def expensive_request(scope: Scope) -> bool:
    """Charge native/source requests while allowing ready example reports through."""
    path = scope["path"]
    if path == "/api/health":
        return False
    if path.startswith("/api/examples/"):
        example_id = path.removeprefix("/api/examples/")
        return (
            example_id in load_examples()
            and example_report_gzip.peek(example_id) is None
        )
    if path.startswith("/api/validation/examples/"):
        return (
            example_validations.get(path.removeprefix("/api/validation/examples/"))
            is None
        )
    if path.startswith("/api/ode/examples/"):
        return True
    return path in {
        "/api/file",
        "/api/content",
        "/api/url",
        "/api/upload",
    } or path.startswith(("/api/upload/", "/api/validation/", "/api/ode/"))


add_error_contract(api)
api.add_middleware(SourceAdmissionMiddleware)
# inside the CORS middleware, so that its error responses carry the CORS headers
api.add_middleware(BodyLimitMiddleware)
api.add_middleware(HTTPPolicyMiddleware, expensive=expensive_request)
api.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    # the frontend of another origin names a download of the ODE system after its file
    expose_headers=["Content-Disposition", SOURCE_HEADER],
    allow_headers=["*"],
)
add_gzip(api)


@api.get("/api/health", include_in_schema=False)
def health() -> dict[str, str]:
    """Check readiness without allocating a model worker or reading sources."""
    return {
        "status": "ok",
        "version": __version__,
        "sourceRevision": native._reader().SOURCE_REVISION,
    }


@api.get("/api/examples", tags=["examples"])
def examples() -> dict[str, list[dict[str, Any]]]:
    """List the metadata of all examples."""
    return {
        "examples": [
            example.model_dump(exclude={"file", "location"})
            for example in load_examples().values()
        ]
    }


@api.get("/api/example-catalog", tags=["examples"])
async def registered_examples() -> CatalogResponse:
    """List registered model repositories with their last known releases."""
    return example_catalog().list()


@api.get("/api/example-catalog/{repo_id}/latest", tags=["examples"])
async def latest_example_release(repo_id: str) -> CatalogRelease:
    """Find the COMBINE archives of a registered repository's latest release."""
    try:
        return await example_catalog().latest(repo_id)
    except NoCatalogRelease as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except CatalogUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@api.get("/api/biomodels/search", tags=["examples"])
async def search_biomodels(
    q: Annotated[str, Query(min_length=1, max_length=BIOMODELS_MAX_QUERY_LENGTH)],
    offset: Annotated[int, Query(ge=0, le=BIOMODELS_MAX_OFFSET)] = 0,
    curation: CurationFilter = "all",
) -> BioModelsResults:
    """Search the public BioModels index."""
    try:
        return await biomodels.search(q, offset, curation)
    except BioModelsQueryError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except BioModelsUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@api.get("/api/biomodels/{model_id}", tags=["examples"])
async def biomodels_model(model_id: str) -> BioModelsDetail:
    """Read a public model's metadata and identify its downloadable model files."""
    try:
        return await biomodels.detail(model_id)
    except BioModelsQueryError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except BioModelsNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except BioModelsUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


async def report_response(request: Request, packed: bytes) -> Response:
    """The response of a report, whose JSON was written where it was built.

    The JSON of a report is gzipped where it was written, in the child of a
    request or in the cache of an example, which holds even the largest report
    in a few megabytes: a client which accepts gzip reads those bytes as they
    are, one which does not reads the JSON, which is expanded in a thread.

    Args:
        request: the request, whose `Accept-Encoding` decides the encoding.
        packed: the gzipped JSON of the `ReportResponse`.

    Returns:
        The response of the report.
    """
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(
            packed,
            media_type="application/json",
            headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"},
        )

    # the JSON of the largest report expands from a few megabytes to a hundred,
    # which the event loop may not do: it would stall every other request of
    # the worker, the watchers of the clients which left among them. The gzip
    # middleware names the header in `Vary` itself, and compresses a body of
    # that size in a thread of its own as well
    def chunks() -> Iterator[bytes]:
        """Expand only one transport chunk at a time under backpressure."""
        with gzip.GzipFile(fileobj=io.BytesIO(packed)) as content:
            while chunk := content.read(64 * 1024):
                yield chunk

    return StreamingResponse(
        chunks(), media_type="application/json", headers={"Vary": "Accept-Encoding"}
    )


@api.get(
    "/api/examples/{example_id}",
    tags=["examples"],
    response_model=ReportResponse,
    response_model_by_alias=True,
)
async def example(example_id: str, request: Request) -> Response:
    """The report data of an example, built on the first request for it.

    The report of the first request for an example is built in a thread: it is
    read in the process of the server, since an example is trusted, and takes
    as long as the report of a request does.
    """
    packed = example_report_gzip.peek(example_id)
    if packed is None:
        packed = await run_report(request, example_report_gzip, example_id)
    return await report_response(request, packed)


def _build_example_report(example_id: str) -> bytes:
    """The gzipped JSON of the report of an example.

    An example does not change while the server runs, so its report is built
    once. The JSON is the one a report endpoint writes, kept gzipped, which
    holds even the largest example in a few megabytes. The uid of the report is
    the one of its first request.

    Raises:
        ExampleNotFoundError: if there is no example of the id.
    """
    example: ExampleMetaData | None = load_examples().get(example_id)
    if example is None:
        raise ExampleNotFoundError(example_id)
    return isolated_report_for_path(
        example.file, trusted=True, source_entry=example.location
    )


def report_variant() -> str:
    """Identify report semantics for immutable source and result caches."""
    return f"{native._reader().SOURCE_REVISION}:{limits.MAX_EXPANDED_ELEMENTS}:{limits.ContentLimits.current()}"


example_report_gzip = CachedWork(
    _build_example_report,
    weight=len,
    maxsize=EXAMPLE_CACHE_SIZE,
    key=lambda key: f"{report_variant()}:{key}",
)


# the threads of the isolated work of a kind, one per admitted run, apart from
# the threadpool of the other endpoints, which a run waiting for its child
# would otherwise hold
_REPORT_LIMITER: RunVar[tuple[int, CapacityLimiter]] = RunVar("reports")
_VALIDATION_LIMITER: RunVar[tuple[int, CapacityLimiter]] = RunVar("validations")


def _limiter(
    run_var: RunVar[tuple[int, CapacityLimiter]], budget: isolation.Budget
) -> CapacityLimiter:
    """The limiter of the threads of a budget of this event loop.

    The limiter holds as many threads as the server admits runs of the budget,
    and is replaced when that number changed, which a test lowers.

    Args:
        run_var: where the limiter of this event loop is kept.
        budget: the budget whose runs wait in the threads.

    Returns:
        The limiter of the threads of the budget.
    """
    capacity = isolation.admission_capacity(budget)
    try:
        total, limiter = run_var.get()
    except LookupError:
        total, limiter = -1, None
    if limiter is None or total != capacity:
        limiter = CapacityLimiter(capacity)
        run_var.set((capacity, limiter))
    return limiter


def report_limiter() -> CapacityLimiter:
    """The limiter of the threads of the reports of this event loop."""
    return _limiter(_REPORT_LIMITER, isolation.REPORT_BUDGET)


def validation_limiter() -> CapacityLimiter:
    """The limiter of the threads of the validations of this event loop."""
    return _limiter(_VALIDATION_LIMITER, isolation.VALIDATION_BUDGET)


async def _run_admitted[R](
    request: Request,
    limiter: CapacityLimiter,
    function: Callable[..., R],
    *args: Any,
) -> R:
    """Run the admitted work of a request in a thread of its limiter.

    The work is cancelled when the client of the request disconnects: it stops
    waiting for a child or its child is killed, and the thread and the
    admission are free again.

    Args:
        request: the request whose client is watched.
        limiter: the limiter of the threads of its kind of work.
        function: the work, which runs in a thread of the limiter.
        args: the arguments of the function.

    Returns:
        What the function returned.

    Raises:
        isolation.IsolatedRunCancelledError: if the client disconnected.
        Exception: the exception the function raised.
    """
    cancel = isolation.CancellationEvent()
    done: list[R] = []
    failure: Exception | None = None
    async with create_task_group() as group:
        group.start_soon(_cancel_on_disconnect, request, cancel)
        try:
            done.append(
                await to_thread.run_sync(
                    isolation.run_cancellable, cancel, function, *args, limiter=limiter
                )
            )
        except Exception as exc:
            # raised outside of the task group, which would wrap it in an
            # exception group
            failure = exc
        finally:
            group.cancel_scope.cancel()
    if failure is not None:
        raise failure
    return done[0]


async def _cancel_on_disconnect(request: Request, cancel: threading.Event) -> None:
    """Set `cancel` when the client of the request disconnects.

    The body of the request has been read, so the next message of the
    connection is its end.
    """
    while (await request.receive())["type"] != "http.disconnect":
        pass
    cancel.set()


async def run_report[R](
    request: Request,
    function: Callable[..., R],
    *args: Any,
    work: Work = "report",
) -> R:
    """Build a report in a thread of the reports, if the server admits it.

    A report beyond the admission of `isolation.REPORT_BUDGET` is an error of
    the contract, which says that the server is busy: the report is the answer
    of its request, where a busy validation is one part of a page the frontend
    shows without it. A report whose client disconnects is busy as well, which
    nobody reads. The ODE file of a source is admitted as a report and shares
    the budget of the reports, its child reads the same content; it says `work`,
    so that its client reads of the file it asked for and not of a report.

    Args:
        request: the request of the report, whose client is watched.
        function: what builds the report, which runs in a thread.
        args: the arguments of the function.
        work: what the client asked for, of the error of a busy server.

    Returns:
        What the function built: the gzipped JSON of a `ReportResponse` or the
        `OdeFile` of its source.

    Raises:
        ReportInterruptedError: if the server is busy or the client left.
        Exception: the exception the function raised.
    """
    reservation = (
        contextlib.nullcontext(True)
        if getattr(request.state, ADMITTED_STATE, None) == isolation.REPORT_BUDGET.name
        else isolation.admission(isolation.REPORT_BUDGET)
    )
    with reservation as admitted:
        if not admitted:
            logger.warning("the %s of a request was refused, the server is busy", work)
            raise ReportInterruptedError("busy", work)
        try:
            return await _run_admitted(request, report_limiter(), function, *args)
        except isolation.IsolatedRunCancelledError as exc:
            logger.info("the %s of a request was cancelled, its client left", work)
            raise ReportInterruptedError("busy", work) from exc


async def run_validation[R](
    request: Request, function: Callable[..., R], *args: Any
) -> R | ValidationResponse:
    """Validate in a thread of the validations, if the server admits it.

    A validation beyond the admission of `isolation.VALIDATION_BUDGET` is
    answered at once as busy, without an entry, and never holds a thread of the
    other endpoints. A validation whose client disconnects answers busy as
    well, which nobody reads.

    Args:
        request: the request of the validation, whose client is watched.
        function: what validates the source, which runs in a thread.
        args: the arguments of the function.

    Returns:
        The validation, busy where the server had no room for it.

    Raises:
        Exception: the exception the function raised.
    """
    reservation = (
        contextlib.nullcontext(True)
        if getattr(request.state, ADMITTED_STATE, None)
        == isolation.VALIDATION_BUDGET.name
        else isolation.admission(isolation.VALIDATION_BUDGET)
    )
    with reservation as admitted:
        if not admitted:
            logger.warning("a validation was refused, the server is busy")
            raise ValidationBusyError
        try:
            result = await _run_admitted(request, validation_limiter(), function, *args)
            if isinstance(result, ValidationResponse) and result.skipped == "busy":
                raise ValidationBusyError
            return result
        except isolation.IsolatedRunCancelledError as error:
            logger.info("a validation was cancelled, its client disconnected")
            raise ValidationBusyError from error


@api.post(
    "/api/file",
    tags=["reports"],
    response_model=ReportResponse,
    response_model_by_alias=True,
)
async def report_from_file(source: UploadFile, request: Request) -> Response:
    """Create the report data of an uploaded SBML file or COMBINE archive."""
    packed = await run_report(request, report_gzip_for_bytes, source.file)
    return await report_response(request, packed)


@api.get(
    "/api/url",
    tags=["reports"],
    response_model=ReportResponse,
    response_model_by_alias=True,
)
async def report_from_url(url: str, request: Request) -> Response:
    """Create the report data of an SBML file or COMBINE archive behind a url.

    The report is admitted before the download, a busy server downloads
    nothing.
    """
    result = await run_report(request, report_of_download, url)
    response = await report_response(request, result.packed)
    response.headers[SOURCE_HEADER] = result.source
    response.headers["Cache-Control"] = "no-store"
    return response


@dataclass(frozen=True)
class UrlReport:
    """A complete report and its opaque immutable source handle."""

    packed: bytes
    source: str


url_reports = WorkCache[UrlReport](weight=lambda value: len(value.packed), maxsize=0)


def report_of_download(url: str) -> UrlReport:
    """Download the source behind a url and report it, in the thread of the report.

    Concurrent callers share one download and report. Cancellation interrupts
    established download sockets as well as the isolated native worker.
    """
    variant = report_variant()

    def build() -> UrlReport:
        """Download once for concurrent requests, retaining the admitted bytes."""
        with download_path(url) as path:
            packed = report_gzip_for_bytes(path)
            store = snapshot_store()
            for _ in range(store.max_entries + 1):
                try:
                    saved = store.put(
                        path,
                        variant=variant,
                        cache_key=source_key(url, variant),
                    )
                    return UrlReport(packed, saved.id)
                except UploadStoreFullError:
                    if not store.evict_oldest():
                        raise
            raise ReportInterruptedError("busy")

    return url_reports.get(source_key(url, variant), build)


@api.post(
    "/api/content",
    tags=["reports"],
    response_model=ReportResponse,
    response_model_by_alias=True,
)
async def report_from_content(request: Request) -> Response:
    """Create the report data of the SBML content in the request body."""
    async with body_source(request) as path:
        packed = await run_report(request, report_gzip_for_bytes, path)
    return await report_response(request, packed)


@asynccontextmanager
async def body_source(request: Request) -> AsyncGenerator[Path]:
    """Spool admitted raw bodies in chunks before handing their path to Rust."""
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "model"
        with path.open("wb") as target:
            async for chunk in request.stream():
                await run_in_threadpool(target.write, chunk)
        yield path


class UploadResponse(BaseModel):
    """The id of an upload, whose report is at `/report?upload=<id>`, and when it expires."""

    id: str
    expires: datetime


@api.post("/api/upload", tags=["reports"], response_model=UploadResponse)
async def upload(
    source: UploadFile,
    store: Annotated[UploadStore, Depends(upload_store)],
    request: Request,
) -> UploadResponse:
    """Keep an SBML file or COMBINE archive for 24 hours, for the report of its id.

    The upload is reported once in a child like every report of a request, so
    content which cannot be reported is an error and not kept; its report is
    built again for every request for it. Its size is limited by
    `BodyLimitMiddleware` like every body.
    """
    stored = await run_report(request, store_upload, source.file, store)
    return UploadResponse(id=stored.id, expires=stored.expires)


def store_upload(content: BinaryIO, store: UploadStore) -> Upload:
    """Persist the already constructed immutable report with its admitted source."""
    with source_path(content) as path:
        packed = report_gzip_for_bytes(path)
        return store.put(path, packed, variant=report_variant())


@api.get(
    "/api/upload/{upload_id}",
    tags=["reports"],
    response_model=ReportResponse,
    response_model_by_alias=True,
)
async def report_from_upload(
    upload_id: str,
    store: Annotated[UploadStore, Depends(upload_store)],
    request: Request,
) -> Response:
    """Create the report data of an upload."""
    packed = await run_report(request, report_of_upload, store, upload_id)
    return await report_response(request, packed)


def report_of_upload(store: UploadStore, upload_id: str) -> bytes:
    """Reuse a matching report or construct it from a leased immutable source."""
    variant = report_variant()
    packed = store.get_report(upload_id, variant)
    if packed is not None:
        return packed
    with store.lease(upload_id) as path:
        packed = report_gzip_for_bytes(path)
        store.save_report(upload_id, packed, variant)
        return packed


@dataclass(frozen=True)
class _ValidationArtifact:
    content: bytes
    complete: bool


class ExampleValidations:
    """The validations of the examples, the most recent `EXAMPLE_CACHE_SIZE`.

    An example does not change while the server runs, so its validation is kept
    unless the timeout, the memory limit or a busy server ended it, which
    depends on the load of the server and is tried again on the next request.
    """

    def __init__(
        self, limit: int = EXAMPLE_CACHE_SIZE, maxbytes: int = 16 * 1024**2
    ) -> None:
        """Bound compressed JSON bytes and coalesce concurrent cold validations."""
        self.cache = WorkCache[_ValidationArtifact](
            weight=lambda value: len(value.content),
            maxsize=limit,
            maxbytes=maxbytes,
            budget=isolation.VALIDATION_BUDGET,
            cacheable=lambda value: value.complete,
        )

    def get(self, example_id: str) -> bytes | None:
        """The kept validation of an example, None without one."""
        value = self.cache.peek(f"{report_variant()}:{example_id}")
        return value.content if value is not None else None

    def build(self, example: ExampleMetaData) -> bytes:
        """Serialize and compress once without retaining the Python object graph."""

        def create() -> _ValidationArtifact:
            validation = validation_for_example(example)
            if validation.skipped == "busy":
                raise ValidationBusyError
            complete = validation.skipped is None and all(
                entry.skipped is None for entry in validation.entries.values()
            )
            return _ValidationArtifact(
                gzip.compress(
                    validation.model_dump_json(by_alias=True).encode(),
                    compresslevel=GZIP_LEVEL,
                ),
                complete,
            )

        return self.cache.get(f"{report_variant()}:{example.id}", create).content

    def clear(self) -> None:
        """Forget every validation."""
        self.cache.cache_clear()


example_validations = ExampleValidations()


@api.get(
    "/api/validation/examples/{example_id}",
    tags=["validation"],
    response_model=ValidationResponse,
    response_model_by_alias=True,
)
async def validation_of_example(
    example_id: str, request: Request
) -> Response | ValidationResponse:
    """The validation of an example, kept after the first request for it."""
    validation = example_validations.get(example_id)
    if validation is not None:
        return await report_response(request, validation)
    example: ExampleMetaData | None = load_examples().get(example_id)
    if example is None:
        raise ExampleNotFoundError(example_id)
    validation = await run_validation(request, example_validations.build, example)
    return (
        await report_response(request, validation)
        if isinstance(validation, bytes)
        else validation
    )


@api.post(
    "/api/validation/file",
    tags=["validation"],
    response_model=ValidationResponse,
    response_model_by_alias=True,
)
async def validation_of_file(
    source: UploadFile, request: Request
) -> ValidationResponse:
    """Validate an uploaded SBML file or COMBINE archive."""
    return await run_validation(request, validation_for_bytes, source.file)


@api.get(
    "/api/validation/url",
    tags=["validation"],
    response_model=ValidationResponse,
    response_model_by_alias=True,
)
async def validation_of_url(
    url: str,
    request: Request,
    snapshot: Annotated[str, Query(pattern=r"^[A-Za-z0-9_-]{22}$")],
) -> ValidationResponse:
    """Validate an SBML file or COMBINE archive behind a url.

    The validation is admitted before the download, a busy server downloads
    nothing.
    """
    return await run_validation(request, validation_of_download, url, snapshot)


def validation_of_download(url: str, snapshot: str) -> ValidationResponse:
    """Validate exactly the retained source shown in the report."""
    with snapshot_path(url, snapshot, report_variant()) as path:
        return validation_for_bytes(path)


@api.post(
    "/api/validation/content",
    tags=["validation"],
    response_model=ValidationResponse,
    response_model_by_alias=True,
)
async def validation_of_content(request: Request) -> ValidationResponse:
    """Validate the SBML content in the request body."""
    async with body_source(request) as path:
        return await run_validation(request, validation_for_bytes, path)


@api.get(
    "/api/validation/upload/{upload_id}",
    tags=["validation"],
    response_model=ValidationResponse,
    response_model_by_alias=True,
)
async def validation_of_upload(
    upload_id: str,
    store: Annotated[UploadStore, Depends(upload_store)],
    request: Request,
) -> ValidationResponse:
    """Validate an upload."""
    return await run_validation(request, validation_of_stored_source, store, upload_id)


def validation_of_stored_source(
    store: UploadStore, upload_id: str
) -> ValidationResponse:
    """Validate the immutable source without loading it into parent memory."""
    with store.lease(upload_id) as path:
        return validation_for_bytes(path)


def ode_response(ode: OdeFile) -> Response:
    """The ODE system of a model as a file to download."""
    return Response(
        content=ode.content,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{ode.filename}"'},
    )


@api.get(
    "/api/ode/examples/{example_id}",
    tags=["ode"],
    response_class=PlainTextResponse,
)
async def ode_of_example(
    example_id: str,
    format: str,
    request: Request,
    location: str | None = None,
    model: str | None = None,
) -> Response:
    """The ODE system of an example in a format of sbmlsim-core, as a file."""
    key = json.dumps([example_id, format, location, model])
    result = example_odes.peek(key)
    if result is None:
        result = await run_report(request, example_odes, key, work="ode system")
    return ode_response(result)


def _build_example_ode(key: str) -> OdeFile:
    """Export one immutable example through the bounded native worker."""
    example_id, fmt, location, *scope = json.loads(key)
    model = scope[0] if scope else None
    example = load_examples().get(example_id)
    if example is None:
        raise ExampleNotFoundError(example_id)
    return ode_for_example(example, fmt, location, model)


example_odes = CachedWork(
    _build_example_ode,
    weight=lambda value: 4 * (len(value.content) + len(value.filename)),
    key=lambda key: f"{report_variant()}:{key}",
)


@api.post("/api/ode/file", tags=["ode"], response_class=PlainTextResponse)
async def ode_of_file(
    source: UploadFile,
    format: str,
    request: Request,
    location: str | None = None,
    model: str | None = None,
) -> Response:
    """The ODE system of an uploaded SBML file or COMBINE archive, as a file."""
    ode = await run_report(
        request, ode_for_bytes, source.file, format, location, model, work="ode system"
    )
    return ode_response(ode)


@api.get("/api/ode/url", tags=["ode"], response_class=PlainTextResponse)
async def ode_of_url(
    url: str,
    format: str,
    request: Request,
    snapshot: Annotated[str, Query(pattern=r"^[A-Za-z0-9_-]{22}$")],
    location: str | None = None,
    model: str | None = None,
) -> Response:
    """The ODE system of an SBML file or COMBINE archive behind a url, as a file.

    The file is admitted before the download, a busy server downloads nothing.
    """
    ode = await run_report(
        request,
        ode_of_download,
        url,
        format,
        location,
        snapshot,
        model,
        work="ode system",
    )
    return ode_response(ode)


def ode_of_download(
    url: str, fmt: str, location: str | None, snapshot: str, model: str | None = None
) -> OdeFile:
    """Export exactly the retained source shown in the report."""
    with snapshot_path(url, snapshot, report_variant()) as path:
        return ode_for_bytes(path, fmt, location, model)


@api.post("/api/ode/content", tags=["ode"], response_class=PlainTextResponse)
async def ode_of_content(
    request: Request,
    format: str,
    location: str | None = None,
    model: str | None = None,
) -> Response:
    """The ODE system of the SBML content in the request body, as a file."""
    async with body_source(request) as path:
        ode = await run_report(
            request, ode_for_bytes, path, format, location, model, work="ode system"
        )
    return ode_response(ode)


@api.get("/api/ode/upload/{upload_id}", tags=["ode"], response_class=PlainTextResponse)
async def ode_of_upload(
    upload_id: str,
    store: Annotated[UploadStore, Depends(upload_store)],
    format: str,
    request: Request,
    location: str | None = None,
    model: str | None = None,
) -> Response:
    """The ODE system of an upload, as a file."""
    ode = await run_report(
        request,
        ode_of_stored_source,
        store,
        upload_id,
        format,
        location,
        model,
        work="ode system",
    )
    return ode_response(ode)


def ode_of_stored_source(
    store: UploadStore,
    upload_id: str,
    fmt: str,
    location: str | None,
    model: str | None = None,
) -> OdeFile:
    """Export the same immutable source retained by the report."""
    with store.lease(upload_id) as path:
        return ode_for_bytes(path, fmt, location, model)


@api.get(
    "/api/annotation_resource",
    tags=["metadata"],
    response_model=AnnotationResource,
)
async def annotation_resource(resource: str, response: Response) -> AnnotationResource:
    """Resolve the information of an annotation resource (url or MIRIAM urn).

    A resolved resource may stay in the browser for a day, one with warnings (a
    term the web services do not know) ten minutes, like in `ResourceCache`; one
    whose web service failed may not, so that the next look at it asks again.
    """
    if len(resource) > MAX_RESOURCE_LENGTH:
        raise ValueError(
            f"The resource is longer than {MAX_RESOURCE_LENGTH} characters."
        )
    value = await lookup_resource(resource)
    if value.errors:
        response.headers["Cache-Control"] = "no-store"
    elif value.warnings:
        response.headers["Cache-Control"] = "public, max-age=600"
    else:
        response.headers["Cache-Control"] = "public, max-age=86400"
    return value


# the structure is an image: the frontend shows it in an `<img>`, the sandbox keeps
# a script of the svg from running where it is opened as a page of its own
STRUCTURE_HEADERS = {
    "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=2592000",
}

# a 404 is not kept by the browser: the web service of ChEBI may be down only now
NOT_FOUND_HEADERS = {"Cache-Control": "no-store"}


@api.get(
    "/api/annotation_structure/{chebi}",
    tags=["metadata"],
    response_class=Response,
    responses={
        404: {"description": "No structure image."},
        503: {"description": "Metadata capacity unavailable; empty body."},
    },
)
async def annotation_structure(chebi: str) -> Response:
    """The structure of a ChEBI compound as svg, 404 without one.

    The one answer of the api outside the error contract: it is an image and
    no JSON, and an image which is not there is a 404 the browser understands.
    """
    if not CHEBI_ID.fullmatch(chebi):
        return Response(status_code=404, headers=NOT_FOUND_HEADERS)
    try:
        svg = await lookup_structure(chebi)
    except MetadataUnavailable:
        return Response(
            status_code=503, headers={**NOT_FOUND_HEADERS, "Retry-After": "5"}
        )
    if svg is None:
        return Response(status_code=404, headers=NOT_FOUND_HEADERS)
    return Response(content=svg, media_type="image/svg+xml", headers=STRUCTURE_HEADERS)
