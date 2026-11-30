"""Bound per-client work before reading bodies, without trusting HTTP headers."""

import ipaddress
import os
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send


MAX_CLIENTS = 10000


@dataclass
class _Client:
    tokens: float
    updated: float
    active: int = 0


class ClientBudget:
    """A bounded token bucket and concurrency budget per IPv4 address or IPv6 /64."""

    def __init__(self, *, burst: int, per_minute: int, concurrency: int) -> None:
        """Keep active identities until their responses finish, including slow bodies."""
        self.burst, self.per_second, self.concurrency = (
            burst,
            per_minute / 60,
            concurrency,
        )
        if min(burst, per_minute, concurrency) < 1:
            raise ValueError("Client budget settings must be positive integers.")
        self._clients: OrderedDict[str, _Client] = OrderedDict()
        self._lock = threading.Lock()

    @staticmethod
    def identity(scope: Scope) -> str:
        """Use only the peer already authenticated by Uvicorn's exact proxy allowlist."""
        host = (scope.get("client") or ("unknown", 0))[0]
        try:
            address = ipaddress.ip_address(host)
            if isinstance(address, ipaddress.IPv6Address):
                return str(
                    address.ipv4_mapped
                    or ipaddress.ip_network(f"{address}/64", strict=False)
                )
            return str(address)
        except ValueError:
            return "unknown"

    def acquire(self, scope: Scope) -> str | None:
        """Refuse immediately without consuming a body or occupying a worker queue."""
        key, now = self.identity(scope), time.monotonic()
        with self._lock:
            value = self._clients.get(key)
            if value is None:
                if len(self._clients) >= MAX_CLIENTS:
                    removable = next(
                        (
                            key
                            for key, item in self._clients.items()
                            if item.active == 0
                            and now - item.updated >= self.burst / self.per_second
                        ),
                        None,
                    )
                    if removable is None:
                        return None
                    del self._clients[removable]
                value = self._clients[key] = _Client(self.burst, now)
            value.tokens = min(
                self.burst, value.tokens + (now - value.updated) * self.per_second
            )
            value.updated = now
            self._clients.move_to_end(key)
            if value.active >= self.concurrency or value.tokens < 1:
                return None
            value.tokens -= 1
            value.active += 1
            return key

    def release(self, key: str) -> None:
        """Release concurrency only; the rate token remains spent."""
        with self._lock:
            self._clients[key].active -= 1

    def clear(self) -> None:
        """Reset inactive accounting for an isolated test or administrative restart."""
        with self._lock:
            if any(item.active for item in self._clients.values()):
                raise RuntimeError("Cannot reset active client budgets.")
            self._clients.clear()


source_clients = ClientBudget(
    burst=int(os.environ.get("SBML4HUMANS_CLIENT_BURST", "20")),
    per_minute=int(os.environ.get("SBML4HUMANS_CLIENT_PER_MINUTE", "20")),
    concurrency=int(os.environ.get("SBML4HUMANS_CLIENT_CONCURRENCY", "2")),
)
metadata_clients = ClientBudget(burst=120, per_minute=240, concurrency=8)
metadata_requests = threading.BoundedSemaphore(32)
cached_clients = ClientBudget(burst=120, per_minute=240, concurrency=8)
cached_requests = threading.BoundedSemaphore(32)


class HTTPPolicyMiddleware:
    """Apply source privacy and per-client fairness outside request body parsing."""

    def __init__(self, app: ASGIApp, expensive: Callable[[Scope], bool]) -> None:
        """Let the application exempt completed, immutable example cache hits."""
        self.app, self.expensive = app, expensive

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Keep admission until the last response byte, including on cancellation."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope["path"]
        metadata = path.startswith(
            ("/api/annotation_", "/api/biomodels", "/api/example-catalog")
        )
        expensive = self.expensive(scope)
        cached = (
            path.startswith(("/api/examples/", "/api/validation/examples/"))
            and not expensive
        )
        budget = (
            metadata_clients
            if metadata
            else source_clients
            if expensive
            else cached_clients
            if cached
            else None
        )
        capacity = (
            metadata_requests if metadata else cached_requests if cached else None
        )
        admitted = capacity is None or capacity.acquire(blocking=False)
        if not admitted:
            response = JSONResponse(
                {
                    "errors": ["The service is busy. Try again shortly."],
                    "warnings": [],
                    "info": {},
                },
                status_code=503,
                headers={"Retry-After": "5", "Cache-Control": "no-store"},
            )
            await response(scope, receive, send)
            return
        key = budget.acquire(scope) if budget is not None else None
        if budget is not None and key is None:
            response = JSONResponse(
                {
                    "errors": ["Too many requests. Try again shortly."],
                    "warnings": [],
                    "info": {},
                },
                status_code=429,
                headers={"Retry-After": "5", "Cache-Control": "no-store"},
            )
            try:
                await response(scope, receive, send)
            finally:
                if capacity is not None:
                    capacity.release()
            return
        private = path.startswith("/api/") and not path.startswith(
            (
                "/api/examples",
                "/api/validation/examples/",
                "/api/ode/examples/",
                "/api/annotation_",
                "/api/biomodels",
                "/api/health",
            )
        )

        async def headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                values = list(message.get("headers", []))
                if private:
                    values = [
                        (key, value)
                        for key, value in values
                        if key.lower() != b"cache-control"
                    ]
                    values.append((b"cache-control", b"no-store"))
                existing = {key.lower() for key, _ in values}
                for key, value in (
                    (b"referrer-policy", b"no-referrer"),
                    (b"x-content-type-options", b"nosniff"),
                ):
                    if key not in existing:
                        values.append((key, value))
                message = {**message, "headers": values}
            await send(message)

        try:
            await self.app(scope, receive, headers)
        finally:
            if budget is not None and key is not None:
                budget.release(key)
            if capacity is not None:
                capacity.release()
