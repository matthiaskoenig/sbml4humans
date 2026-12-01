import type { Node, SBase } from "@/api/types";
import type { ReportIndex } from "@/report/index";
import { elementLabel } from "@/report/label";
import type { NetworkNode, NetworkTheme } from "@/report/network";
import type { Color } from "@graphvis/viewer";

export function color(hex: string, alpha = 1): Color {
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
    alpha,
  ];
}

/** Shape codes used by the viewer's point renderer. */
const CIRCLE = 0;
const SQUARE = 1;
const TRIANGLE = 2;
const DIAMOND = 3;
const PENTAGON = 4;
const HEXAGON = 5;

interface NodeStyle {
  shape: number;
  size: number;
  fill: string;
  stroke: string;
  priority: number;
  strokeWidth?: number;
}

const FALLBACK_STYLE: NodeStyle = {
  shape: PENTAGON,
  size: 18,
  fill: "#e6e2ed",
  stroke: "#8a789e",
  priority: 20,
};

/** Related objects share a palette, with a different silhouette within each family. */
const STYLES: Record<string, NodeStyle> = {
  SBMLDocument: { shape: HEXAGON, size: 38, fill: "#dae9e7", stroke: "#315d5a", priority: 25 },
  Model: { shape: HEXAGON, size: 34, fill: "#bde4dc", stroke: "#26776c", priority: 30 },
  ExternalModelDefinition: {
    shape: HEXAGON,
    size: 28,
    fill: "#e4e5ef",
    stroke: "#666391",
    priority: 20,
  },
  Species: { shape: CIRCLE, size: 26, fill: "#dbead8", stroke: "#4b7853", priority: 90 },
  QualitativeSpecies: { shape: CIRCLE, size: 26, fill: "#e4e9e1", stroke: "#657763", priority: 90 },
  Reaction: { shape: SQUARE, size: 18, fill: "#91c3dc", stroke: "#2c5571", priority: 70 },
  Transition: { shape: SQUARE, size: 18, fill: "#d3c3e6", stroke: "#674e84", priority: 70 },
  Compartment: { shape: HEXAGON, size: 30, fill: "#d3e8f0", stroke: "#4b7892", priority: 45 },
  Parameter: { shape: DIAMOND, size: 20, fill: "#fad8ad", stroke: "#925021", priority: 45 },
  LocalParameter: { shape: SQUARE, size: 17, fill: "#fbe3c5", stroke: "#895426", priority: 30 },
  KineticLaw: { shape: TRIANGLE, size: 22, fill: "#cce8f9", stroke: "#2b6f9c", priority: 50 },
  FunctionDefinition: {
    shape: PENTAGON,
    size: 23,
    fill: "#cdece8",
    stroke: "#237971",
    priority: 45,
  },
  AssignmentRule: {
    shape: HEXAGON,
    size: 24,
    fill: "#e5d7fa",
    stroke: "#6d43a1",
    priority: 40,
    strokeWidth: 2,
  },
  RateRule: {
    shape: TRIANGLE,
    size: 24,
    fill: "#f0d9fa",
    stroke: "#854d9b",
    priority: 40,
    strokeWidth: 2,
  },
  AlgebraicRule: {
    shape: PENTAGON,
    size: 24,
    fill: "#dce1fa",
    stroke: "#5357a3",
    priority: 40,
    strokeWidth: 2,
  },
  InitialAssignment: {
    shape: SQUARE,
    size: 22,
    fill: "#cdece8",
    stroke: "#237971",
    priority: 35,
  },
  Constraint: { shape: PENTAGON, size: 24, fill: "#f8d6e5", stroke: "#9b3461", priority: 35 },
  Event: { shape: HEXAGON, size: 27, fill: "#f8d7ce", stroke: "#a3453d", priority: 50 },
  Trigger: { shape: TRIANGLE, size: 21, fill: "#f8d7ce", stroke: "#a3453d", priority: 40 },
  Delay: { shape: CIRCLE, size: 18, fill: "#f8d7ce", stroke: "#a3453d", priority: 30 },
  Priority: { shape: DIAMOND, size: 19, fill: "#f8d7ce", stroke: "#a3453d", priority: 30 },
  EventAssignment: { shape: SQUARE, size: 22, fill: "#f8d7ce", stroke: "#a3453d", priority: 40 },
  FunctionTerm: { shape: TRIANGLE, size: 20, fill: "#e4ddf2", stroke: "#63549a", priority: 30 },
  DefaultTerm: { shape: HEXAGON, size: 18, fill: "#e4ddf2", stroke: "#63549a", priority: 30 },
  GeneProduct: { shape: TRIANGLE, size: 24, fill: "#f8c7ad", stroke: "#a95430", priority: 55 },
  UnitDefinition: { shape: HEXAGON, size: 20, fill: "#e8ecef", stroke: "#78838c", priority: 20 },
  SpeciesReference: { shape: CIRCLE, size: 11, fill: "#e8edf0", stroke: "#7e8d97", priority: 10 },
  ModifierSpeciesReference: {
    shape: CIRCLE,
    size: 11,
    fill: "#e3e7f2",
    stroke: "#7c8cac",
    priority: 10,
  },
  ListOf: { shape: SQUARE, size: 12, fill: "#edf0f2", stroke: "#808b93", priority: 5 },
};

/** Explicit SBO terms distinguish molecular species without guessing from their labels. */
const MOLECULES: Record<string, { shape: number; fill: string; stroke: string; dark: string }> = {
  "SBO:0000247": { shape: CIRCLE, fill: "#e6efd8", stroke: "#51773e", dark: "#638b49" }, // simple chemical
  "SBO:0000250": { shape: DIAMOND, fill: "#dcebd2", stroke: "#497446", dark: "#5b8b52" }, // RNA
  "SBO:0000252": { shape: HEXAGON, fill: "#d0eee3", stroke: "#3b7964", dark: "#4f9279" }, // protein
};

