"""Public GitHub release metadata for the registered model repositories."""

import asyncio
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from importlib.resources import files
from time import monotonic
from typing import Literal
from urllib.parse import quote, unquote, urlsplit

import httpx
from pydantic import (
    AnyHttpUrl,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
)
from pydantic.alias_generators import to_camel

from sbml4humans.bounded_http import aiter_body
from sbml4humans.limits import ContentTooLargeError


logger = logging.getLogger(__name__)
FRESH_SECONDS = 300
RETRY_SECONDS = 30
TOTAL_TIMEOUT = 6
MAX_RELEASE_BYTES = 2 * 1024 * 1024
REPOSITORY = re.compile(
    r"https://github\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9_.-]{1,100})/?"
)
REPOSITORY_ID = re.compile(r"[A-Za-z0-9_.-]{1,100}")
Category = Literal["pbpk", "tissue"]


class _CatalogModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, frozen=True
    )


class ReleaseAsset(_CatalogModel):
    """A model file or COMBINE archive at a particular release tag."""

    name: str
    url: str
    size: int = Field(ge=0)


class CatalogRelease(_CatalogModel):
    """One stable GitHub release with its available model files."""

    release_tag: str
    release_url: str
    published_at: AwareDatetime
    assets: tuple[ReleaseAsset, ...]
    stale: bool = False


class CatalogRepository(_CatalogModel):
    """A registered source and its last known release."""

    id: str
    repository: str
    category: Category
    title: str
    summary: str | None = None
    website: AnyHttpUrl | None = None
    packages: tuple[str, ...] | None = None
    release: CatalogRelease | None = None
    model_path: str | None = Field(default=None, exclude=True)


class CatalogResponse(_CatalogModel):
    """The repository cards available without a request to GitHub."""

    repositories: tuple[CatalogRepository, ...]


class _RegistryRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repository: str
    category: Category
    id: str | None = None
    title: str | None = None
    summary: str | None = None
    website: AnyHttpUrl | None = None
    packages: tuple[str, ...] | None = None
    release: CatalogRelease | None = None
    model_path: str | None = Field(default=None, validation_alias="modelPath")


class _GitHubAsset(BaseModel):
    name: str
    browser_download_url: str
    size: int = Field(ge=0)
    state: str


class _GitHubRelease(BaseModel):
    tag_name: str
    html_url: str
    published_at: AwareDatetime | None
    draft: bool
    prerelease: bool
    assets: list[_GitHubAsset]


class _GitHubFile(BaseModel):
    name: str
    path: str
    type: str
    size: int = Field(ge=0)
    download_url: str


class NoCatalogRelease(Exception):
    """The requested public stable release or its archives are unavailable."""


class CatalogUnavailable(Exception):
    """GitHub could not be reached and there is no cached release to use."""


@dataclass(slots=True)
class _CachedRelease:
    release: CatalogRelease | None
    etag: str | None = None
    expires_at: float = 0
    missing: str | None = None

    def result(self) -> CatalogRelease:
        if self.release is not None:
            return self.release
        if self.missing is not None:
            raise NoCatalogRelease(self.missing)
        raise CatalogUnavailable(
            "GitHub is temporarily unavailable. Try again in a moment."
        )


def _github_url(
    url: str, repository: str, suffix: str, *, host: str = "github.com"
) -> bool:
    """Accept only HTTPS links to the expected path of this repository."""
    try:
        parsed = urlsplit(url)
        path = unquote(parsed.path, errors="strict")
    except ValueError:
        return False
    prefix = urlsplit(repository).path
    return (
        parsed.scheme == "https"
        and parsed.netloc.casefold() == host
        and not any(character.isspace() or ord(character) < 32 for character in url)
        and not parsed.query
        and not parsed.fragment
        and path[: len(prefix)].casefold() == prefix.casefold()
        and path[len(prefix) :] == suffix
    )


def _archive_name(name: str) -> bool:
    return (
        name.casefold().endswith(".omex")
        and "/" not in name
        and "\\" not in name
        and not any(ord(character) < 32 for character in name)
    )


def _relative_path(path: str, limit: int) -> bool:
    return (
        len(path) <= limit
        and "\\" not in path
        and not any(ord(character) < 32 for character in path)
        and all(part not in {"", ".", ".."} for part in path.split("/"))
    )


def _model_download(asset: ReleaseAsset, repository: str, tag: str, path: str) -> bool:
    return asset.name == path.rsplit("/", 1)[-1] and _github_url(
        asset.url, repository, f"/{tag}/{path}", host="raw.githubusercontent.com"
    )


