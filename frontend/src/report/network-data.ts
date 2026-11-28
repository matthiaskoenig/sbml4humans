import type { CVTerm, Reaction, SBase } from "@/api/types";
import { toNumber } from "@/report/number";
import type { NetworkEdge, NetworkNode, NetworkProjection } from "@/report/network";
import type { ReportIndex } from "@/report/index";

export type GraphValue = string | number | boolean | null | string[];
export interface GraphRow {
  /** Visual identity. Several projected rows can refer to the same authored object. */
  id: string;
  pk: string | null;
  entry: string | null;
  model: string | null;
  label: string;
  values: Record<string, GraphValue>;
}
export interface GraphColumn {
  id: string;
  label: string;
  numeric: boolean;
}
export interface GraphData {
  nodes: GraphRow[];
  edges: GraphRow[];
  nodeColumns: GraphColumn[];
  edgeColumns: GraphColumn[];
}

function column(id: string, label: string, numeric = false): GraphColumn {
  return { id, label, numeric };
}

const identityColumns = [
  column("visualId", "Visual ID"),
  column("pk", "Source primary key"),
  column("type", "SBML type"),
  column("model", "Model"),
  column("modelPk", "Model primary key"),
  column("entry", "Archive entry"),
  column("compartment", "Compartment"),
];
const nodeColumns = [
  column("label", "Node"),
  column("id", "SBML ID"),
  column("name", "Name"),
  ...identityColumns,
];
const edgeColumns = [
  column("source", "Source"),
  column("target", "Target"),
  column("role", "Role"),
  column("stoichiometry", "Stoichiometry", true),
  ...identityColumns,
  column("sourceVisualId", "Source visual ID"),
  column("targetVisualId", "Target visual ID"),
  column("sourcePk", "Source node primary key"),
  column("targetPk", "Target node primary key"),
  column("sourceEntry", "Source node archive entry"),
  column("targetEntry", "Target node archive entry"),
  column("sourceType", "Source node type"),
  column("targetType", "Target node type"),
  column("inspectPk", "Related object primary key"),
  column("members", "Grouped relationships", true),
];
const numericAttributes = [
  "value",
  "initialAmount",
  "initialConcentration",
  "size",
  "spatialDimensions",
  "charge",
  "initialLevel",
  "maxLevel",
  "thresholdLevel",
  "outputLevel",
  "resultLevel",
  "coefficient",
  "exponent",
  "multiplier",
  "scale",
] as const;
const scalarAttributes = ["metaId", "sbo", "constant", "boundaryCondition", "reversible", "units"];
const annotationPattern =
  /^(?:https?:\/\/(?:www\.)?identifiers\.org\/|urn:miriam:)([a-z\d._-]+)[/:](.+)$/i;

function annotationValues(terms: readonly CVTerm[], items: Map<string, Set<string>>): void {
  for (const term of terms) {
    for (const uri of term.resources ?? []) {
      addAnnotation(items, "Annotations", uri);
      const match = annotationPattern.exec(uri);
      if (!match) continue;
      const collection = match[1]!.toLowerCase(),
        raw = match[2]!;
      let identifier = raw;
      try {
        identifier = decodeURIComponent(raw);
      } catch {
        // Preserve a malformed identifier exactly as authored.
      }
      addAnnotation(items, collection, identifier);
    }
    if (term.nested) annotationValues(term.nested, items);
  }
}

function addAnnotation(items: Map<string, Set<string>>, key: string, value: string): void {
  const present = items.get(key);
  if (present) present.add(value);
  else items.set(key, new Set([value]));
}

function addValue(
  values: Record<string, GraphValue>,
  columns: Map<string, GraphColumn>,
  definition: GraphColumn,
  value: GraphValue | undefined,
): void {
  if (value === null || value === undefined) return;
  values[definition.id] = value;
  if (!columns.has(definition.id)) columns.set(definition.id, definition);
}

function numeric(value: unknown): number | string | null {
  return toNumber(value) !== null ? (value as number | string) : null;
}

