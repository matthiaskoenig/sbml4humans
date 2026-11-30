"""The data model of the report.

One pydantic class per SBML object with the attributes of the specification,
the `Report` of a document and the `LinkGraph` connecting the objects. Python
uses snake_case, the JSON of the frontend camelCase (`by_alias=True`).
"""

from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    WithJsonSchema,
    model_serializer,
)
from pydantic.alias_generators import to_camel


class ReportModel(BaseModel):
    """Base of every class of the report: camelCase aliases in JSON.

    `ser_json_inf_nan` writes the three constants of a double which JSON has no
    literal for as the strings pydantic defines for them, `"Infinity"`,
    `"-Infinity"` and `"NaN"`. The default of pydantic is `null`, which makes
    an unbounded flux, a value which is not a number and an attribute the file
    does not set at all the same three characters in a report.
    """

    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, ser_json_inf_nan="strings"
    )


# a double of SBML, which may be infinite or not a number (core §3.1.5). The
# schema says what the api sends, so that the generated types of the frontend
# carry the constants as well and every renderer of a number has to read them.
Double = Annotated[
    float,
    WithJsonSchema(
        {
            "anyOf": [
                {"type": "number"},
                {"const": "Infinity"},
                {"const": "-Infinity"},
                {"const": "NaN"},
            ]
        }
    ),
]


# -------------------------------------------------------------------------------------
# value types
# -------------------------------------------------------------------------------------
class Math(ReportModel):
    """The math of an element as latex and as L3 formula string.

    The latex is absent for math the shared Rust renderer cannot typeset,
    and the report then shows the infix formula alone.
    """

    latex: str | None = None
    formula: str


class CVTerm(ReportModel):
    """An annotation: an SBML biological or model qualifier with its resources.

    A term can carry terms of its own, which qualify it further: the evidence
    for a relation or the modification of a protein (core §6).
    """

    qualifier: str
    resources: list[str]
    nested: list["CVTerm"] = Field(default_factory=list)


class Creator(ReportModel):
    """A creator of the model history."""

    given_name: str | None = None
    family_name: str | None = None
    organization: str | None = None
    email: str | None = None


class ModelHistory(ReportModel):
    """The history of an element: creators and dates."""

    creators: list[Creator] = Field(default_factory=list)
    created_date: str | None = None
    modified_dates: list[str] = Field(default_factory=list)


class ConversionFactor(ReportModel):
    """The conversion factor parameter of a model or species."""

    sid: str
    value: Double | None = None
    units: str | None = None


class Package(ReportModel):
    """An SBML package used by the document."""

    prefix: str
    version: int


# -------------------------------------------------------------------------------------
# base of the objects
# -------------------------------------------------------------------------------------
class SBase(ReportModel):
    """The attributes every SBML object shares."""

    pk: str
    sbml_type: str
    id: str | None = None
    meta_id: str | None = None
    name: str | None = None
    sbo: str | None = None
    notes: str | None = None
    cvterms: list[CVTerm] = Field(default_factory=list)
    history: ModelHistory | None = None
    xml: str | None = None
    comp: "CompSBase | None" = None
    uncertainties: list["Uncertainty"] = Field(default_factory=list)
    key_value_pairs: list["KeyValuePair"] = Field(default_factory=list)
    lists: list["ListOf"] = Field(default_factory=list)


class ListOf(SBase):
    """A ListOf container of an element which carries something of its own.

    Every `ListOf` class of SBML derives from `SBase` (core §4.2.7): a
    `listOfSpecies` or a `listOfReactants` may carry a metaid, an SBO term,
    notes and an annotation, and from Level 3 Version 2 on an id and a name.
    The report has one type for all of them, which `element` tells apart by the
    name the list has in the file, and carries a list only where it states one
    of these, in the `lists` of the element which owns it. The elements of the
    list stay where the report has them, in the `list_of_species` of the model,
    so the list carries their number alone and its `xml` is the list without
    them.
    """

    sbml_type: Literal["ListOf"] = "ListOf"
    element: str
    size: int


class KeyValuePair(ReportModel):
    """One entry of the controlled annotation of fbc Version 3 (fbc §3.17).

    A key value pair carries metadata which no attribute of SBML holds, and
    libsbml reads it from the annotation of any element. It is a nested object
    of that element and not an element of the report: nothing references it, it
    references nothing, and libsbml does not read the identifier and the name
    the specification allows it back from a file.
    """

    key: str | None = None
    value: str | None = None
    uri: str | None = None


