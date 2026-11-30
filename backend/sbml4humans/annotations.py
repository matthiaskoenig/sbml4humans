"""Resolution of annotation resources.

Used by the frontend to display information (label, description, cross
references) for the identifiers in the annotations of a model.
"""

import functools
import logging
import os
import re
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future
from pathlib import Path
from typing import Any

import pymetadata
from pydantic import Field
from pymetadata.core.annotation import RDFAnnotation, RDFAnnotationData
from pymetadata.core.miriam import BQB
from pymetadata.webservices.chebi import ChebiQuery
from pymetadata.webservices.uniprot import UniprotQuery

from sbml4humans.annotation_workers import MetadataUnavailable as MetadataUnavailable
from sbml4humans.annotation_workers import fetch_metadata, metadata_workers
from sbml4humans.model import ReportModel


logger = logging.getLogger(__name__)

CACHE_VARIABLE = "SBML4HUMANS_CACHE"

# the longest resource the api resolves, and the form of a ChEBI id it draws
MAX_RESOURCE_LENGTH = 2000
CHEBI_ID = re.compile(r"CHEBI:\d{1,9}")
# an html tag in a text of OLS, `<small>D</small>-galactose` in a definition of ChEBI; a `<`
# which no name follows directly, as in `a < b`, is no tag
HTML_TAG = re.compile(r"</?[A-Za-z][A-Za-z0-9]*(?:\s[^<>]*)?/?>")
# the schemes of an url the report links; an url of another scheme (`javascript:`) is dropped
URL_SCHEMES = ("http://", "https://")
# what the card says where a web service failed
OLS_ERROR = "The Ontology Lookup Service could not be reached."


def configure_cache() -> None:
    """Point the disk cache of pymetadata to `SBML4HUMANS_CACHE` where it is set.

    The deployment keeps the answers of OLS, ChEBI, UniProt and the registry on
    a volume, so that they survive a restart and deployment. Elsewhere pymetadata keeps its default,
    `~/.cache/pymetadata`.
    """
    path = os.environ.get(CACHE_VARIABLE)
    if path:
        pymetadata.CACHE_PATH = Path(path)


configure_cache()


def _text(value: Any) -> str | None:
    """Convert a field to text; a field which carries no text has no value."""
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def _url(value: Any) -> str | None:
    """Convert a field to an url the report links, an http(s) url only."""
    text = _text(value)
    if text and text.lower().startswith(URL_SCHEMES):
        return text
    return None


def _plain(value: Any) -> str | None:
    """Convert a text of OLS to plain text, without the html tags some terms carry.

    `HTML_TAG` is a pattern and no html parser: a text like `a <b and c> d` loses
    the bracketed part, as if it were a tag. Html entities (`&amp;`) are not
    unescaped; the frontend shows the text as Vue text, so nothing of it is
    interpreted as markup.
    """
    text = _text(value)
    return _text(HTML_TAG.sub("", text)) if text else None


def _messages(value: Any) -> list[str]:
    """Convert a field to a list of messages."""
    if not isinstance(value, list):
        return []
    return [str(message) for message in value]


class Collection(ReportModel):
    """The collection of the identifiers.org registry a resource belongs to."""

    prefix: str
    name: str | None = None
    homepage: str | None = None


class Provider(ReportModel):
    """A provider which resolves the identifier of a resource."""

    name: str
    url: str
    official: bool


class CrossReference(ReportModel):
    """A cross reference of an ontology term, a link where OLS gives an url."""

    label: str
    url: str | None = None


class OntologyTerm(ReportModel):
    """The term of a resource in the Ontology Lookup Service."""

    ontology: str | None = None
    label: str | None = None
    iri: str | None = None
    ols_url: str | None = None
    description: str | None = None
    synonyms: list[str] = Field(default_factory=list)
    xrefs: list[CrossReference] = Field(default_factory=list)


class ChebiInfo(ReportModel):
    """The chemical information of a ChEBI compound."""

    formula: str | None = None
    charge: int | None = None
    mass: str | None = None
    structure: bool = False


class UniprotInfo(ReportModel):
    """The information of a UniProt protein."""

    entry: str | None = None
    name: str | None = None
    organism: str | None = None
    genes: list[str] = Field(default_factory=list)
    length: int | None = None
    function: str | None = None


