"""The public model catalog and its GitHub release cache."""

import asyncio
import json
from collections.abc import Callable

import httpx
import pytest
from fastapi.testclient import TestClient

from sbml4humans import api
from sbml4humans.example_catalog import (
    FRESH_SECONDS,
    RETRY_SECONDS,
    ExampleCatalog,
    _read_registry,
)


REPOSITORY = "https://github.com/science/public-model"
LATEST = "/api/example-catalog/public-model/latest"
STAMP = "2026-11-04T15:00:00Z"


def github_release(tag: str = "v2", **overrides: object) -> dict:
    """Build a stable release with two archives and one unrelated asset."""
    return {
        "tag_name": tag,
        "html_url": f"{REPOSITORY}/releases/tag/{tag}",
        "published_at": STAMP,
        "draft": False,
        "prerelease": False,
        "assets": [
            github_asset("b.OMEX", tag),
            github_asset("README.md", tag),
            github_asset("a.omex", tag),
        ],
        **overrides,
    }


def github_asset(name: str, tag: str = "v2") -> dict:
    """Build one uploaded GitHub asset."""
    return {
        "name": name,
        "browser_download_url": f"{REPOSITORY}/releases/download/{tag}/{name}",
        "size": 100,
        "state": "uploaded",
    }


def catalog_with(
    handler: Callable,
    *,
    snapshot: bool = False,
    clock: Callable[[], float] | None = None,
    model_path: str | None = None,
) -> ExampleCatalog:
    """Create one test registry, optionally seeded by a verified prior release."""
    row = {"repository": REPOSITORY, "category": "pbpk", "title": "Public model"}
    if model_path is not None:
        row["modelPath"] = model_path
    if snapshot:
        row.update(
            release={
                "releaseTag": "v2",
                "releaseUrl": f"{REPOSITORY}/releases/tag/v2",
                "publishedAt": STAMP,
                "assets": [
                    {
                        "name": name,
                        "size": 100,
                        "url": f"{REPOSITORY}/releases/download/v2/{name}",
                    }
                    for name in ("b.OMEX", "a.omex")
                ],
            },
            packages=[],
        )
    kwargs = {"clock": clock} if clock is not None else {}
    return ExampleCatalog(
        _read_registry(json.dumps([row])),
        transport=httpx.MockTransport(handler),
        **kwargs,
    )


def api_client(monkeypatch: pytest.MonkeyPatch, catalog: ExampleCatalog) -> TestClient:
    """Attach a mock GitHub transport to the actual catalog routes."""
    monkeypatch.setattr(api, "example_catalog", lambda: catalog)
    return TestClient(api.api, raise_server_exceptions=False)


def test_listing_and_unknown_ids_do_not_request_github(monkeypatch: pytest.MonkeyPatch):
    """Cards load from the registry and unregistered IDs are never sent upstream."""

    def no_request(_: httpx.Request) -> httpx.Response:
        pytest.fail("Catalog listing or an unknown repo requested GitHub")

    client = api_client(monkeypatch, catalog_with(no_request, snapshot=True))
    repos = client.get("/api/example-catalog").json()["repositories"]
    assert repos[0]["id"] == "public-model"
    assert repos[0]["title"] == "Public model"
    assert repos[0]["packages"] == []
    assert repos[0]["release"]["releaseTag"] == "v2"
    unknown = client.get("/api/example-catalog/other-model/latest")
    assert unknown.status_code == 404
    assert "not in the example catalog" in unknown.json()["errors"][0]