class UncertParameter(SBase):
    """One statistical measure of a distrib uncertainty (distrib §3.11).

    The `type` says which statistic the parameter describes, and the statistic
    is given either as a number in `value` or as the element `var` names. A
    parameter of the type `distribution` or `externalParameter` describes
    itself by its `definition_url`, its math and the parameters nested in it.
    """

    sbml_type: Literal["UncertParameter"] = "UncertParameter"
    type: str | None = None
    var: str | None = None
    value: Double | None = None
    units: str | None = None
    definition_url: str | None = None
    math: Math | None = None
    uncert_parameters: list["UncertMeasure"] = Field(default_factory=list)


class UncertSpan(UncertParameter):
    """An uncertainty which is an interval (distrib §3.12).

    The four kinds of uncertainty which are a span, the range, the confidence
    interval, the credible interval and the interquartile range, carry their
    two ends here instead of the single `value` of an `UncertParameter`: each
    end as a number or as the element the `var` of that end names.
    """

    sbml_type: Literal["UncertSpan"] = "UncertSpan"
    value_lower: Double | None = None
    value_upper: Double | None = None
    var_lower: str | None = None
    var_upper: str | None = None


# a measure of an uncertainty is a parameter or the span a parameter becomes
# when the statistic is an interval (distrib §3.11.1). The span comes first,
# because it validates as the parameter it derives from as well.
UncertMeasure = UncertSpan | UncertParameter


class Uncertainty(SBase):
    """A distrib uncertainty of an element."""

    sbml_type: Literal["Uncertainty"] = "Uncertainty"
    uncert_parameters: list["UncertMeasure"] = Field(default_factory=list)


# -------------------------------------------------------------------------------------
# the references of comp, which every element carries and which are `SBase`
# -------------------------------------------------------------------------------------
class SBaseRefFields(SBase):
    """The fields of a comp reference to an element (comp §3.7).

    A reference names one element of a model by its port, its id, its unit id
    or its meta id, and may carry a reference of its own which reaches into a
    submodel of that model. `Port`, `Deletion`, `ReplacedElement` and
    `ReplacedBy` derive from `SBaseRef` in the specification, so they carry
    these fields next to the attributes of their own class. The class holds the
    fields alone and leaves `sbml_type` to the classes below it, each of which
    pins it to its own name.
    """

    port_ref: str | None = None
    id_ref: str | None = None
    unit_ref: str | None = None
    meta_id_ref: str | None = None
    sbase_ref: "SBaseRef | None" = None


class SBaseRef(SBaseRefFields):
    """A link of a reference chain, which names an element of a submodel.

    The chain starts at a port, a deletion, a replaced element or a replaced
    by, whose reference names a submodel; every further link names an element
    of the model that submodel instantiates (comp §3.7.2).
    """

    sbml_type: Literal["SBaseRef"] = "SBaseRef"


class Deletion(SBaseRefFields):
    """An element of a submodel which is removed before it is instantiated."""

    sbml_type: Literal["Deletion"] = "Deletion"


class ReplacedBy(SBaseRefFields):
    """The element of a submodel which replaces this element."""

    sbml_type: Literal["ReplacedBy"] = "ReplacedBy"
    submodel_ref: str


class ReplacedElement(SBaseRefFields):
    """An element of a submodel which this element replaces."""

    sbml_type: Literal["ReplacedElement"] = "ReplacedElement"
    submodel_ref: str
    deletion: str | None = None
    conversion_factor: str | None = None


class CompSBase(ReportModel):
    """The comp extension of an element."""

    replaced_by: ReplacedBy | None = None
    replaced_elements: list[ReplacedElement] = Field(default_factory=list)


SBaseRefFields.model_rebuild()
SBase.model_rebuild()
# a list and the two classes of distrib carry the comp extension of an `SBase`,
# and the latter the parameters nested in them, so they are built once every
# name they use exists
ListOf.model_rebuild()
UncertParameter.model_rebuild()
UncertSpan.model_rebuild()


# -------------------------------------------------------------------------------------
# core objects
# -------------------------------------------------------------------------------------
class SBMLDocument(SBase):
    """The document: level, version and the packages it uses.

    `annotation_xml` takes the place of the `xml` of every other element, which
    is not part of the report for the document and the model because it is the
    whole file.
    """

    sbml_type: Literal["SBMLDocument"] = "SBMLDocument"
    level: int
    version: int
    packages: list[Package] = Field(default_factory=list)
    annotation_xml: str | None = None


