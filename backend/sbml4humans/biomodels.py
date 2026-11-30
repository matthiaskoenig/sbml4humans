"""A bounded client for the public BioModels API."""

import asyncio
import logging
import re
from collections import OrderedDict
from collections.abc import Callable
from html.parser import HTMLParser
from time import monotonic
from typing import Any, Literal
from urllib.parse import quote, urlencode

import httpx
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError
from pydantic.alias_generators import to_camel

from sbml4humans.bounded_http import aiter_body
from sbml4humans.limits import ContentTooLargeError


BASE_URL = "https://www.biomodels.org"
PAGE_SIZE = 20
MAX_OFFSET = 1_000_000
MAX_QUERY_LENGTH = 400
API_TIMEOUT = 8
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
CACHE_SECONDS = 300
MODEL_ID = re.compile(r"(?:BIOMD|MODEL)[0-9]{10}", re.IGNORECASE | re.ASCII)
CURATION = {"curated": "Manually curated", "non-curated": "Non-curated"}
Curation = Literal["curated", "non-curated"]
CurationFilter = Literal["all", "curated", "non-curated"]
logger = logging.getLogger(__name__)


class BioModelsQueryError(Exception):
    """The submitted model ID or search query was invalid."""


class BioModelsNotFound(Exception):
    """The requested ID is not available as a public model."""


class BioModelsUnavailable(Exception):
    """A usable response could not be obtained from BioModels."""


class _Response(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, frozen=True
    )


class BioModelsHit(_Response):
    """A public result from the model search index."""

    id: str
    name: str
    format: str | None
    url: str


class BioModelsResults(_Response):
    """One page of the provider's search results."""

    total: int
    offset: int
    page_size: int
    models: tuple[BioModelsHit, ...]


class BioModelsPublication(_Response):
    """Bibliographic metadata associated with the model."""

    title: str | None
    journal: str | None
    year: int | None
    url: str | None


class BioModelsAnnotation(_Response):
    """A model-level annotation from the provider."""

    resource: str
    accession: str
    name: str | None


class BioModelsFile(_Response):
    """An SBML file or COMBINE archive accepted by the report loader."""

    name: str
    format: Literal["SBML", "OMEX"]
    url: str
    size: int | None


class BioModelsDetail(BioModelsHit):
    """The preview and openable files of a model."""

    description: str | None
    curation: Curation | None
    format_version: str | None
    publication: BioModelsPublication | None
    annotations: tuple[BioModelsAnnotation, ...]
    files: tuple[BioModelsFile, ...]


class _SearchResponse(BaseModel):
    matches: int = Field(ge=0)
    models: tuple[dict[str, Any], ...]


