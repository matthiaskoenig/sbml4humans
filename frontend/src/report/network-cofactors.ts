import type { NetworkEdge, NetworkNode, NetworkProjection } from "@/report/network";

const MAX_CLONES = 5_000;
const MAX_PRESET_KEYS = 100;
export const CURRENCY_PRESET = [
  "chebi:CHEBI:15422",
  "chebi:CHEBI:16761",
  "chebi:CHEBI:15377",
  "id:atp_c",
  "id:adp_c",
  "id:h2o_c",
  "id:h_c",
].join("\n");

/** Normalize identifier URIs by namespace and accession. SIds remain case-sensitive. */
function annotationKey(input: string): string {
  const accession = input
    .replace(/^https?:\/\/(?:www\.)?identifiers\.org\//i, "")
    .replace(/^urn:miriam:/i, "");
  let decoded: string;
  try {
    decoded = decodeURIComponent(accession);
  } catch {
    return "";
  }
  return decoded
    .replace("/", ":")
    .toLowerCase()
    .replace(/^chebi:chebi:/, "chebi:");
}

export function currencyPreset(text: string): Set<string> {
  return new Set(
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .slice(0, MAX_PRESET_KEYS)
      .map((line) => (line.startsWith("id:") ? line : annotationKey(line)))
      .filter(Boolean),
  );
}

export function isCurrency(node: NetworkNode, preset: ReadonlySet<string>): boolean {
  const element = node.element;
  return (
    node.sbmlType === "Species" &&
    !!element &&
    ((!!element.id && preset.has(`id:${element.id}`)) ||
      element.cvterms?.some(
        (term) =>
          ["BQB_IS", "BQB_IS_VERSION_OF"].includes(term.qualifier) &&
          term.resources.some((resource) => preset.has(annotationKey(resource))),
      ) === true)
  );
}

export function cofactorDegrees(projection: NetworkProjection): Map<string, number> {
  const degrees = new Map<string, number>();
  const count = (id: string) => degrees.set(id, (degrees.get(id) ?? 0) + 1);
  for (const edge of projection.edges) {
    count(edge.source);
    if (edge.target !== edge.source) count(edge.target);
  }
  for (const node of projection.nodes)
    if (node.collapsedCount || (degrees.get(node.id) ?? 0) < 2) degrees.delete(node.id);
  return degrees;
}

export function fitsCofactors(ids: ReadonlySet<string>, degrees: ReadonlyMap<string, number>) {
  let count = 0;
  for (const id of ids) {
    count += degrees.get(id) ?? 0;
    if (count > MAX_CLONES) return false;
  }
  return true;
}

function clonePosition(
  node: NetworkNode,
  neighbor: NetworkNode,
  neighborSplit: boolean,
  ordinal: number,
): [number, number] {
  const dx = node.x - neighbor.x;
  const dy = node.y - neighbor.y;
  const distance = Math.hypot(dx, dy);
  const angle = distance > 0.01 ? Math.atan2(dy, dx) + ordinal * 0.43 : ordinal * 2.399963229728653;
  const center = neighborSplit ? node : neighbor;
  const radius = neighborSplit ? 64 : Math.max(90, Math.min(distance * 0.45, 140));
  return [center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle)];
}

/** Split only display identities. The source projection remains available unchanged for merge. */
export function splitCofactors(
  projection: NetworkProjection,
  ids: ReadonlySet<string>,
  positions: ReadonlyMap<string, readonly [number, number]>,
): NetworkProjection {
  if (!ids.size) return projection;
  const degrees = cofactorDegrees(projection);
  if (!fitsCofactors(ids, degrees)) return projection;
  const split = new Set([...ids].filter((id) => degrees.has(id)));
  if (!split.size) return projection;
  const existing = projection.nodes.map((node) => {
    const position = positions.get(node.id);
    return position ? { ...node, x: position[0], y: position[1] } : node;
  });
  const byId = new Map(existing.map((node) => [node.id, node]));
  const nodes = existing.filter((node) => !split.has(node.id));
  const neighbors = new Map<string, number>();
  const clone = (id: string, other: string, edge: NetworkEdge) => {
    if (!split.has(id)) return id;
    const node = byId.get(id)!;
    const neighbor = byId.get(other)!;
    const key = JSON.stringify([id, other]);
    const occurrence = neighbors.get(key) ?? 0;
    neighbors.set(key, occurrence + 1);
    const ordinal = Math.ceil(occurrence / 2) * (occurrence % 2 ? 1 : -1);
    const [x, y] = clonePosition(node, neighbor, split.has(other), ordinal);
    const visualId = JSON.stringify(["cofactor", id, edge.id]);
    nodes.push({
      ...node,
      id: visualId,
      entityId: node.entityId ?? node.id,
      cofactorClone: true,
      dashedStroke: true,
      x,
      y,
    });
    return visualId;
  };
  const edges = projection.edges.map((edge) => {
    const source = clone(edge.source, edge.target, edge);
    const target = edge.source === edge.target ? source : clone(edge.target, edge.source, edge);
    return source === edge.source && target === edge.target ? edge : { ...edge, source, target };
  });
  return { ...projection, nodes, edges };
}
