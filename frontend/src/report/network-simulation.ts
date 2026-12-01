import type { Scene } from "@graphvis/viewer";

import type { ReportIndex } from "@/report/index";
import type { NetworkNode, NetworkProjection } from "@/report/network";
import type { SimulationResult } from "@/simulation/types";

export type NetworkSizing = Pick<Scene, "sizes" | "linkWidths">;

type SampledSeries = SimulationResult["series"][number];

interface Trajectory {
  values: ArrayLike<number>;
  peak: number;
}

interface SizingBinding {
  ordinal: number;
  trajectory: Trajectory;
}

interface SimulationSizingBindings {
  nodes: SizingBinding[];
  edges: SizingBinding[];
}

const MIN_SCALE = 0.65;
const MAX_SCALE = 1.6;

export function bindSimulationSizing(
  projection: NetworkProjection,
  index: ReportIndex,
  modelPk: string,
  series: readonly SampledSeries[],
  options: { nodeSizes: boolean; edgeWidths: boolean },
): SimulationSizingBindings {
  const states = new Map<string, SampledSeries | null>();
  const reactions = new Map<string, SampledSeries | null>();
  for (const item of series) {
    if (!item.pk || item.kind === "computed") continue;
    const byPk = item.kind === "state" ? states : reactions;
    byPk.set(item.pk, byPk.has(item.pk) ? null : item);
  }
  const trajectories = new Map<SampledSeries, Trajectory>();
  function bind(
    bindings: SizingBinding[],
    ordinal: number,
    item: SampledSeries | null | undefined,
  ) {
    if (!item) return;
    let trajectory = trajectories.get(item);
    if (!trajectory) {
      let peak = 0;
      for (let frame = 0; frame < item.values.length; frame++) {
        const magnitude = Math.abs(item.values[frame]!);
        if (Number.isFinite(magnitude)) peak = Math.max(peak, magnitude);
      }
      trajectory = { values: item.values, peak };
      trajectories.set(item, trajectory);
    }
    if (trajectory.peak > 0) bindings.push({ ordinal, trajectory });
  }

  const bindings: SimulationSizingBindings = { nodes: [], edges: [] };
  const localNodes = new Map<string, NetworkNode>();
  const entry = index.location;
  const report = index.report;
  projection.nodes.forEach((node, ordinal) => {
    if (
      node.modelPk !== modelPk ||
      node.entry !== entry ||
      node.index.report !== report ||
      !node.inspectable ||
      node.groupedMembers
    )
      return;
    localNodes.set(node.id, node);
    if (options.nodeSizes) bind(bindings.nodes, ordinal, states.get(node.pk));
  });
  if (!options.edgeWidths || !reactions.size) return bindings;

  function reactionPk(
    source: NetworkNode,
    target: NetworkNode,
    role: "reactant" | "product",
  ): string | null {
    if (
      source.sbmlType === "Reaction" &&
      (target.sbmlType === "Species" || target.sbmlType === "SpeciesReference")
    )
      return source.pk;
    if (source.sbmlType === "SpeciesReference" && target.sbmlType === "Species") {
      const participation = index.participation(source.pk);
      if (participation?.role === role) return participation.reaction;
    }
    return null;
  }

  projection.edges.forEach((edge, ordinal) => {
    if (edge.members || edge.external || (edge.kind !== "reactant" && edge.kind !== "product"))
      return;
    const source = localNodes.get(edge.source);
    const target = localNodes.get(edge.target);
    if (!source || !target) return;
    const pk = reactionPk(source, target, edge.kind) ?? reactionPk(target, source, edge.kind);
    if (pk) bind(bindings.edges, ordinal, reactions.get(pk));
  });
  return bindings;
}

/** Scale magnitudes against each full trajectory so successive frames use the same domain. */
function sizedFrame(base: Float32Array, bindings: SizingBinding[], frame: number): Float32Array {
  let sizes: Float32Array | undefined;
  for (const { ordinal, trajectory } of bindings) {
    const magnitude = Math.abs(trajectory.values[frame]!);
    if (!Number.isFinite(magnitude)) continue;
    const ratio = Math.min(1, magnitude / trajectory.peak);
    const scale = MIN_SCALE + (MAX_SCALE - MIN_SCALE) * ratio;
    sizes ??= base.slice();
    sizes[ordinal] = base[ordinal]! * scale;
  }
  return sizes ?? base;
}

export function simulationFrameSizing(
  base: NetworkSizing,
  bindings: SimulationSizingBindings,
  frame: number,
): NetworkSizing {
  return {
    sizes: sizedFrame(base.sizes, bindings.nodes, frame),
    linkWidths: sizedFrame(base.linkWidths, bindings.edges, frame),
  };
}
