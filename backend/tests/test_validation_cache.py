"""Validation caches retain bounded immutable bytes and share expensive work."""

import gzip
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

from sbml4humans import api
from sbml4humans.examples import ExampleMetaData
from sbml4humans.model import ValidationResponse
from sbml4humans.resources import REPRESSILATOR_SBML


def example(name: str) -> ExampleMetaData:
    """Supply a real file without invoking native report construction."""
    return ExampleMetaData(id=name, file=REPRESSILATOR_SBML)


def test_serialized_validation_cache_is_byte_bounded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Two individually admissible entries cannot exceed their combined budget."""
    monkeypatch.setattr(api, "report_variant", lambda: "fixed")
    monkeypatch.setattr(api, "validation_for_example", lambda _: ValidationResponse())
    size = len(
        gzip.compress(
            ValidationResponse().model_dump_json(by_alias=True).encode(),
            compresslevel=api.GZIP_LEVEL,
        )
    )
    cache = api.ExampleValidations(limit=10, maxbytes=size)
    assert (
        gzip.decompress(cache.build(example("first")))
        == b'{"entries":{},"skipped":null}'
    )
    cache.build(example("second"))
    assert cache.get("first") is None
    assert cache.get("second") is not None
    assert cache.cache._bytes <= size


def test_concurrent_validation_subscribers_share_one_build_and_retry_skips(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A skipped result is shared only in flight and never survives for a later request."""
    monkeypatch.setattr(api, "report_variant", lambda: "fixed")
    started, finish, subscribed = (
        threading.Event(),
        threading.Event(),
        threading.Event(),
    )
    calls: list[str] = []

    def validate(value: ExampleMetaData) -> ValidationResponse:
        calls.append(value.id)
        started.set()
        assert finish.wait(5)
        return ValidationResponse(skipped="timeout")

    monkeypatch.setattr(api, "validation_for_example", validate)
    cache = api.ExampleValidations()
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(cache.build, example("shared"))
        assert started.wait(5)
        with cache.cache._lock:
            future = next(iter(cache.cache._pending.values()))
        original_result = future.result

        def wait_result(timeout=None):
            subscribed.set()
            return original_result(timeout=timeout)

        monkeypatch.setattr(future, "result", wait_result)
        second = pool.submit(cache.build, example("shared"))
        assert subscribed.wait(5)
        finish.set()
        assert first.result(5) == second.result(5)
    assert cache.get("shared") is None
    assert len(calls) == 1
    monkeypatch.setattr(api, "validation_for_example", lambda _: ValidationResponse())
    assert (
        ValidationResponse.model_validate_json(
            gzip.decompress(cache.build(example("shared")))
        ).skipped
        is None
    )
    assert cache.get("shared") is not None