class FunctionDefinition(SBase):
    """A function definition with its lambda."""

    sbml_type: Literal["FunctionDefinition"] = "FunctionDefinition"
    math: Math | None = None


class Unit(ReportModel):
    """One factor of a unit definition: a base unit with exponent, scale and multiplier.

    A unit carries no identifier and nothing in SBML refers to it, so it is a
    nested object of its definition and not an element of the report with a
    primary key of its own.
    """

    kind: str | None = None
    exponent: Double | None = None
    scale: int | None = None
    multiplier: Double | None = None


class UnitDefinition(SBase):
    """A unit definition with its units and their rendered formula."""

    sbml_type: Literal["UnitDefinition"] = "UnitDefinition"
    units_latex: str | None = None
    list_of_units: list[Unit] = Field(default_factory=list)


class Compartment(SBase):
    """A compartment."""

    sbml_type: Literal["Compartment"] = "Compartment"
    spatial_dimensions: Double | None = None
    size: Double | None = None
    constant: bool | None = None
    units: str | None = None
    units_latex: str | None = None
    derived_units: str | None = None


class SpeciesFbc(ReportModel):
    """The fbc extension of a species.

    The charge is a double, which is what fbc Version 3 made of the integer of
    the versions before it (fbc §3.4).
    """

    chemical_formula: str | None = None
    charge: Double | None = None


class Species(SBase):
    """A species."""

    sbml_type: Literal["Species"] = "Species"
    compartment: str
    initial_amount: Double | None = None
    initial_concentration: Double | None = None
    substance_units: str | None = None
    has_only_substance_units: bool | None = None
    boundary_condition: bool | None = None
    constant: bool | None = None
    units_latex: str | None = None
    derived_units: str | None = None
    conversion_factor: ConversionFactor | None = None
    fbc: SpeciesFbc | None = None


class Parameter(SBase):
    """A global parameter."""

    sbml_type: Literal["Parameter"] = "Parameter"
    value: Double | None = None
    constant: bool | None = None
    units: str | None = None
    units_latex: str | None = None
    derived_units: str | None = None


class InitialAssignment(SBase):
    """An initial assignment of a symbol."""

    sbml_type: Literal["InitialAssignment"] = "InitialAssignment"
    symbol: str
    math: Math | None = None
    derived_units: str | None = None


class AssignmentRule(SBase):
    """An assignment rule of a variable."""

    sbml_type: Literal["AssignmentRule"] = "AssignmentRule"
    variable: str
    math: Math | None = None
    derived_units: str | None = None


class RateRule(SBase):
    """A rate rule of a variable."""

    sbml_type: Literal["RateRule"] = "RateRule"
    variable: str
    math: Math | None = None
    derived_units: str | None = None


class AlgebraicRule(SBase):
    """An algebraic rule."""

    sbml_type: Literal["AlgebraicRule"] = "AlgebraicRule"
    math: Math | None = None
    derived_units: str | None = None


Rule = Annotated[
    AssignmentRule | RateRule | AlgebraicRule, Field(discriminator="sbml_type")
]


class Constraint(SBase):
    """A constraint with its message."""

    sbml_type: Literal["Constraint"] = "Constraint"
    math: Math | None = None
    message: str | None = None


class SpeciesReference(SBase):
    """A reactant or product of a reaction."""

    sbml_type: Literal["SpeciesReference"] = "SpeciesReference"
    species: str
    stoichiometry: Double | None = None
    constant: bool | None = None


class ModifierSpeciesReference(SBase):
    """A modifier of a reaction."""

    sbml_type: Literal["ModifierSpeciesReference"] = "ModifierSpeciesReference"
    species: str


class LocalParameter(SBase):
    """A local parameter of a kinetic law."""

    sbml_type: Literal["LocalParameter"] = "LocalParameter"
    value: Double | None = None
    units: str | None = None
    units_latex: str | None = None
    derived_units: str | None = None


class KineticLaw(SBase):
    """The kinetic law of a reaction."""

    sbml_type: Literal["KineticLaw"] = "KineticLaw"
    math: Math | None = None
    derived_units: str | None = None
    list_of_local_parameters: list[LocalParameter] = Field(default_factory=list)


