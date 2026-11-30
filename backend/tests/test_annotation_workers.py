"""Endpoint isolation, bounded metadata process work and shared lookups."""

import asyncio
import logging
import threading
import time
from collections.abc import Iterator

import httpx
import pytest
from anyio import to_thread
from fastapi import FastAPI

from sbml4humans import annotation_workers, annotations
from sbml4humans.annotation_workers import (
    MetadataUnavailable,
    MetadataWorkers,
    fetch_metadata,
)
from sbml4humans.annotations import AnnotationResource


def test_metadata_cannot_take_the_default_api_threadpool() -> None:
    """An admitted stalled metadata request leaves a normal sync route runnable."""
    workers = MetadataWorkers(1)
    started, release = threading.Event(), threading.Event()
    app = FastAPI()

    def stall() -> str:
        started.set()
        release.wait(3)
        return "ok"

    @app.get("/metadata")
    async def metadata() -> str:
        return await workers.lookup(("resource", "x"), stall)

    @app.get("/normal")
    def normal() -> str:
        return "ok"

    async def exercise() -> None:
        to_thread.current_default_thread_limiter().total_tokens = 1
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            waiting = asyncio.create_task(client.get("/metadata"))
            try:
                async with asyncio.timeout(2):
                    while not started.is_set():
                        await asyncio.sleep(0.005)
                    result = await client.get("/normal")
                assert result.json() == "ok"
                assert not waiting.done()
            finally:
                release.set()
                await waiting

    try:
        asyncio.run(exercise())
    finally:
        workers.close()


def test_pending_paths_are_bounded_and_duplicate_waiters_coalesce() -> None:
    """A shared lookup uses one slot even if its first client cancels."""
    workers = MetadataWorkers(1)
    started, release = threading.Event(), threading.Event()
    calls: list[str] = []

    def fetch() -> bytes:
        calls.append("svg")
        started.set()
        release.wait(3)
        return b"<svg/>"

    async def exercise() -> None:
        owner = asyncio.create_task(workers.lookup(("structure", "CHEBI:1"), fetch))
        async with asyncio.timeout(2):
            while not started.is_set():
                await asyncio.sleep(0.005)
            waiter = asyncio.create_task(
                workers.lookup(("structure", "CHEBI:1"), fetch)
            )
            await asyncio.sleep(0)
            owner.cancel()
            with pytest.raises(asyncio.CancelledError):
                await owner
            with pytest.raises(MetadataUnavailable, match="busy"):
                await workers.lookup(("resource", "different"), lambda: "new")
            release.set()
            assert await waiter == b"<svg/>"
            assert calls == ["svg"]
            assert (
                await workers.lookup(("resource", "different"), lambda: "new") == "new"
            )

    try:
        asyncio.run(exercise())
    finally:
        release.set()
        workers.close()


def _hanging_child(_job: tuple[str, str]) -> Iterator[tuple[str, bytes]]:
    """Simulate a provider retaining its socket beyond the metadata deadline."""
    time.sleep(30)
    yield "value", b"late"


def _healthy_child(job: tuple[str, str]) -> Iterator[tuple[str, bytes]]:
    """Simulate an available provider after a stalled child is terminated."""
    if job[0] == "resource":
        yield "value", AnnotationResource(resource=job[1]).model_dump_json().encode()
    else:
        yield "value", b"<svg/>"


def test_real_worker_resolves_a_local_annotation_without_network() -> None:
    """Round-trip the real metadata child with an identifier needing no provider."""
    address = "https://example.invalid/opaque"
    payload = fetch_metadata("resource", address)
    assert payload is not None
    result = AnnotationResource.model_validate_json(payload)
    assert result.identifier == address
    assert result.collection is None
    assert result.warnings == ["No collection."]


def test_timeout_kills_metadata_child_and_releases_capacity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Recover worker admission after a blocked upstream child."""
    monkeypatch.setattr(annotation_workers.METADATA_BUDGET, "timeout", 1.8)
    monkeypatch.setattr(annotation_workers, "_metadata_job", _hanging_child)
    started = time.monotonic()
    with pytest.raises(MetadataUnavailable, match="respond"):
        fetch_metadata("resource", "synthetic")
    assert time.monotonic() - started < 8

    monkeypatch.setattr(annotation_workers.METADATA_BUDGET, "timeout", 6)
    monkeypatch.setattr(annotation_workers, "_metadata_job", _healthy_child)
    assert fetch_metadata("structure", "CHEBI:1") == b"<svg/>"
    resource = fetch_metadata("resource", "synthetic")
    assert resource is not None
    assert AnnotationResource.model_validate_json(resource).resource == "synthetic"


def test_wrappers_keep_failures_out_of_resource_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Expose temporary failures without storing them or labelling an image missing."""
    workers = MetadataWorkers(1)
    calls = 0

    def unavailable(_kind: str, _value: str) -> bytes | None:
        nonlocal calls
        calls += 1
        if calls < 3:
            raise MetadataUnavailable("Temporary metadata failure.")
        return b"<svg/>"

    def resource(value: str) -> AnnotationResource:
        unavailable("resource", value)
        return AnnotationResource(resource=value)

    cache = annotations.ResourceCache(resource)
    monkeypatch.setattr(annotations, "metadata_workers", lambda: workers)
    monkeypatch.setattr(annotations, "resource_cache", lambda: cache)
    monkeypatch.setattr(annotations, "fetch_metadata", unavailable)

    async def exercise() -> None:
        first = await annotations.lookup_resource("resource")
        second = await annotations.lookup_resource("resource")
        assert first.errors and second.errors
        assert cache.peek("resource") is None
        assert await annotations.lookup_structure("CHEBI:1") == b"<svg/>"
        assert await annotations.lookup_structure("CHEBI:not-an-id") is None
        assert calls == 3

    try:
        asyncio.run(exercise())
    finally:
        workers.close()


def test_child_hides_provider_failures_and_limits_svg_size(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Keep provider exceptions, request identifiers and oversized SVGs off the pipe."""
    secret = "private metadata term"

    def fail(_resource: str) -> AnnotationResource:
        logging.getLogger("pymetadata").error(secret)
        raise RuntimeError(secret)

    monkeypatch.setattr(annotation_workers, "_configure_transport", lambda: None)
    monkeypatch.setattr(annotations, "resolve_resource", fail)
    monkeypatch.setattr(annotation_workers, "MAX_STRUCTURE_RESPONSE", 5)
    monkeypatch.setattr(annotations.ChebiQuery, "structure", lambda _chebi: b"<svg/>")
    try:
        assert list(annotation_workers._metadata_job(("resource", secret))) == [
            ("unavailable", None)
        ]
        assert list(annotation_workers._metadata_job(("structure", "CHEBI:1"))) == [
            ("unavailable", None)
        ]
    finally:
        logging.disable(logging.NOTSET)
    assert secret not in caplog.text
