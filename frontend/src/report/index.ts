import type {
  Association,
  Edge,
  EdgeKind,
  SbmlElement,
  ElementType,
  ExternalModelDefinition,
  ListOf,
  Model,
  Node,
  OdeEquation,
  OdeSystem,
  Report,
  SBMLDocument,
  SBase,
  UncertMeasure,
  Uncertainty,
} from "@/api/types";
import { ELEMENT_TYPES } from "@/data/sbmlTypes";

/** The edge kinds of a participation: a reaction links to every reactant, product and modifier
 * it lists, and each of those links to its species with the same kind. */
export const PARTICIPATION_KINDS = ["reactant", "product", "modifier"] as const;
export type ParticipationKind = (typeof PARTICIPATION_KINDS)[number];

/** How deep a gene product association is followed: the tree of a reaction of Recon3D is a
 * few operators deep, and the limit only keeps a graph which is not a tree from recursing
 * without end. */
const MAX_ASSOCIATION_DEPTH = 64;

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** An element of the report of an archive: its pk and the manifest location of its entry, null
 * for the entry which is shown. A pk alone names an element of one entry only, two entries may
 * hold the same one. */
export interface ElementRef {
  pk: string;
  entry: string | null;
}

/** An edge which leaves its entry, with the entries of both of its ends: a reference of a comp
 * model which follows an external model definition into the document it names. */
export interface CrossEdge {
  source: string;
  sourceEntry: string;
  target: string;
  targetEntry: string;
  kind: EdgeKind;
}

/** Lookups over one report: every element by pk, the elements of a model by type, the edges in both directions. */
/** The sections of the differential equations of a model, `OdeSystem` without `unsupported`. */
export type OdeSection =
  "odes" | "reactions" | "algebraic" | "assignments" | "functions" | "initial" | "events";

/** An equation of the differential equations with the section it stands in. */
export interface EquationOf {
  section: OdeSection;
  /** The original row, or the parent event's row for an event assignment. */
  position: number;
  equation: OdeEquation;
}

export interface ScopedModelMath {
  modelPk: string;
  odeSystem: OdeSystem | null;
  odeError: string | null;
}

export class ReportIndex {
  readonly report: Report;
  /** The manifest location of the entry of the report, null for a report on its own. */
  readonly location: string | null;
  readonly elements = new Map<string, SBase>();
  readonly nodes = new Map<string, Node>();
  private readonly outgoing = new Map<string, Edge[]>();
  private readonly incoming = new Map<string, Edge[]>();
  private readonly outgoingAcross = new Map<string, CrossEdge[]>();
  private readonly incomingAcross = new Map<string, CrossEdge[]>();
  private entries: ReadonlyMap<string, ReportIndex> = new Map();
  private readonly byModel = new Map<string, Map<ElementType, SbmlElement[]>>();
  /** The element with a row of a table which holds an element without one, by the pk of the
   * nested element: the kinetic law, the species references and the lists of a reaction, the
   * trigger of an event, and everything else `addElement` adds below an element of a table. */
  private readonly holders = new Map<string, string>();
  /** The equations by the pk of their left hand side, built on the first `equationsOf`. */
  private equationIndex: Map<string, EquationOf[]> | null = null;
  private mathScope?: {
    model: Model;
    read: () => { result: ScopedModelMath | null; loading: boolean; error: string | null };
  };
  private equationSource?: OdeSystem | null;

  /** Share the immutable graph and object lookups while isolating equation positions by model. */
  withModelMath(
    model: Model,
    read: () => { result: ScopedModelMath | null; loading: boolean; error: string | null },
  ): ReportIndex {
    const scoped = Object.create(this) as ReportIndex;
    scoped.mathScope = { model, read };
    scoped.equationIndex = null;
    scoped.equationSource = undefined;
    return scoped;
  }
  get equationModel(): Model | null {
    return this.mathScope?.model ?? this.mainModel;
  }
  get odeLoading(): boolean {
    return this.mathScope?.read().loading ?? false;
  }
  get odeRequestError(): boolean {
    return !!this.mathScope?.read().error;
  }
  /** The element of a table whose nested elements `add` is adding, null outside one. */
  private holder: string | null = null;