class _Description(HTMLParser):
    """Extract prose from the provider's HTML or SBML notes."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.hidden = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self.hidden += 1
        elif tag in {"p", "div", "li", "br", "h1", "h2", "h3"}:
            self.parts.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if self.hidden and tag in {"script", "style"}:
            self.hidden -= 1
        elif tag in {"p", "div", "li", "h1", "h2", "h3"}:
            self.parts.append(" ")

    def handle_data(self, data: str) -> None:
        if not self.hidden:
            self.parts.append(data)


def _text(value: object, limit: int = 240) -> str | None:
    if not isinstance(value, str):
        return None
    return " ".join(value.split())[:limit] or None


def _description(raw: object) -> str | None:
    if not isinstance(raw, str) or not raw:
        return None
    parser = _Description()
    parser.feed(raw[:32_000])
    parser.close()
    text = "".join(parser.parts)
    text = re.split(r"\bTerms of use\b", text, flags=re.IGNORECASE, maxsplit=1)[0]
    return _text(text, 1200)


def _items(value: object) -> list[dict[str, Any]]:
    return (
        [item for item in value if isinstance(item, dict)]
        if isinstance(value, list)
        else []
    )


def _publication(raw: object) -> BioModelsPublication | None:
    if not isinstance(raw, dict):
        return None
    title = _text(raw.get("title"))
    journal = _text(raw.get("journal"))
    year = raw.get("year")
    accession = _text(raw.get("accession"))
    provider = _text(raw.get("type"))
    url = None
    if accession and provider:
        if provider == "PubMed ID" and re.fullmatch(r"[0-9]{1,10}", accession):
            url = f"https://pubmed.ncbi.nlm.nih.gov/{accession}/"
        if provider.casefold() == "doi":
            doi = accession.removeprefix("doi:")
            if re.fullmatch(r"10\.[0-9]{4,9}/\S+", doi):
                url = f"https://doi.org/{quote(doi, safe='/')}"
    if title is None and journal is None and url is None:
        return None
    return BioModelsPublication(
        title=title, journal=journal, year=year if type(year) is int else None, url=url
    )


def _annotations(raw: object) -> tuple[BioModelsAnnotation, ...]:
    found: dict[tuple[str, str], BioModelsAnnotation] = {}
    for item in _items(raw):
        resource = _text(item.get("resource"))
        accession = _text(item.get("accession"))
        if resource and accession:
            found.setdefault(
                (resource, accession),
                BioModelsAnnotation(
                    resource=resource, accession=accession, name=_text(item.get("name"))
                ),
            )
        if len(found) >= 12:
            break
    return tuple(found.values())


def _files(
    model_id: str, file_format: str | None, raw: object
) -> tuple[BioModelsFile, ...]:
    if not isinstance(raw, dict):
        return ()
    main = _items(raw.get("main"))
    additional = _items(raw.get("additional"))
    base = f"{BASE_URL}/model/download/{model_id}"
    files: dict[str, BioModelsFile] = {}
    for item, is_main in [(item, True) for item in main] + [
        (item, False) for item in additional
    ]:
        name = item.get("name")
        if not isinstance(name, str) or not re.fullmatch(
            r"[^/\\\x00-\x1f\x7f]{1,255}", name
        ):
            continue
        lowered = name.lower()
        format: Literal["SBML", "OMEX"]
        if lowered.endswith(".omex"):
            format = "OMEX"
        elif lowered.endswith((".sbml", ".sbml.gz")) or (
            is_main and file_format == "SBML" and lowered.endswith((".xml", ".xml.gz"))
        ):
            format = "SBML"
        else:
            continue
        raw_size = str(item.get("fileSize") or "")
        size = int(raw_size) if re.fullmatch(r"[0-9]{1,16}", raw_size) else None
        files[name] = BioModelsFile(
            name=name,
            format=format,
            url=f"{base}?{urlencode({'filename': name})}",
            size=size,
        )
        if len(files) >= 20:
            break
    if files and not any(file.format == "OMEX" for file in files.values()):
        files[""] = BioModelsFile(
            name="COMBINE archive", format="OMEX", url=base, size=None
        )
    return tuple(files.values())


def _search_query(text: str, curation: CurationFilter) -> str:
    # BioModels indexes PubMed numbers as keywords. Ontology IDs need a literal colon.
    query = re.sub(
        r'\b(?:PMID|PUBMED):\s*"?([0-9]{1,10})"?', r"\1", text.strip(), flags=re.I
    )
    query = re.sub(r"\b(GO|CHEBI|SBO):(?=[0-9])", r"\1\:", query, flags=re.I)
    if curation != "all":
        query = f'({query}) AND curationstatus:"{CURATION[curation]}"'
    return query


class BioModelsClient:
    """Only the configured public search and model routes are requested."""

    def __init__(
        self,
        transport: httpx.AsyncBaseTransport | None = None,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        """Create a client with bounded in-memory caching and request concurrency."""
        self._transport = transport
        self._clock = clock
        self._cache: OrderedDict[
            tuple[str, ...], tuple[float, BioModelsDetail | BioModelsResults]
        ] = OrderedDict()
        self._capacity = asyncio.Semaphore(8)

    def _cached(
        self, key: tuple[str, ...]
    ) -> BioModelsDetail | BioModelsResults | None:
        entry = self._cache.pop(key, None)
        if entry is None or entry[0] <= self._clock():
            return None
        self._cache[key] = entry
        return entry[1]

    def _remember(
        self, key: tuple[str, ...], result: BioModelsDetail | BioModelsResults
    ) -> None:
        self._cache[key] = (self._clock() + CACHE_SECONDS, result)
        if len(self._cache) > 128:
            self._cache.popitem(last=False)

    async def _get(self, path: str, params: dict[str, str | int]) -> bytes:
        try:
            async with (
                asyncio.timeout(API_TIMEOUT),
                self._capacity,
                httpx.AsyncClient(
                    transport=self._transport, follow_redirects=False
                ) as client,
                client.stream(
                    "GET",
                    f"{BASE_URL}{path}",
                    params={**params, "format": "json"},
                    headers={
                        "Accept": "application/json",
                        "Accept-Encoding": "identity",
                    },
                ) as response,
            ):
                if response.status_code in {400, 422} and path == "/search":
                    raise BioModelsQueryError(
                        "BioModels could not read that search. Try a name, publication, or annotation ID."
                    )
                if response.status_code == 404 and path != "/search":
                    raise BioModelsNotFound(
                        "No public BioModels entry was found for that identifier."
                    )
                response.raise_for_status()
                payload = bytearray()
                async for chunk in aiter_body(response, MAX_RESPONSE_BYTES):
                    if len(payload) + len(chunk) > MAX_RESPONSE_BYTES:
                        raise BioModelsUnavailable(
                            "The BioModels response exceeded the size limit. Try a narrower search or open BioModels directly."
                        )
                    payload.extend(chunk)
                return bytes(payload)
        except ContentTooLargeError as exc:
            raise BioModelsUnavailable(
                "The BioModels response exceeded the size limit. Try a narrower search or open BioModels directly."
            ) from exc
        except (httpx.HTTPError, TimeoutError) as exc:
            logger.info("BioModels request failed: %s", type(exc).__name__)
            raise BioModelsUnavailable(
                "BioModels is temporarily unavailable. Try again or open BioModels directly."
            ) from exc

    async def search(
        self, text: str, offset: int, curation: CurationFilter
    ) -> BioModelsResults:
        """Search one page, preserving the provider's result ordering."""
        if not text.strip() or len(text) > MAX_QUERY_LENGTH:
            raise BioModelsQueryError("Enter a search term or a BioModels identifier.")
        query = _search_query(text, curation)
        key = ("search", query, str(offset))
        cached = self._cached(key)
        if isinstance(cached, BioModelsResults):
            return cached
        body = await self._get(
            "/search", {"query": query, "offset": offset, "numResults": PAGE_SIZE}
        )
        try:
            payload = _SearchResponse.model_validate_json(body)
        except ValidationError as exc:
            raise BioModelsUnavailable(
                "BioModels returned unreadable search results. Try again later."
            ) from exc
        results = []
        for model in payload.models[:PAGE_SIZE]:
            model_id = model.get("id")
            if not isinstance(model_id, str) or not MODEL_ID.fullmatch(model_id):
                continue
            results.append(
                BioModelsHit(
                    id=model_id,
                    name=_text(model.get("name")) or model_id,
                    format=_text(model.get("format")),
                    url=f"{BASE_URL}/{model_id}",
                )
            )
        result = BioModelsResults(
            total=payload.matches,
            offset=offset,
            page_size=PAGE_SIZE,
            models=tuple(results),
        )
        self._remember(key, result)
        return result

    async def detail(self, model_id: str) -> BioModelsDetail:
        """Look up one public model with a canonical accession or submission ID."""
        if not MODEL_ID.fullmatch(model_id):
            raise BioModelsQueryError(
                "Use a BioModels ID beginning with BIOMD or MODEL followed by 10 digits."
            )
        model_id = model_id.upper()
        key = ("detail", model_id)
        cached = self._cached(key)
        if isinstance(cached, BioModelsDetail):
            return cached
        body = await self._get(f"/{model_id}", {})
        try:
            data = TypeAdapter(dict[str, Any]).validate_json(body)
        except ValidationError as exc:
            raise BioModelsUnavailable(
                "BioModels returned unreadable model metadata. Try again later."
            ) from exc
        if model_id not in (data.get("submissionId"), data.get("publicationId")):
            raise BioModelsUnavailable(
                "BioModels returned metadata for a different model. Open the entry on BioModels."
            )
        raw_format = data.get("format")
        format_name = (
            _text(raw_format.get("name"))
            if isinstance(raw_format, dict)
            else _text(raw_format)
        )
        format_version = (
            _text(raw_format.get("version")) if isinstance(raw_format, dict) else None
        )
        raw_curation = data.get("curationStatus")
        curation: Curation | None = None
        if raw_curation == "CURATED":
            curation = "curated"
        elif raw_curation == "NON_CURATED":
            curation = "non-curated"
        result = BioModelsDetail(
            id=model_id,
            name=_text(data.get("name")) or model_id,
            format=format_name,
            format_version=format_version,
            url=f"{BASE_URL}/{model_id}",
            description=_description(data.get("description")),
            curation=curation,
            publication=_publication(data.get("publication")),
            annotations=_annotations(data.get("modelLevelAnnotations")),
            files=_files(model_id, format_name, data.get("files")),
        )
        self._remember(key, result)
        return result


biomodels = BioModelsClient()