/** Inline authored values only. No evaluation, annotation queries or XML parsing. */
const elementValues = new WeakMap<SBase, { column: GraphColumn; value: GraphValue }[]>();
function authorValues(
  element: SBase,
  values: Record<string, GraphValue>,
  columns: Map<string, GraphColumn>,
) {
  let fields = elementValues.get(element);
  if (!fields) {
    fields = [];
    const item = element as unknown as Record<string, unknown>;
    for (const field of scalarAttributes) {
      const value = item[field];
      if (typeof value === "string" || typeof value === "boolean")
        fields.push({ column: column(field, field), value });
    }
    for (const field of numericAttributes) {
      const source =
        field === "charge" && element.sbmlType === "Species" ? element.fbc?.charge : item[field];
      const value = numeric(source);
      if (value !== null) fields.push({ column: column(field, field, true), value });
    }
    const annotations = new Map<string, Set<string>>();
    annotationValues(element.cvterms ?? [], annotations);
    for (const [collection, identifiers] of annotations) {
      const definition =
        collection === "Annotations"
          ? column("annotations", collection)
          : column(`annotation:${collection}`, `${collection} IDs`);
      fields.push({ column: definition, value: [...identifiers] });
    }
    elementValues.set(element, fields);
  }
  for (const field of fields) addValue(values, columns, field.column, field.value);
}

/** FBC bounds and kinetic parameters are model inputs, not a computed flux or rate. */
const reactionFields = new WeakMap<
  ReportIndex,
  WeakMap<Reaction, { column: GraphColumn; value: GraphValue }[]>
>();
function reactionValues(index: ReportIndex, reaction: Reaction) {
  let indexed = reactionFields.get(index);
  if (!indexed) {
    indexed = new WeakMap();
    reactionFields.set(index, indexed);
  }
  const cached = indexed.get(reaction);
  if (cached) return cached;
  const fields: { column: GraphColumn; value: GraphValue }[] = [];
  for (const bound of ["lowerFluxBound", "upperFluxBound"] as const) {
    const id = reaction.fbc?.[bound];
    const pk = id ? index.resolve(reaction.pk, bound, id) : null;
    const parameter = pk ? index.get(pk) : undefined;
    const value = parameter?.sbmlType === "Parameter" ? numeric(parameter.value) : null;
    if (value !== null) fields.push({ column: column(`reaction:${bound}`, bound, true), value });
  }
  const law = reaction.kineticLaw;
  if (law) {
    for (const parameter of law.listOfLocalParameters ?? []) {
      const value = numeric(parameter.value);
      if (parameter.id && value !== null)
        fields.push({
          column: column(
            `reaction:localParameter:${parameter.id}`,
            `Local parameter ${parameter.id}`,
            true,
          ),
          value,
        });
    }
    const parameters = new Set(
      index
        .references(law.pk)
        .filter((edge) => edge.kind === "math")
        .map(({ target }) => target),
    );
    for (const pk of parameters) {
      const parameter = index.get(pk);
      if (parameter?.sbmlType !== "Parameter" || !parameter.id) continue;
      const value = numeric(parameter.value);
      if (value !== null)
        fields.push({
          column: column(`reaction:parameter:${parameter.id}`, `Parameter ${parameter.id}`, true),
          value,
        });
    }
  }
  indexed.set(reaction, fields);
  return fields;
}

const REFERENCE_TYPES = new Set([
  "SpeciesReference",
  "ModifierSpeciesReference",
  "Input",
  "Output",
]);
const REFERENCE_ROLES = new Set([
  "reactant",
  "product",
  "modifier",
  "activator",
  "inhibitor",
  "input",
  "output",
]);

function edgeObject(edge: NetworkEdge, source?: NetworkNode, target?: NetworkNode) {
  if (edge.members?.length) return null;
  const id = edge.entityId ?? edge.id;
  const endpoints = [source, target].filter((node) => node !== undefined);
  const endpoint = endpoints.find((node) => node.id === id);
  const context = endpoint ?? source ?? target;
  if (!context) return null;
  const pk = endpoint?.pk ?? id;
  const element = context.index.get(pk);
  if (REFERENCE_ROLES.has(edge.kind)) {
    if (element && REFERENCE_TYPES.has(element.sbmlType ?? "")) {
      return { index: context.index, element, authored: true };
    }
    const reference = endpoints.find((node) => node.element && REFERENCE_TYPES.has(node.sbmlType));
    if (reference?.element) {
      return { index: reference.index, element: reference.element, authored: true };
    }
  }
  return element ? { index: context.index, element, authored: false } : null;
}

