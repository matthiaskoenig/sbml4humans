import type { Model, SBase } from "@/api/types";
import type { ReportIndex } from "@/report/index";
import type { NetworkEdge, NetworkNode, NetworkProjection } from "@/report/network";
import { color, visualNode } from "@/report/network-style";

export type NeighborhoodMode =
  "one-hop" | "two-hop" | "producers" | "consumers" | "modifiers" | "math";
export interface NetworkNeighborhood {
  anchor: string;
  mode: NeighborhoodMode;
}
export interface NetworkGroup {
  id: string;
  label: string;
  kind: "Model" | "Compartment" | "Submodel";
  parent: string | null;
  count: number;
  reference?: { entry: string | null; pk: string; model: string | null; label: string };
}
interface Group extends NetworkGroup {
  representative: NetworkNode;
}
interface NetworkHierarchy {
  groups: Map<string, Group>;
  members: Map<string, string[]>;
}

const MAX_NEIGHBORHOOD_OBJECTS = 1000;
const MAX_NEIGHBORHOOD_LINKS = 6000;
const PARTICIPANTS = new Set(["SpeciesReference", "ModifierSpeciesReference", "Input", "Output"]);
const ROLES = {
  producers: new Set(["product", "output"]),
  consumers: new Set(["reactant", "input"]),
  modifiers: new Set(["modifier", "activator", "inhibitor"]),
};

/** Follow the actual edges of the projection. Complete graphs keep their SBML reference nodes. */
export function networkNeighborhood(
  projection: NetworkProjection,
  neighborhood: NetworkNeighborhood,
): { projection: NetworkProjection; limited: boolean } {
  const { anchor, mode } = neighborhood;
  const incident = new Map<string, NetworkEdge[]>();
  const byId = new Map(projection.nodes.map((node) => [node.id, node]));
  const root = byId.get(anchor);
  if (!root) return { projection, limited: false };
  const addIncident = (id: string, edge: NetworkEdge) => {
    const edges = incident.get(id);
    if (edges) edges.push(edge);
    else incident.set(id, [edge]);
  };
  for (const edge of projection.edges) {
    addIncident(edge.source, edge);
    if (edge.source !== edge.target) addIncident(edge.target, edge);
  }

  const nodes = new Set([anchor]);
  const edges = new Set<NetworkEdge>();
  let limited = false;
  const add = (edge: NetworkEdge): boolean => {
    if (edges.has(edge)) return true;
    const additions =
      Number(!nodes.has(edge.source)) +
      Number(edge.source !== edge.target && !nodes.has(edge.target));
    if (nodes.size + additions > MAX_NEIGHBORHOOD_OBJECTS || edges.size >= MAX_NEIGHBORHOOD_LINKS) {
      limited = true;
      return false;
    }
    nodes.add(edge.source);
    nodes.add(edge.target);
    edges.add(edge);
    return true;
  };
  const other = (edge: NetworkEdge, id: string) => (edge.source === id ? edge.target : edge.source);

  if (mode === "one-hop" || mode === "two-hop") {
    let frontier = [anchor];
    for (let hop = 0; hop < (mode === "one-hop" ? 1 : 2); hop++) {
      const next: string[] = [];
      for (const id of frontier)
        for (const edge of incident.get(id) ?? []) {
          const neighbor = other(edge, id);
          const unseen = !nodes.has(neighbor);
          if (add(edge) && unseen) next.push(neighbor);
        }
      frontier = next;
    }
  } else if (mode === "math") {
    const owners = new Set([anchor]);
    for (const node of projection.nodes)
      if (
        node.index === root.index &&
        node.sbmlType === "KineticLaw" &&
        node.index.holderOf(node.pk) === root.pk
      )
        owners.add(node.id);
    for (const id of owners) {
      const matching = (incident.get(id) ?? []).filter((edge) => edge.kind === "math");
      for (const edge of matching) add(edge);
      if (id !== anchor && matching.length)
        for (const edge of incident.get(id) ?? []) if (other(edge, id) === anchor) add(edge);
    }
  } else {
    const kinds = ROLES[mode];
    for (const edge of incident.get(anchor) ?? []) {
      if (!kinds.has(edge.kind) || !add(edge)) continue;
      const participant = other(edge, anchor);
      if (PARTICIPANTS.has(byId.get(participant)?.sbmlType ?? ""))
        for (const sibling of incident.get(participant) ?? [])
          if (kinds.has(sibling.kind)) add(sibling);
    }
  }
  return {
    projection: {
      ...projection,
      nodes: projection.nodes.filter((node) => nodes.has(node.id)),
      edges: [...edges],
    },
    limited,
  };
}