class ReactionFbc(ReportModel):
    """The fbc extension of a reaction."""

    lower_flux_bound: str | None = None
    upper_flux_bound: str | None = None
    gene_product_association: "GeneProductAssociation | None" = None


class Reaction(SBase):
    """A reaction with its participants and kinetic law.

    `equation` is the readable equation, its half equations joined by a plain
    unicode arrow: "⇆" (U+21C6) for a reversible reaction, "➞" (U+279E)
    otherwise.
    """

    sbml_type: Literal["Reaction"] = "Reaction"
    reversible: bool | None = None
    fast: bool | None = None
    compartment: str | None = None
    list_of_reactants: list[SpeciesReference] = Field(default_factory=list)
    list_of_products: list[SpeciesReference] = Field(default_factory=list)
    list_of_modifiers: list[ModifierSpeciesReference] = Field(default_factory=list)
    kinetic_law: KineticLaw | None = None
    equation: str
    fbc: ReactionFbc | None = None


class Trigger(SBase):
    """The trigger of an event: the condition which fires it."""

    sbml_type: Literal["Trigger"] = "Trigger"
    math: Math | None = None
    initial_value: bool | None = None
    persistent: bool | None = None


class Priority(SBase):
    """The priority of an event: the order of the events of one moment."""

    sbml_type: Literal["Priority"] = "Priority"
    math: Math | None = None


class Delay(SBase):
    """The delay of an event: the time between the trigger and the execution."""

    sbml_type: Literal["Delay"] = "Delay"
    math: Math | None = None


class EventAssignment(SBase):
    """An assignment executed by an event."""

    sbml_type: Literal["EventAssignment"] = "EventAssignment"
    variable: str
    math: Math | None = None


class Event(SBase):
    """An event with trigger, priority, delay and assignments."""

    sbml_type: Literal["Event"] = "Event"
    use_values_from_trigger_time: bool | None = None
    trigger: Trigger | None = None
    priority: Priority | None = None
    delay: Delay | None = None
    list_of_event_assignments: list[EventAssignment] = Field(default_factory=list)


# -------------------------------------------------------------------------------------
# comp
# -------------------------------------------------------------------------------------
class Submodel(SBase):
    """A comp submodel instantiating a model definition."""

    sbml_type: Literal["Submodel"] = "Submodel"
    model_ref: str
    time_conversion_factor: str | None = None
    extent_conversion_factor: str | None = None
    list_of_deletions: list[Deletion] = Field(default_factory=list)


class Port(SBaseRefFields):
    """A comp port referencing an element of the model."""

    sbml_type: Literal["Port"] = "Port"


class ResolutionStatus(StrEnum):
    """How far an external model definition could be followed.

    The report reads the documents it was given and never fetches one: the
    other entries of a COMBINE archive, or the files next to a single file
    which was read from a trusted directory.
    """

    RESOLVED = "resolved"
    REMOTE_SOURCE = "remoteSource"
    NOT_FOUND = "notFound"
    NOT_SBML = "notSbml"
    MODEL_NOT_FOUND = "modelNotFound"
    CIRCULAR = "circular"


class ExternalModelResolution(ReportModel):
    """The model an external model definition names, as far as it is known.

    `entry` is the manifest location of the entry the source names and `model`
    the pk of the model inside the report of that entry, at the end of a chain
    of external model definitions where the `modelRef` names another one (comp
    §3.3.2). `md5_matches` compares the `md5` of the definition with the entry
    and is unset where one of the two is missing.
    """

    status: ResolutionStatus = ResolutionStatus.NOT_FOUND
    entry: str | None = None
    model: str | None = None
    md5_matches: bool | None = None


class ExternalModelDefinition(SBase):
    """A comp reference to a model in another document."""

    sbml_type: Literal["ExternalModelDefinition"] = "ExternalModelDefinition"
    source: str
    model_ref: str | None = None
    md5: str | None = None
    resolution: ExternalModelResolution = Field(default_factory=ExternalModelResolution)


# -------------------------------------------------------------------------------------
# fbc
# -------------------------------------------------------------------------------------
class GeneProduct(SBase):
    """An fbc gene product."""

    sbml_type: Literal["GeneProduct"] = "GeneProduct"
    label: str | None = None
    associated_species: str | None = None