const dataByProjection = new WeakMap<NetworkProjection, GraphData>();
export function graphData(projection: NetworkProjection): GraphData {
  const cached = dataByProjection.get(projection);
  if (cached) return cached;
  const byId = new Map(projection.nodes.map((node) => [node.id, node]));
  const nodesColumns = new Map(nodeColumns.map((definition) => [definition.id, definition]));
  const edgesColumns = new Map(edgeColumns.map((definition) => [definition.id, definition]));
  const nodes = projection.nodes.map((node): GraphRow => {
    const pk = node.inspectable ? node.pk : null;
    const label = node.label || node.pk;
    const values: Record<string, GraphValue> = {
      visualId: node.id,
      pk,
      label,
      id: node.element?.id ?? node.index.nodes.get(node.pk)?.id ?? null,
      name: node.name,
      type: node.sbmlType,
      model: node.model,
      modelPk: node.modelPk,
      compartment: node.compartment,
      entry: node.entry,
    };
    if (node.element) authorValues(node.element, values, nodesColumns);
    if (node.element?.sbmlType === "Reaction") {
      for (const field of reactionValues(node.index, node.element))
        addValue(values, nodesColumns, field.column, field.value);
    }
    return { id: node.id, pk, model: node.model, entry: node.entry, label, values };
  });
  const edges = projection.edges.map((edge): GraphRow => {
    const source = byId.get(edge.source),
      target = byId.get(edge.target);
    const object = edgeObject(edge, source, target);
    const authored = object?.authored ? object.element : undefined;
    const pk = authored?.pk ?? null;
    const entry = object?.index.location ?? source?.entry ?? target?.entry ?? null;
    const model =
      object?.index.modelIdOf(object.element.pk) ?? source?.model ?? target?.model ?? null;
    const sourceLabel = source?.label || edge.source,
      targetLabel = target?.label || edge.target;
    const values: Record<string, GraphValue> = {
      visualId: edge.id,
      pk,
      type: authored?.sbmlType ?? null,
      entry,
      model,
      modelPk: (authored && object?.index.nodes.get(authored.pk)?.model) ?? source?.modelPk ?? null,
      compartment:
        source?.compartment && source.compartment === target?.compartment
          ? source.compartment
          : null,
      role: edge.kind,
      stoichiometry: numeric(
        edge.stoichiometry ??
          (authored?.sbmlType === "SpeciesReference" ? authored.stoichiometry : undefined),
      ),
      source: sourceLabel,
      target: targetLabel,
      sourceVisualId: edge.source,
      targetVisualId: edge.target,
      sourcePk: source?.inspectable ? source.pk : null,
      targetPk: target?.inspectable ? target.pk : null,
      sourceEntry: source?.entry ?? null,
      targetEntry: target?.entry ?? null,
      sourceType: source?.sbmlType ?? null,
      targetType: target?.sbmlType ?? null,
      inspectPk: object?.element.pk ?? null,
      members: edge.members?.length ?? null,
    };
    if (authored) authorValues(authored, values, edgesColumns);
    const ownerPk = object?.index.holderOf(object.element.pk);
    const owner = ownerPk ? object?.index.get(ownerPk) : object?.element;
    if (!edge.members?.length && !edge.external) {
      const reaction =
        owner?.sbmlType === "Reaction"
          ? owner
          : source?.element?.sbmlType === "Reaction"
            ? source.element
            : target?.element;
      const index =
        object && reaction === owner
          ? object.index
          : reaction === source?.element
            ? source?.index
            : target?.index;
      if (index && reaction?.sbmlType === "Reaction") {
        for (const field of reactionValues(index, reaction))
          addValue(values, edgesColumns, field.column, field.value);
      }
    }
    return { id: edge.id, pk, entry, model, label: `${sourceLabel} → ${targetLabel}`, values };
  });
  const data = {
    nodes,
    edges,
    nodeColumns: [...nodesColumns.values()],
    edgeColumns: [...edgesColumns.values()],
  };
  dataByProjection.set(projection, data);
  return data;
}