  constructor(report: Report, location: string | null = null) {
    this.report = report;
    this.location = location;
    // the document, an external model definition and a model have no row of a table: their entry
    // of the type bar is their row, which holds what they hold without a row
    this.addHolder(report.document);
    for (const definition of report.externalModelDefinitions ?? []) this.addHolder(definition);
    for (const model of report.models ?? []) this.addModel(model);
    for (const node of Object.values(report.linkGraph?.nodes ?? {})) this.nodes.set(node.pk, node);
    for (const edge of report.linkGraph?.edges ?? []) {
      // an edge into another entry names a pk of that entry, which may be a pk of this one as
      // well: it is kept apart, so that every lookup by pk stays inside the entry
      if (edge.targetEntry && edge.targetEntry !== location) {
        if (location === null) continue;
        const { source, target, kind, targetEntry } = edge;
        push(this.outgoingAcross, source, {
          source,
          sourceEntry: location,
          target,
          targetEntry,
          kind,
        });
        continue;
      }
      push(this.outgoing, edge.source, edge);
      push(this.incoming, edge.target, edge);
    }
  }

  /** The indexes of the entries of one archive by location, connected: every edge which leaves
   * its entry is known to the entry it ends in, so that an element lists who names it from
   * another document. */
  static forEntries(reports: Record<string, { report: Report }>): Map<string, ReportIndex> {
    const indexes = new Map(
      Object.entries(reports).map(([location, entry]) => [
        location,
        new ReportIndex(entry.report, location),
      ]),
    );
    for (const index of indexes.values()) {
      index.entries = indexes;
      for (const edges of index.outgoingAcross.values()) {
        for (const edge of edges) {
          const target = indexes.get(edge.targetEntry);
          if (target) push(target.incomingAcross, edge.target, edge);
        }
      }
    }
    return indexes;
  }

  /** Shared identity survives selected-model wrappers of the same immutable source. */
  networkIdentity(): object {
    return this.entries.size ? this.entries : this.report;
  }

  /** Reports of this archive, for compact network preparation in a worker. */
  networkEntries(): [string | null, Report][] {
    return this.entries.size
      ? [...this.entries].map(([location, index]) => [location, index.report])
      : [[this.location, this.report]];
  }

  /** The index of another entry of the archive, this one for null and for its own location. */
  entry(location: string | null | undefined): ReportIndex | null {
    if (!location || location === this.location) return this;
    return this.entries.get(location) ?? null;
  }

  /** The element with a row which holds an element without a row of its own, whose row the
   * element is part of: the reaction of its kinetic law, the event of its trigger, the model of
   * its lists, the document of its lists. Null for an element which is a row itself, the
   * document, a model and an external model definition among them, whose row is their entry of
   * the type bar, and for an unknown pk. */
  holderOf(pk: string): string | null {
    return this.holders.get(pk) ?? null;
  }

  get document(): SBMLDocument {
    return this.report.document;
  }

  get models(): Model[] {
    return this.report.models ?? [];
  }

  get externalModelDefinitions(): ExternalModelDefinition[] {
    return this.report.externalModelDefinitions ?? [];
  }

  /** The ordinary differential equations of the model of the document, null without a model
   * or when they could not be built, see `odeError`. */
  get odeSystem(): OdeSystem | null {
    return this.mathScope
      ? (this.mathScope.read().result?.odeSystem ?? null)
      : (this.report.odeSystem ?? null);
  }

  /** Why the differential equations of the model could not be built, null when they were. */
  get odeError(): string | null {
    return this.mathScope
      ? (this.mathScope.read().error ?? this.mathScope.read().result?.odeError ?? null)
      : (this.report.odeError ?? null);
  }

  /** The equations whose left hand side is the element of a pk, in the order of the sections of
   * the system: the ODE of a state, the rate of a reaction, an assignment, a function definition,
   * an initial value and the assignments of events. */
  equationsOf(pk: string): EquationOf[] {
    if (this.equationSource !== this.odeSystem) {
      this.equationIndex = null;
      this.equationSource = this.odeSystem;
    }
    if (this.equationIndex === null) {
      const index = new Map<string, EquationOf[]>();
      const system = this.odeSystem;
      const add = (section: OdeSection, equation: OdeEquation, position: number): void => {
        if (equation.variable) push(index, equation.variable, { section, equation, position });
      };
      if (system) {
        for (const section of [
          "odes",
          "reactions",
          "assignments",
          "algebraic",
          "functions",
          "initial",
        ] as const) {
          for (const [position, equation] of (system[section] ?? []).entries())
            add(section, equation, position);
        }
        for (const [position, event] of (system.events ?? []).entries()) {
          for (const equation of event.assignments ?? []) add("events", equation, position);
        }
      }
      this.equationIndex = index;
    }
    return this.equationIndex.get(pk) ?? [];
  }