def test_latest_assets_etag_and_package_verification(monkeypatch: pytest.MonkeyPatch):
    """Refresh by ETag after the TTL and tie package metadata to the verified assets."""
    now = 0.0
    requests: list[httpx.Request] = []

    def fetch(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert (
            str(request.url)
            == "https://api.github.com/repos/science/public-model/releases/latest"
        )
        if len(requests) == 1:
            return httpx.Response(
                200, json=github_release(), headers={"etag": 'W/"two"'}
            )
        assert request.headers["If-None-Match"] == 'W/"two"'
        if len(requests) == 2:
            return httpx.Response(304)
        return httpx.Response(200, json=github_release("v3"))

    client = api_client(
        monkeypatch, catalog_with(fetch, snapshot=True, clock=lambda: now)
    )
    latest = client.get(LATEST)
    assert latest.status_code == 200
    body = latest.json()
    assert body["releaseTag"] == "v2"
    assert body["publishedAt"] == STAMP
    assert body["stale"] is False
    assert [asset["name"] for asset in body["assets"]] == ["a.omex", "b.OMEX"]
    assert body["assets"][0] == {
        "name": "a.omex",
        "size": 100,
        "url": f"{REPOSITORY}/releases/download/v2/a.omex",
    }
    assert client.get(LATEST).json() == body
    assert len(requests) == 1
    assert (
        client.get("/api/example-catalog").json()["repositories"][0]["packages"] == []
    )

    now += FRESH_SECONDS
    assert client.get(LATEST).json() == body
    assert len(requests) == 2
    now += FRESH_SECONDS
    assert client.get(LATEST).json()["releaseTag"] == "v3"
    assert (
        client.get("/api/example-catalog").json()["repositories"][0]["packages"] is None
    )


def test_stale_release_survives_transient_failure(monkeypatch: pytest.MonkeyPatch):
    """Serve a marked stale snapshot and retry after a short backoff."""
    now = 0.0
    requests = 0

    def fetch(_: httpx.Request) -> httpx.Response:
        nonlocal requests
        requests += 1
        if requests == 1:
            raise httpx.ReadTimeout("temporary outage")
        return httpx.Response(200, json=github_release("v3"))

    client = api_client(
        monkeypatch, catalog_with(fetch, snapshot=True, clock=lambda: now)
    )
    stale = client.get(LATEST)
    assert stale.status_code == 200
    assert stale.json()["releaseTag"] == "v2"
    assert stale.json()["stale"] is True
    assert client.get(LATEST).json() == stale.json()
    assert requests == 1
    now += RETRY_SECONDS
    updated = client.get(LATEST).json()
    assert updated["releaseTag"] == "v3"
    assert updated["stale"] is False


@pytest.mark.parametrize(
    ("status", "overrides", "message"),
    [
        (404, {}, "no public stable release"),
        (403, {}, "no public stable release"),
        (200, {"draft": True}, "no public stable release"),
        (200, {"prerelease": True}, "no public stable release"),
        (200, {"published_at": None}, "no public stable release"),
        (200, {"assets": [github_asset("docs.md")]}, "no COMBINE archive"),
    ],
)
def test_unavailable_release_clears_the_snapshot(
    monkeypatch: pytest.MonkeyPatch, status: int, overrides: dict, message: str
):
    """A present repository without a public stable archive answers 404."""
    client = api_client(
        monkeypatch,
        catalog_with(
            lambda _: httpx.Response(status, json=github_release(**overrides)),
            snapshot=True,
        ),
    )
    response = client.get(LATEST)
    assert response.status_code == 404
    assert message in response.json()["errors"][0]
    assert response.json()["info"] == {}
    assert response.headers["cache-control"] == "no-store"
    assert (
        client.get("/api/example-catalog").json()["repositories"][0]["release"] is None
    )


def test_rate_limit_without_snapshot_returns_503(monkeypatch: pytest.MonkeyPatch):
    """A rate limit has a different result from an unpublished release."""
    client = api_client(
        monkeypatch,
        catalog_with(
            lambda _: httpx.Response(403, headers={"x-ratelimit-remaining": "0"})
        ),
    )
    response = client.get(LATEST)
    assert response.status_code == 503
    assert "temporarily unavailable" in response.json()["errors"][0]


def test_github_cannot_supply_a_different_download_host(
    monkeypatch: pytest.MonkeyPatch,
):
    """Ignore unrelated or unsafe download links even on a registered release."""
    asset = github_asset("unsafe.omex")
    asset["browser_download_url"] = "http://localhost/model.omex"
    client = api_client(
        monkeypatch,
        catalog_with(
            lambda _: httpx.Response(200, json=github_release(assets=[asset]))
        ),
    )
    assert client.get(LATEST).status_code == 503


@pytest.mark.parametrize("suffix", ("xml", "omex"))
def test_registered_model_fallback_uses_the_release_tag(
    monkeypatch: pytest.MonkeyPatch, suffix: str
):
    """Verify the declared model path at the release tag when no OMEX is uploaded."""
    name = f"tissue model.{suffix}"
    model_path = f"models/{name}"
    encoded = f"tissue%20model.{suffix}"
    raw = f"https://raw.githubusercontent.com/science/public-model/v2/models/{encoded}"
    paths: list[str] = []

    def fetch(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        assert request.url.host == "api.github.com"
        if request.url.path.endswith("/releases/latest"):
            return httpx.Response(200, json=github_release(assets=[]))
        assert request.url.params["ref"] == "v2"
        assert request.url.raw_path.endswith(f"{encoded}?ref=v2".encode())
        return httpx.Response(
            200,
            json={
                "name": name,
                "path": model_path,
                "type": "file",
                "size": 1234,
                "download_url": raw,
            },
        )

    client = api_client(monkeypatch, catalog_with(fetch, model_path=model_path))
    response = client.get(LATEST)
    assert response.status_code == 200
    assert response.json()["assets"] == [{"name": name, "url": raw, "size": 1234}]
    assert len(paths) == 2
    assert client.get(LATEST).json() == response.json()
    assert len(paths) == 2
    assert (
        "modelPath" not in client.get("/api/example-catalog").json()["repositories"][0]
    )


def test_released_omex_takes_precedence(monkeypatch: pytest.MonkeyPatch):
    """Skip the declared file lookup when an uploaded archive exists."""

    def fetch(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/releases/latest")
        return httpx.Response(200, json=github_release())

    client = api_client(
        monkeypatch, catalog_with(fetch, model_path="models/tissue.xml")
    )
    assert len(client.get(LATEST).json()["assets"]) == 2


def test_fallback_does_not_use_a_different_ref(monkeypatch: pytest.MonkeyPatch):
    """Discard model metadata if the download path points to another ref."""

    def fetch(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/releases/latest"):
            return httpx.Response(200, json=github_release(assets=[]))
        return httpx.Response(
            200,
            json={
                "name": "tissue.sbml",
                "path": "models/tissue.sbml",
                "type": "file",
                "size": 1234,
                "download_url": "https://raw.githubusercontent.com/science/public-model/main/models/tissue.sbml",
            },
        )

    client = api_client(
        monkeypatch, catalog_with(fetch, model_path="models/tissue.sbml")
    )
    assert client.get(LATEST).status_code == 503


def test_oversized_github_metadata_is_bounded(monkeypatch: pytest.MonkeyPatch):
    """An oversized response keeps the last valid release available."""
    monkeypatch.setattr("sbml4humans.example_catalog.MAX_RELEASE_BYTES", 512)
    client = api_client(
        monkeypatch,
        catalog_with(lambda _: httpx.Response(200, content=b"a" * 1024), snapshot=True),
    )
    response = client.get(LATEST)
    assert response.status_code == 200
    assert response.json()["stale"] is True


def test_duplicate_concurrent_requests_share_one_refresh():
    """Concurrent opens of the same repository use one upstream lookup."""
    requests = 0

    async def fetch(_: httpx.Request) -> httpx.Response:
        nonlocal requests
        requests += 1
        await asyncio.sleep(0)
        return httpx.Response(200, json=github_release())

    async def open_twice():
        catalog = catalog_with(fetch)
        return await asyncio.gather(
            catalog.latest("public-model"),
            catalog.latest("public-model"),
        )

    first, second = asyncio.run(open_twice())
    assert first == second
    assert requests == 1