class AssociationNode(SBase):
    """An element of a gene product association, written without its empty fields.

    The association trees are the bulk of a genome scale model, 33000 nodes of
    Recon3D, and their nodes carry none of the attributes of `SBase` in a real
    file, whose nulls and empty lists were 4.5 MB of its report. Every field
    left out is optional in the schema and reads back as the default it is.
    The class holds the serialisation alone and leaves `sbml_type` to the
    classes below it, the way `SBaseRefFields` does.
    """

    @model_serializer(mode="wrap")
    def _leave_out_empty_fields(
        self, handler: SerializerFunctionWrapHandler
    ) -> dict[str, Any]:
        """The fields of the node which carry a value."""
        return {
            key: value
            for key, value in handler(self).items()
            if value is not None and value != []
        }


class GeneProductRef(AssociationNode):
    """A leaf of a gene product association: the gene product it names."""

    sbml_type: Literal["GeneProductRef"] = "GeneProductRef"
    gene_product: str


class And(AssociationNode):
    """Associations which are all needed at once: the subunits of a complex."""

    sbml_type: Literal["And"] = "And"
    associations: list["Association"] = Field(default_factory=list)


class Or(AssociationNode):
    """Associations of which one suffices: the isozymes of a reaction."""

    sbml_type: Literal["Or"] = "Or"
    associations: list["Association"] = Field(default_factory=list)


# an association is a gene product, a conjunction or a disjunction of
# associations, to any depth (fbc §3.10). The union carries no discriminator:
# it is recursive, and pydantic cannot apply one to a reference which is still
# being built.
Association = GeneProductRef | And | Or


class GeneProductAssociation(AssociationNode):
    """The genes under which a reaction can run, as the tree of fbc §3.9."""

    sbml_type: Literal["GeneProductAssociation"] = "GeneProductAssociation"
    association: Association | None = None


And.model_rebuild()
Or.model_rebuild()
ReactionFbc.model_rebuild()


class FluxObjective(SBase):
    """One term of an objective: a reaction weighted by a coefficient."""

    sbml_type: Literal["FluxObjective"] = "FluxObjective"
    reaction: str
    reaction2: str | None = None
    coefficient: Double | None = None
    variable_type: str | None = None


class FluxBound(SBase):
    """A bound of the flux of a reaction, the constraint of fbc Version 1.

    Version 2 replaced it by the `lowerFluxBound` and `upperFluxBound`
    attributes of a reaction, which name a parameter instead of holding a
    value, so a bound of a Version 1 document is an element of the report and
    of no later one.
    """

    sbml_type: Literal["FluxBound"] = "FluxBound"
    reaction: str | None = None
    operation: str | None = None
    value: Double | None = None


class Objective(SBase):
    """An fbc objective."""

    sbml_type: Literal["Objective"] = "Objective"
    type: str | None = None
    list_of_flux_objectives: list[FluxObjective] = Field(default_factory=list)


class UserDefinedConstraintComponent(SBase):
    """One term of a user defined constraint (fbc §3.15)."""

    sbml_type: Literal["UserDefinedConstraintComponent"] = (
        "UserDefinedConstraintComponent"
    )
    variable: str | None = None
    variable2: str | None = None
    coefficient: str | None = None
    variable_type: str | None = None


class UserDefinedConstraint(SBase):
    """A constraint of fbc Version 3 over a combination of model variables."""

    sbml_type: Literal["UserDefinedConstraint"] = "UserDefinedConstraint"
    lower_bound: str | None = None
    upper_bound: str | None = None
    list_of_user_defined_constraint_components: list[UserDefinedConstraintComponent] = (
        Field(default_factory=list)
    )


# -------------------------------------------------------------------------------------
# qual
# -------------------------------------------------------------------------------------
class QualitativeSpecies(SBase):
    """An entity of a qualitative model, which carries a level instead of an amount.

    The level is a whole number between zero and `max_level`: the node of an
    influence graph in a logical model, the place of a Petri net (qual §3.5).
    """

    sbml_type: Literal["QualitativeSpecies"] = "QualitativeSpecies"
    compartment: str
    constant: bool | None = None
    initial_level: int | None = None
    max_level: int | None = None


class Input(SBase):
    """A qualitative species a transition reads, with the sign of its influence."""

    sbml_type: Literal["Input"] = "Input"
    qualitative_species: str
    threshold_level: int | None = None
    transition_effect: str | None = None
    sign: str | None = None