  /** The model of kind "model", else the first model definition. */
  get mainModel(): Model | null {
    return this.models.find((model) => model.kind === "model") ?? this.models[0] ?? null;
  }

  model(id: string): Model | null {
    return this.models.find((model) => model.id === id || model.pk === id) ?? null;
  }

  get(pk: string): SBase | undefined {
    return this.elements.get(pk);
  }

  has(pk: string): boolean {
    return this.elements.has(pk);
  }

  /** The elements of the model grouped by type, every element type present, in list order. */
  byType(modelId: string): ReadonlyMap<ElementType, SbmlElement[]> {
    return this.byModel.get(modelId) ?? new Map();
  }

  /** The id of the containing model. The node only carries the model's pk, so this resolves
   * that pk one more hop to the model's id. */
  modelOf(pk: string): string | null {
    const modelPk = this.nodes.get(pk)?.model;
    if (!modelPk) return null;
    return this.nodes.get(modelPk)?.id ?? this.elements.get(modelPk)?.id ?? null;
  }

  /** The id of the model which holds the element, the id of a model for the model itself. */
  modelIdOf(pk: string): string | null {
    const element = this.elements.get(pk);
    if (element?.sbmlType === "Model") return element.id ?? null;
    return this.modelOf(pk);
  }

  /** The list of an element with the name the list has in the file, `listOfSpecies` of a model
   * or `listOfReactants` of a reaction, where it states something of its own: a plain list is
   * no element of the report. The three tables of the rules share the one `listOfRules`. */
  list(pk: string, element: string): ListOf | null {
    return this.elements.get(pk)?.lists?.find((list) => list.element === element) ?? null;
  }

  /** The edges from the element to the elements of its entry it references. */
  references(pk: string): Edge[] {
    return this.outgoing.get(pk) ?? [];
  }

  /** The edges from the elements of its entry referencing the element. */
  referencedBy(pk: string): Edge[] {
    return this.incoming.get(pk) ?? [];
  }

  /** The edges from the element to the elements of other entries it references. */
  referencesAcross(pk: string): CrossEdge[] {
    return this.outgoingAcross.get(pk) ?? [];
  }

  /** The edges from the elements of other entries referencing the element. */
  referencedAcross(pk: string): CrossEdge[] {
    return this.incomingAcross.get(pk) ?? [];
  }

  /** The reaction which lists a species or modifier reference and the role the reference plays
   * in it, read from the edge of the reaction to the reference. A species reference belongs to
   * exactly one list of one reaction, so there is at most one such edge. */
  participation(pk: string): { reaction: string; role: ParticipationKind } | null {
    for (const edge of this.referencedBy(pk)) {
      // the species a reference names carries the same kinds, from the reference; only the edge
      // of a reaction names a participation
      if (this.nodes.get(edge.source)?.sbmlType !== "Reaction") continue;
      if (PARTICIPATION_KINDS.includes(edge.kind as ParticipationKind)) {
        return { reaction: edge.source, role: edge.kind as ParticipationKind };
      }
    }
    return null;
  }

  /** The reaction whose gene product association holds the node, read upwards over the edges
   * of the association tree, which lead from the reaction to its association and from every
   * node to the nodes below it (fbc §3.9 to §3.13). Null for anything which is no node of a
   * tree. */
  associationReaction(pk: string): string | null {
    let current = pk;
    for (let depth = 0; depth < MAX_ASSOCIATION_DEPTH; depth++) {
      const parent = this.referencedBy(current).find(
        (edge) => edge.kind === "geneProductAssociation",
      )?.source;
      if (!parent) return null;
      if (this.nodes.get(parent)?.sbmlType === "Reaction") return parent;
      current = parent;
    }
    return null;
  }

  /** The gene products the association of a reaction names, once each, in the order in which
   * the tree names them. */
  geneProducts(reactionPk: string): string[] {
    const products = new Set<string>();
    const walk = (pk: string, depth: number): void => {
      if (depth > MAX_ASSOCIATION_DEPTH) return;
      for (const edge of this.references(pk)) {
        if (edge.kind === "geneProductAssociation") walk(edge.target, depth + 1);
        else if (edge.kind === "geneProduct") products.add(edge.target);
      }
    };
    walk(reactionPk, 0);
    return [...products];
  }