class AnnotationResource(ReportModel):
    """Everything the report shows of one resource of an annotation."""

    resource: str
    collection: Collection | None = None
    identifier: str | None = None
    url: str | None = None
    pattern_match: bool | None = None
    providers: list[Provider] = Field(default_factory=list)
    ontology: OntologyTerm | None = None
    chebi: ChebiInfo | None = None
    uniprot: UniprotInfo | None = None
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)


def _synonyms(values: Any) -> list[str]:
    """The names of the synonyms of OLS, each once, in order."""
    names: list[str] = []
    for value in values if isinstance(values, list) else []:
        name = _plain(value.get("name") if isinstance(value, dict) else value)
        if name and name not in names:
            names.append(name)
    return names


def _xrefs(values: Any) -> list[CrossReference]:
    """The cross references of OLS, labelled `database:id`."""
    xrefs: list[CrossReference] = []
    for value in values if isinstance(values, list) else []:
        if not isinstance(value, dict):
            continue
        identifier = _text(value.get("id"))
        if not identifier:
            continue
        database = _text(value.get("database"))
        label = f"{database}:{identifier}" if database else identifier
        xrefs.append(CrossReference(label=label, url=_url(value.get("url"))))
    return xrefs


def _chebi(term: str, warnings: list[str]) -> ChebiInfo | None:
    """The chemical information of a ChEBI compound, a warning if ChEBI does not know it."""
    info = ChebiQuery.query(term)
    if not info:
        warnings.append(f"Term '{term}' is not on ChEBI.")
        return None
    charge = info.get("charge")
    mass = info.get("mass")
    return ChebiInfo(
        formula=_text(info.get("formula")),
        charge=charge if isinstance(charge, int) else None,
        mass=str(mass) if mass is not None else None,
        structure=bool(info.get("inchikey")),
    )


def _uniprot(accession: str, warnings: list[str]) -> UniprotInfo | None:
    """The information of a UniProt protein, a warning if UniProt does not know it."""
    info = UniprotQuery.query(accession)
    if not info:
        warnings.append(f"Term '{accession}' is not on UniProt.")
        return None
    length = info.get("length")
    return UniprotInfo(
        entry=_text(info.get("entry")),
        name=_text(info.get("name")),
        organism=_text(info.get("organism")),
        genes=[gene for gene in info.get("genes") or [] if isinstance(gene, str)],
        length=length if isinstance(length, int) else None,
        function=_text(info.get("function")),
    )


def resolve_resource(resource: str) -> AnnotationResource:
    """Resolve everything the report shows of an annotation resource.

    Args:
        resource: identifier of the resource (url or MIRIAM urn).

    Returns:
        The typed information of the resource.

    Raises:
        ValueError: if the resource cannot be parsed or its collection is unknown.
    """
    data = RDFAnnotationData(
        annotation=RDFAnnotation(qualifier=BQB.IS, resource=resource)
    )
    warnings = _messages(data.warnings)
    errors = _messages(data.errors)
    if errors:
        logger.warning("Ontology lookup failed.")
    term = _text(data.term)
    label = _plain(data.label)
    iri = _url(data.iri)
    ontology = None
    if label or iri:
        ontology = OntologyTerm(
            ontology=_text(data.ontology),
            label=label,
            iri=iri,
            ols_url=_url(data.ols_url),
            description=_plain(data.description),
            synonyms=_synonyms(data.synonyms),
            xrefs=_xrefs(data.xrefs),
        )
    collection = _text(data.collection)
    return AnnotationResource(
        resource=resource,
        collection=Collection(
            prefix=collection,
            name=_text(data.collection_name),
            homepage=_url(data.collection_homepage),
        )
        if collection
        else None,
        identifier=term,
        url=_url(data.url),
        pattern_match=data.pattern_match,
        providers=[
            Provider(name=p.name, url=url, official=p.official)
            for p in data.providers
            if (url := _url(p.url))
        ],
        ontology=ontology,
        chebi=_chebi(term, warnings) if collection == "chebi" and term else None,
        uniprot=_uniprot(term, warnings) if collection == "uniprot" and term else None,
        warnings=warnings,
        errors=[OLS_ERROR] if errors else [],
    )


