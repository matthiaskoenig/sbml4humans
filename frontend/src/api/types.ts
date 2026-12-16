/** The report types generated from the JSON schema plus the unions the components work with. */
import type {
  AlgebraicRule,
  And,
  AssignmentRule,
  Compartment,
  Constraint,
  DefaultTerm,
  Delay,
  Deletion,
  Event,
  EventAssignment,
  ExternalModelDefinition,
  FluxBound,
  FluxObjective,
  FunctionDefinition,
  FunctionTerm,
  GeneProduct,
  GeneProductAssociation,
  GeneProductRef,
  InitialAssignment,
  Input,
  KineticLaw,
  ListOf,
  LocalParameter,
  Model,
  ModifierSpeciesReference,
  Objective,
  Or,
  Output,
  Parameter,
  Port,
  Priority,
  QualitativeSpecies,
  RateRule,
  Reaction,
  ReplacedBy,
  ReplacedElement,
  SBaseRef,
  SBMLDocument,
  Species,
  SpeciesReference,
  Submodel,
  Transition,
  Trigger,
  Uncertainty,
  UncertParameter,
  UncertSpan,
  UnitDefinition,
  UserDefinedConstraint,
  UserDefinedConstraintComponent,
} from "@/types/report";

export type * from "@/types/report";
export type * from "@/types/validation";

/** The objects of the document group of the type bar. */
export type DocumentElement = SBMLDocument | Model | ExternalModelDefinition;

/** The objects with a table of their own. */
export type SbmlElement =
  | FunctionDefinition
  | UnitDefinition
  | Compartment
  | Species
  | Parameter
  | InitialAssignment
  | AssignmentRule
  | RateRule
  | AlgebraicRule
  | Constraint
  | Reaction
  | Event
  | Submodel
  | Port
  | GeneProduct
  | Objective
  | FluxBound
  | UserDefinedConstraint
  | QualitativeSpecies
  | Transition;

/** The objects nested in another object, reachable through the inspector only. */
export type NestedElement =
  | SpeciesReference
  | ModifierSpeciesReference
  | KineticLaw
  | LocalParameter
  | Trigger
  | Priority
  | Delay
  | EventAssignment
  | Deletion
  | ReplacedElement
  | ReplacedBy
  | SBaseRef
  | FluxObjective
  | UserDefinedConstraintComponent
  | GeneProductAssociation
  | And
  | Or
  | GeneProductRef
  | Input
  | Output
  | FunctionTerm
  | DefaultTerm
  | Uncertainty
  | UncertParameter
  | UncertSpan
  | ListOf;

export type SBase = DocumentElement | SbmlElement | NestedElement;
export type Rule = AssignmentRule | RateRule | AlgebraicRule;
/** One measure of an uncertainty: a single statistic or the interval a span stands for
 * (distrib §3.11, §3.12). */
export type UncertMeasure = UncertSpan | UncertParameter;
/** One node of the gene product association of a reaction (fbc §3.10). */
export type Association = GeneProductRef | And | Or;

export type SbmlType = NonNullable<SBase["sbmlType"]>;
export type ElementType = NonNullable<SbmlElement["sbmlType"]>;
export type DocumentElementType = NonNullable<DocumentElement["sbmlType"]>;
export type NestedElementType = NonNullable<NestedElement["sbmlType"]>;

/** The keys of the SBML lists of a model. */
export type ModelListKey = {
  [K in keyof Model]-?: K extends `listOf${string}` ? K : never;
}[keyof Model];

/** `GET /api/examples` entry. */
export interface ExampleMetaData {
  id: string;
  name: string | null;
  description: string | null;
  packages: string[];
}

export interface ExampleReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface ExampleRelease {
  releaseTag: string;
  releaseUrl: string;
  publishedAt: string | null;
  assets: ExampleReleaseAsset[];
  stale?: boolean;
}

export interface ExampleRepository {
  id: string;
  repository: string;
  category: "pbpk" | "tissue";
  title: string;
  summary: string | null;
  website: string | null;
  /** null means unindexed; an empty array means verified Core-only SBML. */
  packages: string[] | null;
  release: ExampleRelease | null;
}

export type BioModelsCuration = "all" | "curated" | "non-curated";

export interface BioModelsHit {
  id: string;
  name: string;
  format: string | null;
  url: string;
}

export interface BioModelsResults {
  catalog?: boolean;
  total: number;
  offset: number;
  pageSize: number;
  models: BioModelsHit[];
}

export interface BioModelsFile {
  name: string;
  format: "SBML" | "OMEX";
  url: string;
  size: number | null;
}

export interface BioModelsDetail extends BioModelsHit {
  description: string | null;
  curation: Exclude<BioModelsCuration, "all"> | null;
  formatVersion: string | null;
  publication: {
    title: string | null;
    journal: string | null;
    year: number | null;
    url: string | null;
  } | null;
  annotations: { resource: string; accession: string; name: string | null }[];
  files: BioModelsFile[];
}
