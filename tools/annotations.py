"""Development-only annotation wire contract."""

from pydantic import Field

from tools.model import ReportModel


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