class ResourceCache:
    """The resolved resources of this process, in front of the disk cache of pymetadata.

    A resource with a term lives `found_seconds`, a resource with warnings (a
    term the web services do not know) `missing_seconds`, and a resource whose
    web service failed is not kept, so that the next request asks again. Each
    resource is looked up by one request at a time; the requests of a resource
    which is being resolved wait for that lookup. At most `max_entries`
    resources are kept, the least recently used is dropped first.
    """

    def __init__(
        self,
        resolve: Callable[[str], AnnotationResource],
        max_entries: int = 5000,
        found_seconds: float = 24 * 3600,
        missing_seconds: float = 600,
        clock: Callable[[], float] = time.monotonic,
        *,
        max_bytes: int = 16 * 1024**2,
    ) -> None:
        """Keep the resources `resolve` answers."""
        self._resolve = resolve
        self._max_entries = max_entries
        self._max_bytes = max_bytes
        self._bytes = 0
        self._found_seconds = found_seconds
        self._missing_seconds = missing_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: OrderedDict[str, tuple[float, AnnotationResource, int]] = (
            OrderedDict()
        )
        self._pending: dict[str, Future[AnnotationResource]] = {}

    def _lifetime(self, value: AnnotationResource) -> float | None:
        """How long a resource is kept, None when it is not kept at all."""
        if value.errors:
            return None
        return self._missing_seconds if value.warnings else self._found_seconds

    def _cached(self, resource: str) -> AnnotationResource | None:
        entry = self._entries.get(resource)
        if entry is None:
            return None
        if entry[0] > self._clock():
            self._entries.move_to_end(resource)
            return entry[1]
        self._bytes -= entry[2]
        del self._entries[resource]
        return None

    def peek(self, resource: str) -> AnnotationResource | None:
        """Return a fresh cache entry without claiming a worker slot."""
        with self._lock:
            return self._cached(resource)

    def get(self, resource: str) -> AnnotationResource:
        """The resolved resource, from the cache while it lives."""
        with self._lock:
            entry = self._cached(resource)
            if entry is not None:
                return entry
            future = self._pending.get(resource)
            owner = future is None
            if future is None:
                future = Future()
                self._pending[resource] = future
        if not owner:
            return future.result()
        try:
            value = self._resolve(resource)
            lifetime = self._lifetime(value)
            size = len(value.model_dump_json().encode()) if lifetime is not None else 0
            with self._lock:
                self._pending.pop(resource, None)
                if lifetime is not None and size <= self._max_bytes:
                    self._entries[resource] = (self._clock() + lifetime, value, size)
                    self._bytes += size
                    self._entries.move_to_end(resource)
                    while (
                        len(self._entries) > self._max_entries
                        or self._bytes > self._max_bytes
                    ):
                        _, (_, _, evicted) = self._entries.popitem(last=False)
                        self._bytes -= evicted
        except BaseException as err:
            with self._lock:
                if self._pending.get(resource) is future:
                    del self._pending[resource]
            future.set_exception(err)
            raise
        future.set_result(value)
        return value


@functools.cache
def resource_cache() -> ResourceCache:
    """The cache of the resolved resources of this process."""
    return ResourceCache(_load_resource)


def _load_resource(resource: str) -> AnnotationResource:
    payload = fetch_metadata("resource", resource)
    if payload is None:
        raise MetadataUnavailable("The metadata service did not return a resource.")
    return AnnotationResource.model_validate_json(payload)


async def lookup_resource(resource: str) -> AnnotationResource:
    """Resolve a resource through the independent metadata admission budget."""
    cache = resource_cache()
    value = cache.peek(resource)
    if value is not None:
        return value
    try:
        return await metadata_workers().lookup(
            ("resource", resource), lambda: cache.get(resource)
        )
    except MetadataUnavailable as error:
        return AnnotationResource(resource=resource, errors=[str(error)])


async def lookup_structure(chebi: str) -> bytes | None:
    """Resolve one ChEBI SVG through the same bounded metadata workers."""
    if not CHEBI_ID.fullmatch(chebi):
        return None
    return await metadata_workers().lookup(
        ("structure", chebi), lambda: fetch_metadata("structure", chebi)
    )
