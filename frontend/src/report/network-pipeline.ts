import { computeLayout } from "@graphvis/viewer/layout";
import type { Scene } from "@graphvis/viewer";
import type { Report } from "@/api/types";
import { ReportIndex } from "@/report/index";
import {
  buildNetwork,
  networkScene,
  networkLayout,
  type NetworkKind,
  type NetworkProjection,
} from "@/report/network";
import { nodeColors, participationStyle, relationStyle } from "@/report/network-style";
import {
  collapseNetwork,
  networkGroups,
  networkHierarchy,
  networkNeighborhood,
  type NetworkGroup,
  type NetworkNeighborhood,
} from "@/report/network-scope";

export type Palette = Pick<
  Scene,
  "colors" | "strokeColors" | "linkColors" | "background" | "foreground"
>;
export interface NetworkRequest {
  entry: string | null;
  model: string | null;
  kind: NetworkKind;
  biological: boolean;
  spacing: number;
  neighborhood?: NetworkNeighborhood;
  collapsed?: string[];
}
export interface PreparedNetwork {
  projection: Omit<NetworkProjection, "nodes"> & {
    nodes: Omit<NetworkProjection["nodes"][number], "index" | "element">[];
  };
  scene: Scene;
  dark: Palette;
  groups: NetworkGroup[];
  limited: boolean;
  totals: { objects: number; links: number };
}

const PARTICIPATION = new Set([
  "reactant",
  "product",
  "modifier",
  "activator",
  "inhibitor",
  "input",
  "output",
]);

function darkPalette(projection: NetworkProjection, scene: Scene, kind: NetworkKind): Palette {
  const colors = new Float32Array(scene.colors.length),
    strokeColors = new Float32Array(scene.strokeColors.length),
    linkColors = new Float32Array(scene.linkColors.length);
  projection.nodes.forEach((node, i) => {
    const palette = nodeColors(
      node.sbmlType,
      node.element?.sbmlType === "Reaction" && node.element.reversible === true,
      "dark",
      node.element?.sbo,
    );
    colors.set(palette.color, i * 4);
    strokeColors.set(palette.strokeColor, i * 4);
  });
  projection.edges.forEach((edge, i) => {
    const ink =
      kind !== "all" && PARTICIPATION.has(edge.kind) && edge.entityId === undefined
        ? participationStyle(edge.kind, "dark").color
        : relationStyle(edge.kind, "dark").color;
    linkColors.set(ink, i * 4);
  });
  return { colors, strokeColors, linkColors, background: "#17212b", foreground: "#eeeeee" };
}

const OMIT = new Set([
  "xml",
  "annotationXml",
  "notes",
  "cvterms",
  "history",
  "math",
  "odeSystem",
  "equation",
]);
const REFERENCES = new Set(["pk", "source", "target", "model"]);
export interface NetworkInput {
  keys: string[];
  reports: Record<string, unknown>;
}
/** Intern repeated primary keys before cloning. XML and resolver metadata stay on the UI thread. */
export function networkInput(index: ReportIndex): NetworkInput {
  const entries = index.networkEntries();
  const keys = [
    ...new Set(
      entries.flatMap(([location]) => {
        const entry = index.entry(location)!;
        return [...entry.elements.keys(), ...entry.nodes.keys()];
      }),
    ),
  ];
  const identifiers = new Map(keys.map((key, i) => [key, i]));
  const compact = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(compact);
    if (!value || typeof value !== "object") return value;
    const result: Record<string, unknown> = {};
    for (const key in value) {
      if (OMIT.has(key)) continue;
      const child = (value as Record<string, unknown>)[key];
      if (child === null || child === undefined || (Array.isArray(child) && !child.length))
        continue;
      if (key === "nodes") result[key] = Object.values(child).map(compact);
      else if (REFERENCES.has(key) && typeof child === "string")
        result[key] = identifiers.get(child) ?? child;
      else result[key] = compact(child);
    }
    return result;
  };
  return {
    keys,
    reports: Object.fromEntries(
      entries.map(([location, report]) => [location ?? "", { report: compact(report) }]),
    ),
  };
}

/** UTF-8 transfer avoids cloning hundreds of thousands of nested objects on the UI thread. */
export function encodeNetworkInput(input: NetworkInput): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(input));
}

export function decodeNetworkInput(bytes: Uint8Array): NetworkInput {
  return JSON.parse(new TextDecoder().decode(bytes)) as NetworkInput;
}

function expandInput(input: NetworkInput): Record<string, { report: Report }> {
  const expand = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(expand);
    if (!value || typeof value !== "object") return value;
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === "nodes")
        result[key] = Object.fromEntries(
          (child as unknown[]).map((value) => {
            const node = expand(value) as { pk: string };
            return [node.pk, node];
          }),
        );
      else
        result[key] =
          REFERENCES.has(key) && typeof child === "number" ? input.keys[child] : expand(child);
    }
    return result;
  };
  return expand(input.reports) as Record<string, { report: Report }>;
}