  /** The pk of the element with the id, or failing that the metaId, referenced by the source
   * through an edge of the kind, if any. */
  resolve(sourcePk: string, kind: EdgeKind, id: string | null | undefined): string | null {
    if (!id) return null;
    for (const edge of this.references(sourcePk)) {
      if (edge.kind !== kind) continue;
      const target = this.nodes.get(edge.target);
      const element = this.elements.get(edge.target);
      if (target?.id === id || element?.id === id || element?.metaId === id) return edge.target;
    }
    return null;
  }

  /** An element and everything nested in it which carries a pk of its own: its uncertainties,
   * the replacements of the comp package it carries, the chain of references below one and its
   * lists which state something of their own. Every element of the report passes through here,
   * so the lists of the document, of a model and of a nested element are found alike. */
  private add(element: SBase): void {
    this.elements.set(element.pk, element);
    if (this.holder !== null && element.pk !== this.holder)
      this.holders.set(element.pk, this.holder);
    for (const list of element.lists ?? []) this.add(list);
    for (const uncertainty of element.uncertainties ?? []) this.addUncertainty(uncertainty);
    if (element.comp?.replacedBy) this.add(element.comp.replacedBy);
    for (const replaced of element.comp?.replacedElements ?? []) this.add(replaced);
    if ("sbaseRef" in element && element.sbaseRef) this.add(element.sbaseRef);
  }

  private addModel(model: Model): void {
    this.addHolder(model);
    const byType = new Map<ElementType, SbmlElement[]>();
    for (const info of ELEMENT_TYPES) {
      const list = (model[info.listKey] ?? []) as SbmlElement[];
      byType.set(
        info.type,
        list.filter((element) => element.sbmlType === info.type),
      );
    }
    for (const elements of byType.values()) {
      for (const element of elements) this.addElement(element);
    }
    if (model.id) this.byModel.set(model.id, byType);
  }

  /** An uncertainty or one of its measures and every measure below it: a distribution is
   * defined by uncert parameters of its own, to any depth (distrib §3.11.7). */
  private addUncertainty(owner: Uncertainty | UncertMeasure): void {
    this.add(owner);
    for (const measure of owner.uncertParameters ?? []) this.addUncertainty(measure);
  }

  /** A node of a gene product association and every node below it (fbc §3.10). */
  private addAssociation(node: Association | null | undefined): void {
    if (!node) return;
    this.add(node);
    if (node.sbmlType === "And" || node.sbmlType === "Or") {
      for (const child of node.associations ?? []) this.addAssociation(child);
    }
  }

  /** An element of a table and the elements nested in it, which it holds. */
  private addElement(element: SbmlElement): void {
    this.holder = element.pk;
    this.addNested(element);
    this.holder = null;
  }

  /** An element whose row is its entry of the type bar, the document, an external model
   * definition or a model, and what it holds without a row: its lists and its uncertainties. */
  private addHolder(element: SBase): void {
    this.holder = element.pk;
    this.add(element);
    this.holder = null;
  }

  private addNested(element: SbmlElement): void {
    this.add(element);
    switch (element.sbmlType) {
      case "Reaction":
        for (const reference of element.listOfReactants ?? []) this.add(reference);
        for (const reference of element.listOfProducts ?? []) this.add(reference);
        for (const reference of element.listOfModifiers ?? []) this.add(reference);
        if (element.kineticLaw) {
          this.add(element.kineticLaw);
          for (const parameter of element.kineticLaw.listOfLocalParameters ?? [])
            this.add(parameter);
        }
        if (element.fbc?.geneProductAssociation) {
          this.add(element.fbc.geneProductAssociation);
          this.addAssociation(element.fbc.geneProductAssociation.association);
        }
        break;
      case "UserDefinedConstraint":
        for (const component of element.listOfUserDefinedConstraintComponents ?? [])
          this.add(component);
        break;
      case "Objective":
        for (const fluxObjective of element.listOfFluxObjectives ?? []) this.add(fluxObjective);
        break;
      case "Submodel":
        for (const deletion of element.listOfDeletions ?? []) this.add(deletion);
        break;
      case "Event":
        if (element.trigger) this.add(element.trigger);
        if (element.priority) this.add(element.priority);
        if (element.delay) this.add(element.delay);
        for (const assignment of element.listOfEventAssignments ?? []) this.add(assignment);
        break;
      case "Transition":
        for (const input of element.listOfInputs ?? []) this.add(input);
        for (const output of element.listOfOutputs ?? []) this.add(output);
        for (const term of element.listOfFunctionTerms ?? []) this.add(term);
        if (element.defaultTerm) this.add(element.defaultTerm);
        break;
      default:
        break;
    }
  }
}