def _valid_release(
    repository: str, release: CatalogRelease, model_path: str | None
) -> bool:
    tag = release.release_tag
    if not (
        _relative_path(tag, 255)
        and _github_url(release.release_url, repository, f"/releases/tag/{tag}")
        and release.assets
    ):
        return False
    return all(
        _archive_name(asset.name)
        and _github_url(asset.url, repository, f"/releases/download/{tag}/{asset.name}")
        for asset in release.assets
    ) or (
        model_path is not None
        and len(release.assets) == 1
        and _model_download(release.assets[0], repository, tag, model_path)
    )


def _read_registry(content: str) -> dict[str, CatalogRepository]:
    rows = TypeAdapter(list[_RegistryRow]).validate_json(content)
    result = {}
    for row in rows:
        parts = REPOSITORY.fullmatch(row.repository)
        if parts is None or parts[2] in {".", ".."}:
            raise ValueError(f"Invalid model repository '{row.repository}'.")
        repository = row.repository.rstrip("/")
        repo_id = row.id or parts[2].lower()
        if (
            not REPOSITORY_ID.fullmatch(repo_id)
            or repo_id in {".", ".."}
            or repo_id in result
        ):
            raise ValueError(f"Invalid or duplicate catalog ID '{repo_id}'.")
        model_path = row.model_path
        if model_path is not None and not (
            _relative_path(model_path, 512)
            and model_path.casefold().endswith((".omex", ".xml", ".sbml"))
        ):
            raise ValueError(f"Invalid model path for '{repo_id}'.")
        if row.release and not _valid_release(repository, row.release, model_path):
            raise ValueError(f"Invalid release snapshot for '{repo_id}'.")
        if row.packages is not None and row.release is None:
            raise ValueError(f"Package classification for '{repo_id}' needs a release.")
        result[repo_id] = CatalogRepository(
            id=repo_id,
            repository=repository,
            category=row.category,
            title=row.title or parts[2],
            summary=row.summary,
            website=row.website,
            packages=row.packages,
            release=row.release,
            model_path=model_path,
        )
    return result


def _check_response(response: httpx.Response, missing: str) -> None:
    if response.status_code in {401, 404, 410} or (
        response.status_code == 403
        and response.headers.get("x-ratelimit-remaining") != "0"
        and "retry-after" not in response.headers
    ):
        raise NoCatalogRelease(missing)
    if response.status_code != 200:
        raise CatalogUnavailable(f"GitHub returned HTTP {response.status_code}.")


async def _bounded_json[Model: BaseModel](
    response: httpx.Response, model: type[Model]
) -> Model:
    content = bytearray()
    try:
        async for chunk in aiter_body(response, MAX_RELEASE_BYTES):
            content.extend(chunk)
    except ContentTooLargeError as error:
        raise CatalogUnavailable("GitHub metadata exceeded its size limit.") from error
    return model.model_validate_json(content)


async def _model_asset(
    client: httpx.AsyncClient, repo: CatalogRepository, tag: str, path: str
) -> ReleaseAsset:
    slug = urlsplit(repo.repository).path
    async with client.stream(
        "GET",
        f"https://api.github.com/repos{slug}/contents/{quote(path)}",
        params={"ref": tag},
    ) as response:
        _check_response(response, "This stable release has no registered model file.")
        file = await _bounded_json(response, _GitHubFile)
    asset = ReleaseAsset(name=file.name, size=file.size, url=file.download_url)
    if (
        file.type != "file"
        or file.path != path
        or not _model_download(asset, repo.repository, tag, path)
    ):
        raise CatalogUnavailable("GitHub sent unexpected model links.")
    return asset