class Output(SBase):
    """A qualitative species a transition changes, with the effect it has on it."""

    sbml_type: Literal["Output"] = "Output"
    qualitative_species: str
    output_level: int | None = None
    transition_effect: str | None = None


class FunctionTerm(SBase):
    """One row of the transition table: a condition and the level it results in."""

    sbml_type: Literal["FunctionTerm"] = "FunctionTerm"
    result_level: int | None = None
    math: Math | None = None


class DefaultTerm(SBase):
    """The level of a transition in every state no function term covers."""

    sbml_type: Literal["DefaultTerm"] = "DefaultTerm"
    result_level: int | None = None


class Transition(SBase):
    """The dynamics of a qualitative model: what the level of a species becomes.

    A transition reads the species of its inputs, writes the species of its
    outputs and decides between them with its function terms, the first of
    which whose condition holds gives the result level (qual §3.6).
    """

    sbml_type: Literal["Transition"] = "Transition"
    list_of_inputs: list[Input] = Field(default_factory=list)
    list_of_outputs: list[Output] = Field(default_factory=list)
    list_of_function_terms: list[FunctionTerm] = Field(default_factory=list)
    default_term: DefaultTerm | None = None


class ModelFbc(ReportModel):
    """The fbc extension of a model.

    `strict` exists from Version 2 on and `active_objective` is the attribute
    of the `listOfObjectives`, which the report carries as an object of its own
    only where the list states something an `SBase` does (fbc §3.3, §3.3.1).
    """

    strict: bool | None = None
    active_objective: str | None = None


# -------------------------------------------------------------------------------------
# model and report
# -------------------------------------------------------------------------------------
class Model(SBase):
    """A model or comp model definition with the lists of its elements.

    `annotation_xml` takes the place of the `xml` of every other element, which
    is not part of the report for the document and the model because it is the
    whole file.
    """

    sbml_type: Literal["Model"] = "Model"
    kind: Literal["model", "modelDefinition"] = "model"
    annotation_xml: str | None = None
    substance_units: str | None = None
    substance_units_latex: str | None = None
    time_units: str | None = None
    time_units_latex: str | None = None
    volume_units: str | None = None
    volume_units_latex: str | None = None
    area_units: str | None = None
    area_units_latex: str | None = None
    length_units: str | None = None
    length_units_latex: str | None = None
    extent_units: str | None = None
    extent_units_latex: str | None = None
    conversion_factor: ConversionFactor | None = None
    list_of_function_definitions: list[FunctionDefinition] = Field(default_factory=list)
    list_of_unit_definitions: list[UnitDefinition] = Field(default_factory=list)
    list_of_compartments: list[Compartment] = Field(default_factory=list)
    list_of_species: list[Species] = Field(default_factory=list)
    list_of_parameters: list[Parameter] = Field(default_factory=list)
    list_of_initial_assignments: list[InitialAssignment] = Field(default_factory=list)
    list_of_rules: list[Rule] = Field(default_factory=list)
    list_of_constraints: list[Constraint] = Field(default_factory=list)
    list_of_reactions: list[Reaction] = Field(default_factory=list)
    list_of_events: list[Event] = Field(default_factory=list)
    list_of_submodels: list[Submodel] = Field(default_factory=list)
    list_of_ports: list[Port] = Field(default_factory=list)
    list_of_gene_products: list[GeneProduct] = Field(default_factory=list)
    list_of_objectives: list[Objective] = Field(default_factory=list)
    list_of_flux_bounds: list[FluxBound] = Field(default_factory=list)
    list_of_user_defined_constraints: list[UserDefinedConstraint] = Field(
        default_factory=list
    )
    list_of_qualitative_species: list[QualitativeSpecies] = Field(default_factory=list)
    list_of_transitions: list[Transition] = Field(default_factory=list)
    fbc: ModelFbc | None = None


class Node(ReportModel):
    """A node of the link graph: one SBML object.

    Nodes are immutable values, so that they can be used in sets and as keys.
    """

    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, frozen=True
    )

    pk: str
    sbml_type: str
    id: str | None = None
    name: str | None = None
    model: str | None = None


