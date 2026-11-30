"""Check HTTP admission for cached responses and client identities."""

import asyncio
import gzip
import threading
from types import SimpleNamespace

import httpx
import pytest
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from sbml4humans import api, http_policy, isolation
from sbml4humans.http_policy import ClientBudget


@pytest.mark.parametrize("capacity", [1, 2], ids=["global", "per-client"])
@pytest.mark.parametrize("kind", ["report", "validation"])
def test_cached_report_admission_survives_stream_cancellation(
    capacity: int, kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Bound open cached responses and recover both limits when a client leaves."""
    content = b'{"uid":"cached"}'
    cache = api.CachedWork(lambda _: gzip.compress(content), weight=len)
    cache("repressilator")
    monkeypatch.setattr(api, "example_report_gzip", cache)
    if kind == "validation":
        content = b'{"entries":{},"skipped":null}'
        monkeypatch.setattr(
            api,
            "example_validations",
            SimpleNamespace(get=lambda _: gzip.compress(content)),
        )
    monkeypatch.setattr(
        http_policy, "cached_requests", threading.BoundedSemaphore(capacity)
    )
    monkeypatch.setattr(
        http_policy,
        "cached_clients",
        ClientBudget(burst=10, per_minute=10, concurrency=1),
    )
    budget = (
        isolation.VALIDATION_BUDGET if kind == "validation" else isolation.REPORT_BUDGET
    )
    monkeypatch.setattr(budget, "concurrency", 1)
    monkeypatch.setattr(budget, "waiting", 0)
    exhausted = ClientBudget(burst=1, per_minute=1, concurrency=1)
    for address in ("192.0.2.10", "192.0.2.20"):
        key = exhausted.acquire({"client": (address, 1)})
        assert key is not None
        exhausted.release(key)
    monkeypatch.setattr(http_policy, "source_clients", exhausted)

    async def exercise() -> None:
        """Hold the application's outgoing body without a network listener."""
        sending = asyncio.Event()
        hold_body = asyncio.Event()

        async def stalled(scope: Scope, receive: Receive, send: Send) -> None:
            async def send_with_backpressure(message: Message) -> None:
                if message["type"] == "http.response.body":
                    sending.set()
                    await hold_body.wait()
                await send(message)

            await api.api(scope, receive, send_with_backpressure)

        def client(app: ASGIApp, address: str) -> httpx.AsyncClient:
            return httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app, client=(address, 1)),
                base_url="http://test",
                headers={"Accept-Encoding": "identity"},
            )

        path = (
            "/api/validation/examples/repressilator"
            if kind == "validation"
            else "/api/examples/repressilator"
        )
        async with (
            client(stalled, "192.0.2.10") as slow,
            client(api.api, "192.0.2.10") as same,
            client(api.api, "192.0.2.20") as other,
        ):
            with isolation.admission(budget) as occupied:
                assert occupied
                pending = asyncio.create_task(slow.get(path))
                try:
                    await asyncio.wait_for(sending.wait(), timeout=5)
                    if capacity == 1:
                        refused = await other.get(path)
                        assert refused.status_code == 503
                    else:
                        refused = await same.get(path)
                        assert refused.status_code == 429
                        allowed = await other.get(path)
                        assert allowed.status_code == 200
                        assert allowed.content == content
                    assert refused.headers["retry-after"] == "5"
                    assert refused.headers["cache-control"] == "no-store"
                finally:
                    pending.cancel()
                    await asyncio.gather(pending, return_exceptions=True)
                recovered = await same.get(path)
                assert recovered.status_code == 200
                assert recovered.content == content

    asyncio.run(exercise())


def test_identity_uses_the_server_peer_across_untrusted_headers() -> None:
    """Forwarding headers alone do not change a request's budget identity."""
    budget = ClientBudget(burst=2, per_minute=2, concurrency=1)
    peer = ("2001:db8:1234:12::1", 1)
    first = budget.acquire({"client": peer})
    assert first is not None
    assert (
        budget.acquire(
            {
                "client": peer,
                "headers": [
                    (b"x-forwarded-for", b"192.0.2.20"),
                    (b"forwarded", b"for=192.0.2.21"),
                    (b"x-real-ip", b"192.0.2.22"),
                ],
            }
        )
        is None
    )
    assert budget.acquire({"client": ("2001:db8:1234:12::2", 2)}) is None
    budget.release(first)


def test_identity_limit_evicts_only_fully_refilled_inactive_entries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Leave active identities accounted for even when the bounded map is full."""
    now = 10.0
    monkeypatch.setattr(http_policy, "time", SimpleNamespace(monotonic=lambda: now))
    monkeypatch.setattr(http_policy, "MAX_CLIENTS", 2)
    budget = ClientBudget(burst=1, per_minute=60, concurrency=1)
    first: Scope = {"client": ("192.0.2.10", 1)}
    second: Scope = {"client": ("192.0.2.20", 1)}
    third: Scope = {"client": ("192.0.2.30", 1)}
    inactive = budget.acquire(first)
    active = budget.acquire(second)
    assert inactive is not None and active is not None
    budget.release(inactive)
    assert budget.acquire(third) is None

    now += 2
    incoming = budget.acquire(third)
    assert incoming is not None
    assert budget.acquire(second) is None
    assert budget.acquire(first) is None
    budget.release(incoming)
    budget.release(active)