function referencedModel(
  index: ReportIndex,
  pk: string,
): {
  index: ReportIndex;
  element: SBase;
} | null {
  const target = index.references(pk).find((edge) => edge.kind === "modelRef")?.target;
  const definition = target ? index.get(target) : undefined;
  if (!definition) return null;
  if (definition.sbmlType !== "ExternalModelDefinition") return { index, element: definition };
  for (const edge of index.referencesAcross(definition.pk)) {
    const entry = index.entry(edge.targetEntry);
    const element = entry?.get(edge.target);
    if (edge.kind === "modelRef" && entry && element?.sbmlType === "Model")
      return { index: entry, element };
  }
  return { index, element: definition };
}

/** Group actual compartment assignments and model ownership. Comp references remain navigable. */
export function networkHierarchy(projection: NetworkProjection): NetworkHierarchy {
  const groups = new Map<string, Group>();
  const members = new Map<string, string[]>();
  const definitions = new Map<string, Map<string, SBase | null>>();
  const projected = new Map(projection.nodes.map((node) => [node.id, node]));
  const submodels: NetworkNode[] = [];
  const register = (
    index: ReportIndex,
    element: SBase,
    kind: NetworkGroup["kind"],
    parent: Group | undefined,
    external: boolean,
  ) => {
    const id = external ? JSON.stringify([index.location, element.pk]) : element.pk;
    let group = groups.get(id);
    if (!group) {
      const representative = projected.get(id) ?? visualNode(index, element, "light", external);
      group = {
        id,
        label: representative.label ?? element.pk,
        kind,
        parent: parent?.id ?? null,
        count: 0,
        representative,
      };
      groups.set(id, group);
    }
    return group;
  };
  const include = (node: NetworkNode, group: Group | undefined) => {
    if (!group || group.id === node.id) return;
    const parents = members.get(node.id) ?? [];
    if (parents.includes(group.id)) return;
    parents.push(group.id);
    members.set(node.id, parents);
    group.count++;
  };
  const compartment = (model: Model, node: NetworkNode) => {
    if (!node.compartment) return null;
    const key = JSON.stringify([node.index.location, model.pk]);
    let byId = definitions.get(key);
    if (!byId) {
      byId = new Map();
      for (const item of model.listOfCompartments ?? [])
        if (item.id) byId.set(item.id, byId.has(item.id) ? null : item);
      definitions.set(key, byId);
    }
    return byId.get(node.compartment);
  };

  for (const node of projection.nodes) {
    const { index, element, external } = node;
    const owner = node.modelPk ? index.get(node.modelPk) : undefined;
    const model = owner?.sbmlType === "Model" ? owner : undefined;
    const modelGroup =
      model && (model.listOfSubmodels?.length || index.models.length > 1)
        ? register(index, model, "Model", undefined, external)
        : undefined;
    include(node, modelGroup);
    const cell = model ? compartment(model, node) : undefined;
    if (cell) include(node, register(index, cell, "Compartment", modelGroup, external));

    const holder = index.holderOf(node.pk);
    const parent = holder ? index.get(holder) : undefined;
    if (parent?.sbmlType === "Submodel")
      include(node, register(index, parent, "Submodel", modelGroup, external));
    if (element?.sbmlType === "Submodel") {
      register(index, element, "Submodel", modelGroup, external);
      submodels.push(node);
    }
  }

  // A uniquely referenced definition can be folded with its submodel's visible reference branch.
  // A shared definition stays separate because its contents serve other instances as well.
  for (const node of submodels) {
    const group = groups.get(node.id)!;
    const reference = referencedModel(node.index, node.pk);
    if (reference) {
      group.reference = {
        entry: reference.index.location,
        pk: reference.element.pk,
        model: reference.index.modelIdOf(reference.element.pk),
        label: reference.element.name || reference.element.id || reference.element.pk,
      };
    }
    const target = node.index.references(node.pk).find((edge) => edge.kind === "modelRef")?.target;
    if (!target) continue;
    const definition = projected.get(
      node.external ? JSON.stringify([node.index.location, target]) : target,
    );
    if (definition?.sbmlType !== "ExternalModelDefinition") continue;
    const referrers = node.index.referencedBy(target).filter((edge) => edge.kind === "modelRef");
    if (referrers.length === 1 && referrers[0]?.source === node.pk) include(definition, group);
  }

  return { groups, members };
}