/** The same silhouettes in the legend's 20 × 20 viewbox. */
export const GLYPH_OUTLINES: Readonly<Record<number, string>> = {
  [CIRCLE]: "M10 2a8 8 0 1 0 0 16a8 8 0 1 0 0-16Z",
  [SQUARE]: "M3 3h14v14H3Z",
  [TRIANGLE]: "M2 4h16l-8 14Z",
  [DIAMOND]: "M10 1.5l7 8.5-7 8.5L3 10Z",
  [PENTAGON]: "M10 2l7.6 5.5-2.9 9H5.3L2.4 7.5Z",
  [HEXAGON]: "M6 3h8l4.2 7-4.2 7H6l-4.2-7Z",
};

export function nodeColors(
  type: string,
  reversible: boolean,
  theme: NetworkTheme,
  sbo?: string | null,
) {
  const molecule = type === "Species" && sbo ? MOLECULES[sbo] : undefined;
  const style = molecule ?? STYLES[type] ?? FALLBACK_STYLE;
  if (type === "Reaction")
    return theme === "dark"
      ? {
          color: color(reversible ? "#587d92" : "#4b91ba"),
          strokeColor: color(reversible ? "#b5cfdd" : "#bbebff"),
        }
      : {
          color: color(reversible ? "#a8c2cf" : style.fill),
          strokeColor: color(style.stroke),
        };
  return {
    color: color(theme === "dark" ? (molecule?.dark ?? style.stroke) : style.fill),
    strokeColor: color(theme === "dark" ? style.fill : style.stroke),
  };
}

function compartmentOf(index: ReportIndex, element: SBase | undefined): string | null {
  if (!element) return null;
  if (element.sbmlType === "Compartment") return element.id ?? null;
  if ("compartment" in element && element.compartment) return element.compartment;
  if (element.sbmlType === "Reaction") {
    const locations = new Set<string>();
    for (const [role, references] of [
      ["reactant", element.listOfReactants ?? []],
      ["product", element.listOfProducts ?? []],
    ] as const)
      for (const reference of references) {
        const pk = index.resolve(reference.pk, role, reference.species),
          species = pk ? index.get(pk) : undefined;
        if (species && "compartment" in species && species.compartment)
          locations.add(species.compartment);
      }
    return locations.size === 1 ? [...locations][0]! : null;
  }
  const holder = index.holderOf(element.pk);
  return holder && holder !== element.pk ? compartmentOf(index, index.get(holder)) : null;
}

export function visualNode(
  index: ReportIndex,
  element: SBase | Node,
  theme: NetworkTheme,
  external = false,
): NetworkNode {
  const type = element.sbmlType ?? "SBase";
  const style = STYLES[type] ?? FALLBACK_STYLE;
  const actual = index.get(element.pk),
    owner = index.nodes.get(element.pk)?.model ?? (type === "Model" ? element.pk : null);
  const compartment = compartmentOf(index, actual);
  const reversible = actual?.sbmlType === "Reaction" && actual.reversible === true;
  return {
    id: external ? JSON.stringify([index.location, element.pk]) : element.pk,
    pk: element.pk,
    entry: index.location,
    model: index.modelIdOf(element.pk),
    modelPk: owner,
    compartment,
    element: actual,
    index,
    inspectable: index.has(element.pk),
    sbmlType: type,
    label: elementLabel(index, element.pk) || element.id || type,
    name: actual?.name ?? "",
    group: JSON.stringify([index.location, owner, compartment ?? ""]),
    external,
    x: 0,
    y: 0,
    shape:
      (type === "Species" && actual?.sbo ? MOLECULES[actual.sbo]?.shape : undefined) ?? style.shape,
    size: style.size,
    labelPriority: style.priority,
    ...nodeColors(type, reversible, theme, actual?.sbo),
    strokeWidth: reversible ? 2.2 : (style.strokeWidth ?? 1.5),
  };
}

const MODIFIER_INKS: Record<string, [string, string]> = {
  inhibitor: ["#b43342", "#ff8892"],
  activator: ["#277044", "#8ad69a"],
  modifier: ["#285baf", "#95b9fb"],
};
const REACTION_INKS = ["#465b69", "#b8cbd8"] as const;

export function participationStyle(kind: string, theme: NetworkTheme) {
  const modifier = MODIFIER_INKS[kind];
  return {
    color: color((modifier ?? REACTION_INKS)[theme === "dark" ? 1 : 0]),
    width: modifier ? 1.5 : 1.6,
    style: modifier ? 1 : 0,
  };
}

export function relationStyle(kind: string, theme: NetworkTheme) {
  const dark = theme === "dark";
  if (kind === "contains")
    return { color: color(dark ? "#7c8e9c" : "#9cabb5", 0.38), width: 0.8, style: 2, arrow: false };
  if (kind === "math")
    return { color: color(dark ? "#d4ae67" : "#a47c3d", 0.75), width: 1.1, style: 2, arrow: true };
  if (kind === "units")
    return { color: color(dark ? "#929eaa" : "#9ba6ae", 0.55), width: 0.9, style: 1, arrow: false };
  if (["reactant", "product"].includes(kind))
    return {
      color: color(dark ? "#cfdae2" : "#4b6070"),
      width: 1.5,
      style: 0,
      arrow: kind === "product",
    };
  return { color: color(dark ? "#a1b6c6" : "#8196a5", 0.75), width: 1.1, style: 0, arrow: true };
}