/** Retain one topology and a bounded position cache in the worker, never DOM or resolver objects. */
export class NetworkPipeline {
  private indexes: Map<string, ReportIndex>;
  private cached: {
    key: string;
    projection: NetworkProjection;
    scene: Scene;
    dark: Palette;
    hierarchy: ReturnType<typeof networkHierarchy>;
    groups: NetworkGroup[];
    byId: Map<string, number>;
  } | null = null;
  private positions = new Map<string, Float32Array>();
  constructor(input: NetworkInput) {
    const reports = expandInput(input);
    this.indexes = reports[""]
      ? new Map([["", new ReportIndex(reports[""].report)]])
      : ReportIndex.forEntries(reports);
  }

  prepare(request: NetworkRequest): PreparedNetwork {
    const index = this.indexes.get(request.entry ?? "");
    if (!index) throw new Error("The network report is no longer available.");
    const key = JSON.stringify([
      request.entry,
      request.kind === "all" ? null : request.model,
      request.kind,
    ]);
    if (this.cached?.key !== key) {
      const model = index.models.find((model) => model.pk === request.model) ?? null;
      const projection = buildNetwork(index, model, request.kind, "light");
      const scene = networkScene(projection, "light");
      const hierarchy = networkHierarchy(projection);
      this.cached = {
        key,
        projection,
        scene,
        dark: darkPalette(projection, scene, request.kind),
        hierarchy,
        groups: networkGroups(hierarchy),
        byId: new Map(scene.ids.map((id, i) => [id, i])),
      };
    }
    const { projection, scene, dark, hierarchy, groups, byId } = this.cached;
    const layoutKey = `${key}:${request.biological}:${request.spacing}`;
    let positions = this.positions.get(layoutKey);
    if (!positions) {
      positions = computeLayout(
        scene.ids.length,
        scene.links,
        networkLayout(projection, request.biological, request.spacing),
      );
      // Keep at most 12 layouts and 32 MiB of coordinates, including large models.
      const bytes = () =>
        [...this.positions.values()].reduce((sum, value) => sum + value.byteLength, 0);
      while (
        this.positions.size &&
        (this.positions.size >= 12 || bytes() + positions.byteLength > 32 * 1024 * 1024)
      )
        this.positions.delete(this.positions.keys().next().value!);
      if (positions.byteLength <= 32 * 1024 * 1024) this.positions.set(layoutKey, positions);
    }
    let drawn = projection;
    let drawnScene = { ...scene, positions };
    let drawnDark = dark;
    let limited = false;
    if (request.neighborhood) {
      const scoped = networkNeighborhood(projection, request.neighborhood);
      drawn = scoped.projection;
      limited = scoped.limited;
    }
    if (drawn !== projection || request.collapsed?.length) {
      const points = new Map<string, [number, number]>();
      for (const node of drawn.nodes) {
        const i = byId.get(node.id)! * 2;
        points.set(node.id, [positions[i]!, positions[i + 1]!]);
      }
      if (request.collapsed?.length)
        drawn = collapseNetwork(drawn, hierarchy, new Set(request.collapsed), points);
      if (drawn !== projection) {
        drawnScene = networkScene(drawn, "light");
        drawn.nodes.forEach((node, i) =>
          drawnScene.positions.set(
            node.collapsedCount ? [node.x, node.y] : (points.get(node.id) ?? [node.x, node.y]),
            i * 2,
          ),
        );
        drawnDark = darkPalette(drawn, drawnScene, request.kind);
      }
    }
    return {
      projection: {
        ...drawn,
        nodes: drawn.nodes.map((node) => {
          const wire: Partial<typeof node> = { ...node };
          delete wire.index;
          delete wire.element;
          return wire as PreparedNetwork["projection"]["nodes"][number];
        }),
      },
      scene: drawnScene,
      dark: drawnDark,
      groups,
      limited,
      totals: { objects: projection.nodes.length, links: projection.edges.length },
    };
  }
}

/** Copy cache-owned buffers once, then transfer ownership to the UI thread. */
export function transferableNetwork(prepared: PreparedNetwork): {
  result: PreparedNetwork;
  transfer: ArrayBuffer[];
} {
  const copies = new Map<Float32Array, Float32Array>();
  const copy = <T extends object>(record: T): T =>
    Object.fromEntries(
      Object.entries(record).map(([key, value]) => {
        if (!(value instanceof Float32Array)) return [key, value];
        let cloned = copies.get(value);
        if (!cloned) {
          cloned = value.slice();
          copies.set(value, cloned);
        }
        return [key, cloned];
      }),
    ) as T;
  // postMessage clones graph objects once; copy only buffers whose ownership is transferred.
  const result = { ...prepared, scene: copy(prepared.scene), dark: copy(prepared.dark) };
  return { result, transfer: [...copies.values()].map((value) => value.buffer as ArrayBuffer) };
}
