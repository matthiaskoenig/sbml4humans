import type { Color, Scene } from "@graphvis/viewer";

import type { NetworkProjection } from "@/report/network";
import { graphData, type GraphColumn, type GraphRow, type GraphValue } from "@/report/network-data";
import { color } from "@/report/network-style";

export type MappingChannel = "nodeColor" | "nodeSize" | "edgeColor" | "edgeWidth";
export type MappingPalette = "viridis" | "diverging";
export interface ColorMapping {
  column: string;
  mode: "continuous" | "categorical";
  palette: MappingPalette;
}
export interface SizeMapping {
  column: string;
  min: number;
  max: number;
}
export interface NetworkMappings {
  nodeColor: ColorMapping | null;
  nodeSize: SizeMapping | null;
  edgeColor: ColorMapping | null;
  edgeWidth: SizeMapping | null;
}
export interface MappingLegend {
  channel: MappingChannel;
  column: string;
  label: string;
  kind: "continuous" | "categorical";
  domain?: readonly [number, number];
  range?: readonly [number, number];
  palette?: MappingPalette;
  items?: { label: string; color: string }[];
  totalCategories?: number;
  missing: number;
  unavailable?: boolean;
}
export type NetworkMappedStyle = Pick<Scene, "colors" | "sizes" | "linkColors" | "linkWidths">;

const VIRIDIS = ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"].map((hex) => color(hex));
const DIVERGING = ["#3b7eb7", "#a2c6df", "#e5e7eb", "#e5a589", "#c65e5e"].map((hex) => color(hex));
const CHANNELS: MappingChannel[] = ["nodeColor", "nodeSize", "edgeColor", "edgeWidth"];

export function numericGraphValue(value: GraphValue | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function categoryOf(value: GraphValue | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.length ? value.join("; ") : null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return String(value);
}

/** Stable category colors do not change when another scope or a cofactor clone appears. */
export function categoryColor(value: string): string {
  const semantic: Record<string, string> = {
    Species: "#59b4a4",
    Reaction: "#e5b06b",
    QualitativeSpecies: "#80b0d3",
    Transition: "#be91c8",
    Compartment: "#99b774",
    Parameter: "#cf93a5",
    activator: "#60c9a7",
    inhibitor: "#df8da4",
    reactant: "#83b2dd",
    product: "#e6b673",
    modifier: "#ad9bdb",
    input: "#83b2dd",
    output: "#e6b673",
  };
  if (semantic[value]) return semantic[value];
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  const hue = (hash >>> 0) % 360;
  const saturation = 0.58,
    lightness = 0.63;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const part = hue / 60,
    x = chroma * (1 - Math.abs((part % 2) - 1));
  const rgb =
    part < 1
      ? [chroma, x, 0]
      : part < 2
        ? [x, chroma, 0]
        : part < 3
          ? [0, chroma, x]
          : part < 4
            ? [0, x, chroma]
            : part < 5
              ? [x, 0, chroma]
              : [chroma, 0, x];
  const offset = lightness - chroma / 2;
  return `#${rgb
    .map((component) =>
      Math.round((component + offset) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export function gradientColor(position: number, palette: MappingPalette = "viridis"): Color {
  const stops = palette === "diverging" ? DIVERGING : VIRIDIS;
  const at = Math.max(0, Math.min(1, position)) * (stops.length - 1);
  const lower = Math.min(Math.floor(at), stops.length - 2),
    fraction = at - lower;
  const a = stops[lower]!,
    b = stops[lower + 1]!;
  return [
    a[0] + (b[0] - a[0]) * fraction,
    a[1] + (b[1] - a[1]) * fraction,
    a[2] + (b[2] - a[2]) * fraction,
    1,
  ];
}

function bounds(rows: GraphRow[], column: string): [number, number] | null {
  let min = Infinity,
    max = -Infinity;
  for (const row of rows) {
    const value = numericGraphValue(row.values[column]);
    if (value !== null) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return min === Infinity ? null : [min, max];
}

function ratio(value: number, domain: readonly [number, number]): number {
  return domain[0] === domain[1]
    ? 0.5
    : Math.max(0, Math.min(1, (value - domain[0]) / (domain[1] - domain[0])));
}

/** Map raw table values onto a copy of the original style, preserving positions and SBML data.
 * Missing values retain their original style; unknown columns are explicit unavailable legends. */
export function mappedNetworkStyle(
  projection: NetworkProjection,
  base: NetworkMappedStyle,
  mappings: NetworkMappings,
): { styles: NetworkMappedStyle; legends: MappingLegend[] } {
  const styles = { ...base },
    legends: MappingLegend[] = [];
  if (!CHANNELS.some((channel) => mappings[channel])) return { styles, legends };
  const data = graphData(projection);
  for (const channel of CHANNELS) {
    const mapping = mappings[channel];
    if (!mapping) continue;
    const node = channel === "nodeColor" || channel === "nodeSize";
    const rows = node ? data.nodes : data.edges;
    const columns: GraphColumn[] = node ? data.nodeColumns : data.edgeColumns;
    const column = columns.find((item) => item.id === mapping.column);
    const colors = "mode" in mapping;
    const legend: MappingLegend = {
      channel,
      column: mapping.column,
      label: column?.label ?? mapping.column,
      kind: colors ? mapping.mode : "continuous",
      missing: 0,
    };
    legends.push(legend);
    if (
      !column ||
      (!colors && !column.numeric) ||
      (colors && mapping.mode === "continuous" && !column.numeric)
    ) {
      legend.unavailable = true;
      continue;
    }
    const field = colors ? (node ? "colors" : "linkColors") : node ? "sizes" : "linkWidths";
    const target = base[field].slice();
    styles[field] = target;
    if (colors && mapping.mode === "categorical") {
      const categories = new Map<string, Color>();
      rows.forEach((row, i) => {
        const category = categoryOf(row.values[column.id]);
        if (category === null) {
          legend.missing++;
          return;
        }
        let ink = categories.get(category);
        if (!ink) {
          ink = color(categoryColor(category));
          categories.set(category, ink);
        }
        target.set(ink, i * 4);
      });
      legend.totalCategories = categories.size;
      legend.items = [...categories.keys()]
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 12)
        .map((label) => ({ label, color: categoryColor(label) }));
      continue;
    }
    const domain = bounds(rows, column.id);
    if (!domain) {
      legend.unavailable = true;
      legend.missing = rows.length;
      continue;
    }
    if (colors && mapping.palette === "diverging") {
      const extent = Math.max(Math.abs(domain[0]), Math.abs(domain[1]));
      domain[0] = -extent;
      domain[1] = extent;
    }
    legend.domain = domain;
    if (colors) legend.palette = mapping.palette;
    const lower = !colors && Number.isFinite(mapping.min) ? mapping.min : node ? 12 : 0.75;
    const upper = !colors && Number.isFinite(mapping.max) ? mapping.max : node ? 42 : 5;
    const min = colors ? 0 : Math.max(node ? 6 : 0.5, Math.min(node ? 96 : 12, lower));
    const max = colors ? 1 : Math.max(min, Math.min(node ? 96 : 12, upper));
    if (!colors) legend.range = [min, max];
    rows.forEach((row, i) => {
      const value = numericGraphValue(row.values[column.id]);
      if (value === null) {
        legend.missing++;
        return;
      }
      const normalized = ratio(value, domain);
      if (colors) target.set(gradientColor(normalized, mapping.palette), i * 4);
      else target[i] = min + normalized * (max - min);
    });
  }
  return { styles, legends };
}