class EdgeKind(StrEnum):
    """The kinds of references between objects."""

    COMPARTMENT = "compartment"
    REACTANT = "reactant"
    PRODUCT = "product"
    MODIFIER = "modifier"
    KINETIC_LAW = "kineticLaw"
    LOCAL_PARAMETER = "localParameter"
    TRIGGER = "trigger"
    PRIORITY = "priority"
    DELAY = "delay"
    EVENT_ASSIGNMENT = "eventAssignment"
    VARIABLE = "variable"
    VARIABLE_2 = "variable2"
    SYMBOL = "symbol"
    UNITS = "units"
    CONVERSION_FACTOR = "conversionFactor"
    TIME_CONVERSION_FACTOR = "timeConversionFactor"
    EXTENT_CONVERSION_FACTOR = "extentConversionFactor"
    FLUX_BOUND = "fluxBound"
    LOWER_FLUX_BOUND = "lowerFluxBound"
    UPPER_FLUX_BOUND = "upperFluxBound"
    GENE_PRODUCT = "geneProduct"
    GENE_PRODUCT_ASSOCIATION = "geneProductAssociation"
    ASSOCIATED_SPECIES = "associatedSpecies"
    FLUX_OBJECTIVE = "fluxObjective"
    REACTION_2 = "reaction2"
    ACTIVE_OBJECTIVE = "activeObjective"
    LOWER_BOUND = "lowerBound"
    UPPER_BOUND = "upperBound"
    CONSTRAINT_COMPONENT = "constraintComponent"
    COEFFICIENT = "coefficient"
    INPUT = "input"
    OUTPUT = "output"
    FUNCTION_TERM = "functionTerm"
    DEFAULT_TERM = "defaultTerm"
    LIST_OF = "listOf"
    UNCERTAINTY = "uncertainty"
    UNCERT_PARAMETER = "uncertParameter"
    VAR = "var"
    VAR_LOWER = "varLower"
    VAR_UPPER = "varUpper"
    MODEL = "model"
    EXTERNAL_MODEL_DEFINITION = "externalModelDefinition"
    MODEL_REF = "modelRef"
    PORT = "port"
    DELETION = "deletion"
    REPLACED_BY = "replacedBy"
    REPLACED_ELEMENT = "replacedElement"
    SBASE_REF = "sBaseRef"
    MATH = "math"


class Edge(ReportModel):
    """A directed reference from one object to another.

    An edge stays inside the report of one entry of an archive, unless it
    follows an external model definition into another one: then `target_entry`
    is the manifest location of the entry whose link graph holds the target.

    Edges are immutable values, so that they can be used in sets and as keys.
    """

    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, frozen=True
    )

    source: str
    target: str
    kind: EdgeKind
    target_entry: str | None = None


class LinkGraph(ReportModel):
    """All objects of a report and the references between them."""

    nodes: dict[str, Node] = Field(default_factory=dict)
    edges: list[Edge] = Field(default_factory=list)


Severity = Literal["error", "warning", "info"]


class ValidationIssue(ReportModel):
    """An error, a warning or a note of the validation of libsbml.

    libsbml reports the line and the column of an issue, not its element: the
    pk is the element which starts closest before that position (the document
    when none does). The texts are those of libsbml.
    """

    rule: int
    severity: Severity
    category: str
    short_message: str
    message: str
    line: int
    column: int
    pk: str


#: where an equation of the ODE system comes from: an ODE is written with the rates
#: of the `reactions`, is a `rate_rule` or the `dilution` alone of a species in
#: concentration in a compartment whose size changes; an assignment is an
#: `assignment_rule` or the `size_rate`, the rate of change of the size of a
#: compartment with an assignment rule; an initial value is an
#: `initial_assignment` or an `initial_value` which converts between amount and
#: concentration; `reaction` is the rate of a reaction, `function` a function
#: definition, `event` an event assignment
OdeOrigin = Literal[
    "reactions",
    "rate_rule",
    "dilution",
    "assignment_rule",
    "algebraic_rule",
    "size_rate",
    "initial_assignment",
    "initial_value",
    "reaction",
    "function",
    "event",
]


class OdeEquation(ReportModel):
    r"""An equation of the ODE system of a model, typeset as LaTeX.

    Every symbol of the math which is an element of the report is a link of
    KaTeX, `\htmlData{pk=<pk>}{<symbol>}`.
    """

    variable: str | None = None
    lhs: str
    lines: list[str]
    origin: OdeOrigin