export function networkGroups(hierarchy: NetworkHierarchy): NetworkGroup[] {
  return [...hierarchy.groups.values()]
    .filter((group) => group.count > 0 || group.reference)
    .map(({ id, label, kind, parent, count, reference }) => ({
      id,
      label,
      kind,
      parent,
      count,
      reference,
    }));
}

/** Clip groups to the current neighborhood and preserve each original boundary relationship. */
export function collapseNetwork(
  projection: NetworkProjection,
  hierarchy: NetworkHierarchy,
  collapsed: ReadonlySet<string>,
  positions: ReadonlyMap<string, [number, number]>,
): NetworkProjection {
  if (!collapsed.size) return projection;
  const representatives = new Map<string, string>();
  for (const id of collapsed) {
    const group = hierarchy.groups.get(id);
    if (!group) continue;
    representatives.set(id, group.parent && collapsed.has(group.parent) ? group.parent : id);
  }
  const destinations = new Map<string, string>();
  const visible = new Map<string, NetworkNode>();
  const summary = new Map<
    string,
    { members: NonNullable<NetworkNode["groupedMembers"]>; x: number; y: number }
  >();
  const removedGroups = new Set<string>();
  for (const node of projection.nodes) {
    const membership = hierarchy.members.get(node.id)?.find((id) => representatives.has(id));
    const group = membership === undefined ? undefined : representatives.get(membership);
    if (!group) {
      visible.set(node.id, node);
      continue;
    }
    removedGroups.add(group);
    destinations.set(node.id, group);
    const [x, y] = positions.get(node.id) ?? [node.x, node.y];
    const member = { pk: node.pk, entry: node.entry };
    const combined = summary.get(group);
    if (combined) {
      combined.members.push(member);
      combined.x += x;
      combined.y += y;
    } else {
      summary.set(group, { members: [member], x, y });
    }
  }
  if (!removedGroups.size) return projection;
  for (const [id, { members, x, y }] of summary) {
    const group = hierarchy.groups.get(id)!;
    const count = members.length;
    visible.set(id, {
      ...group.representative,
      label: `${group.label} (${count} grouped)`,
      collapsedCount: count,
      groupedMembers: members,
      x: x / count,
      y: y / count,
      labelPriority: 100,
    });
  }

  const edges: NetworkEdge[] = [];
  const bundles = new Map<string, NetworkEdge>();
  for (const edge of projection.edges) {
    const source = destinations.get(edge.source) ?? edge.source;
    const target = destinations.get(edge.target) ?? edge.target;
    if (source === edge.source && target === edge.target) {
      edges.push(edge);
      continue;
    }
    if (source === target) continue;
    const id = JSON.stringify(["group", source, target, edge.kind]);
    const existing = bundles.get(id);
    const member = { id: edge.id, entityId: edge.entityId ?? edge.id };
    if (existing) {
      existing.members!.push(member);
    } else {
      bundles.set(id, {
        id,
        source,
        target,
        kind: edge.kind,
        color: edge.color ?? color("#8196a5"),
        style: 2,
        width: edge.width,
        arrow: false,
        members: [member],
      });
    }
  }
  for (const edge of bundles.values()) {
    const size = edge.members!.length;
    edge.label = `${size} grouped ${edge.kind} ${size === 1 ? "link" : "links"}`;
    edges.push(edge);
  }
  return { ...projection, nodes: [...visible.values()], edges };
}