class ExampleCatalog:
    """A lazy, coalesced cache of stable public releases for a fixed registry."""

    def __init__(
        self,
        repositories: dict[str, CatalogRepository],
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        """Create the cache without connecting to GitHub."""
        self._repositories = repositories
        self._cache = {
            repo_id: _CachedRelease(repo.release)
            for repo_id, repo in repositories.items()
        }
        self._locks = {repo_id: asyncio.Lock() for repo_id in repositories}
        self._transport = transport
        self._clock = clock

    def list(self) -> CatalogResponse:
        """List repository metadata immediately, even if GitHub is offline."""
        cards = []
        for repo_id, repo in self._repositories.items():
            release = self._cache[repo_id].release
            # This classification was measured against exactly these release assets.
            verified = (
                release is not None
                and repo.release is not None
                and release.release_tag == repo.release.release_tag
                and set(release.assets) == set(repo.release.assets)
            )
            cards.append(
                repo.model_copy(
                    update={
                        "release": release,
                        "packages": repo.packages if verified else None,
                    }
                )
            )
        return CatalogResponse(repositories=tuple(cards))

    async def latest(self, repo_id: str) -> CatalogRelease:
        """Resolve the latest stable release and reuse it for nearby requests."""
        repo = self._repositories.get(repo_id)
        if repo is None:
            raise NoCatalogRelease(
                "This model repository is not in the example catalog."
            )
        async with self._locks[repo_id]:
            cached = self._cache[repo_id]
            if cached.expires_at > self._clock():
                return cached.result()
            try:
                release, etag = await self._fetch(repo, cached)
            except NoCatalogRelease as error:
                cached = _CachedRelease(None, missing=str(error))
            except (
                httpx.HTTPError,
                TimeoutError,
                ValidationError,
                CatalogUnavailable,
            ) as error:
                logger.warning(
                    "Could not check the release of %s (%s)",
                    repo.id,
                    type(error).__name__,
                )
                stale = (
                    cached.release.model_copy(update={"stale": True})
                    if cached.release
                    else None
                )
                cached = _CachedRelease(
                    stale,
                    cached.etag,
                    expires_at=self._clock() + RETRY_SECONDS,
                )
                self._cache[repo_id] = cached
                return cached.result()
            else:
                cached = _CachedRelease(release, etag)
            cached.expires_at = self._clock() + FRESH_SECONDS
            self._cache[repo_id] = cached
            return cached.result()

    async def _fetch(
        self, repo: CatalogRepository, cached: _CachedRelease
    ) -> tuple[CatalogRelease, str | None]:
        repository = repo.repository
        slug = urlsplit(repository).path
        headers = {
            "Accept": "application/vnd.github+json",
            "Accept-Encoding": "identity",
            "User-Agent": "SBML4Humans",
            "X-GitHub-Api-Version": "2026-03-10",
        }
        conditional = {"If-None-Match": cached.etag} if cached.etag else None
        async with (
            asyncio.timeout(TOTAL_TIMEOUT),
            httpx.AsyncClient(
                follow_redirects=False,
                timeout=httpx.Timeout(5.0, connect=2.0),
                transport=self._transport,
                headers=headers,
            ) as client,
        ):
            async with client.stream(
                "GET",
                f"https://api.github.com/repos{slug}/releases/latest",
                headers=conditional,
            ) as response:
                if (
                    response.status_code == 304
                    and cached.release is not None
                    and cached.etag is not None
                ):
                    return cached.release.model_copy(
                        update={"stale": False}
                    ), cached.etag
                _check_response(
                    response, "This repository has no public stable release available."
                )
                upstream = await _bounded_json(response, _GitHubRelease)
                etag = response.headers.get("etag")

            published_at = upstream.published_at
            if upstream.draft or upstream.prerelease or published_at is None:
                raise NoCatalogRelease(
                    "This repository has no public stable release available."
                )
            assets = tuple(
                ReleaseAsset(
                    name=asset.name, url=asset.browser_download_url, size=asset.size
                )
                for asset in sorted(
                    upstream.assets, key=lambda item: item.name.casefold()
                )
                if asset.state == "uploaded" and _archive_name(asset.name)
            )
            tag = upstream.tag_name
            if not assets:
                if repo.model_path is None:
                    raise NoCatalogRelease(
                        "The latest stable release has no COMBINE archive (.omex)."
                    )
                if not _relative_path(tag, 255):
                    raise CatalogUnavailable("GitHub sent an invalid release tag.")
                assets = (await _model_asset(client, repo, tag, repo.model_path),)

        release = CatalogRelease(
            release_tag=tag,
            release_url=upstream.html_url,
            published_at=published_at,
            assets=assets,
        )
        if not _valid_release(repository, release, repo.model_path):
            raise CatalogUnavailable("GitHub sent unexpected release links.")
        return release, etag


@lru_cache(maxsize=1)
def example_catalog() -> ExampleCatalog:
    """Read the packaged catalog on first use."""
    registry = files("sbml4humans.resources").joinpath("example-repositories.json")
    return ExampleCatalog(_read_registry(registry.read_text(encoding="utf-8")))