class OdeEvent(ReportModel):
    """An event of the ODE system: its trigger, delay, priority and assignments."""

    event: str | None = None
    label: str
    trigger: str
    delay: str | None = None
    priority: str | None = None
    initial_value: bool
    persistent: bool
    use_values_from_trigger_time: bool
    assignments: list[OdeEquation] = Field(default_factory=list)


class OdeUnsupported(ReportModel):
    """A construct omitted from Math or unsupported by an executable export."""

    kind: str
    element: str | None = None


class OdeSystem(ReportModel):
    """The differential and algebraic equations of the model of a document.

    The system of the model, flattened if it has submodels, as sbmlsim-core writes it:
    the ODE of every state, the rates of the reactions, the assignment rules in
    the order of their dependencies, the function definitions, the initial values
    which are no number, the events and the constructs it does not hold.
    """

    odes: list[OdeEquation] = Field(default_factory=list)
    reactions: list[OdeEquation] = Field(default_factory=list)
    assignments: list[OdeEquation] = Field(default_factory=list)
    algebraic: list[OdeEquation] = Field(default_factory=list)
    functions: list[OdeEquation] = Field(default_factory=list)
    initial: list[OdeEquation] = Field(default_factory=list)
    events: list[OdeEvent] = Field(default_factory=list)
    unsupported: list[OdeUnsupported] = Field(default_factory=list)
    export_warnings: list[OdeUnsupported] = Field(default_factory=list)
    expansion_plan: str | None = Field(
        default=None,
        description="A bounded expansion plan for the linked equations, null if it exceeds the size limit.",
    )


class Report(ReportModel):
    """The report of one SBML document.

    The validation of the document is not part of its report: it is answered
    apart from it (`ValidationResponse`), when it is finished.
    """

    document: SBMLDocument
    models: list[Model] = Field(default_factory=list)
    external_model_definitions: list[ExternalModelDefinition] = Field(
        default_factory=list
    )
    link_graph: LinkGraph = Field(default_factory=LinkGraph)
    ode_system: OdeSystem | None = None
    ode_error: str | None = None


class ManifestEntry(ReportModel):
    """An entry of the manifest of a COMBINE archive."""

    location: str
    format: str
    master: bool = False


class Manifest(ReportModel):
    """The manifest of a COMBINE archive."""

    entries: list[ManifestEntry] = Field(default_factory=list)


class Debug(ReportModel):
    """Timing information of a report."""

    json_report_time: str


class ReportEntry(ReportModel):
    """The report of one SBML entry of an archive."""

    report: Report
    debug: Debug


class ModelConversion(ReportModel):
    """Original source identity and diagnostics of a model converted to SBML."""

    source_format: Literal["CellML"]
    source_version: str
    converter: str
    warnings: list[str] = Field(default_factory=list)


class ReportResponse(ReportModel):
    """The response of the api: the manifest and one report per SBML entry."""

    uid: str
    manifest: Manifest
    reports: dict[str, ReportEntry]
    conversions: dict[str, ModelConversion] = Field(default_factory=dict)


# -------------------------------------------------------------------------------------
# validation
# -------------------------------------------------------------------------------------
SkipReason = Literal["expandedSize", "timeout", "memory", "crashed", "busy"]


class ValidationModel(ReportModel):
    """Base of the classes of the validation, which the api always writes in full.

    Every field is required in the schema of serialization, so the types of the
    frontend state that a value, `null` included, is always there.
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class EntryValidation(ValidationModel):
    """The validation of libsbml of one SBML entry of a report.

    `skipped` says why the consistency of the document was not checked, in
    which case `issues` holds the issues of reading it alone, or none:
    `expandedSize`, the document expands by its comp submodels to more
    elements than are checked in a bounded time, with the read issues;
    `timeout`, the check did not end in time; `memory`, the check needed more
    memory than it may use; `crashed`, the process of the check ended
    abnormally for another reason; `busy`, the server had no room for the
    check.
    """

    issues: list[ValidationIssue] = Field(default_factory=list)
    skipped: SkipReason | None = None


class ValidationResponse(ValidationModel):
    """The response of a validation endpoint: one validation per SBML entry.

    The entries are keyed and ordered like the reports of the report response
    of the same source. `skipped` says why the validation stopped early, which
    is also the reason of every entry it did not reach; an entry it did not
    even read is missing from `entries` (all of them for `busy`).
    """

    entries: dict[str, EntryValidation] = Field(default_factory=dict)
    skipped: SkipReason | None = None
