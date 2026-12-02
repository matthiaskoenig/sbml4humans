<script setup lang="ts">
import NetworkWorker from "./network-worker?worker";
import { CosmosViewer, type Scene, type SelectionStyle } from "@graphvis/viewer";
import { NetworkIcon, Settings2Icon } from "@lucide/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from "vue";
import { useRouter } from "vue-router";

import type { Model, SbmlType } from "@/api/types";
import SelectInput from "@/components/input/SelectInput.vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";
import NetworkGroups from "@/components/network/NetworkGroups.vue";
import NetworkMappings from "@/components/network/NetworkMappings.vue";
import { useReadability } from "@/readability";
import { conceptEntry, typeEntry } from "@/report/glossary";
import type { ReportIndex } from "@/report/index";
import {
  KINETIC_TYPES,
  networkScene,
  projectionForSelection,
  type NetworkKind,
  type NetworkNode,
  type NetworkTheme,
  type NetworkProjection,
} from "@/report/network";
import {
  cofactorDegrees,
  CURRENCY_PRESET,
  currencyPreset,
  fitsCofactors,
  isCurrency,
  splitCofactors,
} from "@/report/network-cofactors";
import { graphData } from "@/report/network-data";
import { mappedNetworkStyle } from "@/report/network-mappings";
import {
  bindSimulationSizing,
  simulationFrameSizing,
  type NetworkSizing,
} from "@/report/network-simulation";
import { useNetworkWorkspace } from "@/report/network-workspace";
import type { NeighborhoodMode, NetworkGroup, NetworkNeighborhood } from "@/report/network-scope";
import { GLYPH_OUTLINES, nodeColors, participationStyle } from "@/report/network-style";
import {
  networkInput,
  encodeNetworkInput,
  type Palette,
  type PreparedNetwork,
  type NetworkRequest,
} from "@/report/network-pipeline";
import {
  useNetworkMetadata,
  networkLabels,
  resolvedNodeLabel,
  type NetworkLabels,
  type NetworkMetadata,
} from "@/report/network-metadata";
import { matches as matchesReport, normalizeQuery } from "@/report/search";
import { useReportFilter } from "@/report/search-state";
import { useSimulation } from "@/report/simulation";
import { useReportView } from "@/report/view";
import { useTheme } from "@/theme";

const props = defineProps<{
  index: ReportIndex;
  model: Model | null;
  theme?: NetworkTheme;
  embedded?: boolean;
}>();
const emit = defineEmits<{ "update:theme": [value: NetworkTheme]; inspect: [] }>();
const view = useReportView(),
  router = useRouter();
const navigation = usePanelNavigation();
const workspace = useNetworkWorkspace();
const simulation = useSimulation();
const headerTarget = computed(() => (props.embedded ? (navigation?.target.value ?? null) : null));
const container = ref<HTMLElement | null>(null);
const settings = ref<HTMLElement | null>(null);
const settingsId = useId();
const relationships = ref<HTMLElement | null>(null);
const relationshipsId = useId();
const cofactorsId = useId();
const currency = ref(CURRENCY_PRESET);
const split = shallowRef(new Set<string>());
const baseProjection = shallowRef<NetworkProjection | null>(null);
const keyboardHelpId = useId();
const neighborhood = shallowRef<(NetworkNeighborhood & { label: string }) | null>(null);
const collapsed = shallowRef<Set<string>>(new Set());
const groups = shallowRef<NetworkGroup[]>([]);
const groupList = ref(false);
const scopeLimited = ref(false);
const totals = shallowRef({ objects: 0, links: 0 });
const keyboardId = ref<string | null>(null);
const kind = computed({
  get: () => view.state.value.network ?? (props.model ? "base" : "all"),
  set: (value: NetworkKind) => {
    if (headerTarget.value) navigation?.open();
    neighborhood.value = null;
    void view.setNetwork(value);
  },
});
const { theme: applicationTheme } = useTheme();
const { textScale } = useReadability();
const labelSize = computed(() => (13 * textScale.value) / 100);
const reportFilter = useReportFilter();
const localTheme = ref<NetworkTheme>(applicationTheme.value);
watch(applicationTheme, (value) => (localTheme.value = value));
const theme = computed({
  get: () => props.theme ?? localTheme.value,
  set: (value: NetworkTheme) => {
    localTheme.value = value;
    emit("update:theme", value);
  },
});

function graphSelectionStyle(): SelectionStyle {
  const style = getComputedStyle(document.documentElement);
  const dark = theme.value === "dark";
  return {
    accent: style.getPropertyValue("--selection-accent").trim() || (dark ? "#69c4ff" : "#0b63bd"),
    background: style.getPropertyValue("--color-selected").trim() || (dark ? "#184a70" : "#c9e5ff"),
  };
}
const labelMode = ref<NetworkLabels>("name");
const layout = ref("force"),
  spacing = ref("1");
const labels = ref(true),
  legend = ref(false),
  objectList = ref(false);
const swatch = (color: readonly number[]) =>
  `rgb(${color
    .slice(0, 3)
    .map((value) => Math.round(value * 255))
    .join(" ")})`;
const edgeSwatch = (kind: string) => swatch(participationStyle(kind, theme.value).color);
const status = ref("loading"),
  error = ref(""),
  hover = ref("");
const hoveredEntity = ref<string | null>(null),
  visible = shallowRef<string[]>([]);
const scene = shallowRef<Scene | null>(null);
const projection = shallowRef<NetworkProjection>({
  scope: "",
  nodes: [],
  edges: [],
  unresolved: [],
});
const mappedSizing = shallowRef<NetworkSizing | null>(null);
const simulationBindings = computed(() => {
  if (!simulation || simulation.index.value !== props.index || !props.model) return null;
  const nodeSizes = simulation.mapNodeSizes.value;
  const edgeWidths = simulation.mapEdgeWidths.value;
  const result = simulation.result.value;
  if (!result || (!nodeSizes && !edgeWidths)) return null;
  return bindSimulationSizing(projection.value, props.index, props.model.pk, result.series, {
    nodeSizes,
    edgeWidths,
  });
});
const renderedSizing = computed(() => {
  const base = mappedSizing.value;
  const bindings = simulationBindings.value;
  return base && bindings && simulation
    ? simulationFrameSizing(base, bindings, simulation.frameIndex.value)
    : base;
});
const nodes = computed(() => projection.value.nodes);
const legendGlyphs = computed(() => {
  const glyphs = new Map<string, NetworkNode>();
  for (const node of nodes.value)
    if ((kind.value !== "all" || KINETIC_TYPES.has(node.sbmlType)) && !glyphs.has(node.sbmlType))
      glyphs.set(node.sbmlType, node);
  return [...glyphs].map(([type, node]) => {
    const { color, strokeColor } = nodeColors(
      type,
      node.element?.sbmlType === "Reaction" && node.element.reversible === true,
      theme.value,
      node.element?.sbo,
    );
    return {
      type,
      label: typeEntry(type as SbmlType)?.label ?? type,
      outline: GLYPH_OUTLINES[node.shape ?? 0],
      fill: swatch(color),
      stroke: swatch(strokeColor),
      strokeWidth: node.strokeWidth,
    };
  });
});
const legendEdges = computed(() => new Set(projection.value.edges.map((edge) => edge.kind)));
const byId = computed(() => {
  const index = new Map(nodes.value.map((node) => [node.id, node]));
  for (const node of nodes.value)
    if (node.entityId && !index.has(node.entityId)) index.set(node.entityId, node);
  return index;
});
const byEdge = computed(() => new Map(projection.value.edges.map((edge, i) => [edge.id, i])));
const keyboardNode = computed(() =>
  keyboardId.value ? byId.value.get(keyboardId.value) : undefined,
);
function nodeCaption(node: NetworkNode, label = node.name || node.label): string {
  return label && label !== node.sbmlType ? `${node.sbmlType} · ${label}` : node.sbmlType;
}
const filteredGraph = computed(() => {
  const filter = reportFilter.value;
  if (filter === null) return null;
  const ids = new Set<string>();
  const matches: NetworkProjection["nodes"] = [];
  for (const node of nodes.value) {
    if (
      filter.get(node.index.location)?.elements.has(node.pk) ||
      node.groupedMembers?.some((member) => filter.get(member.entry)?.elements.has(member.pk))
    ) {
      ids.add(node.entityId ?? node.id);
      matches.push(node);
    }
  }
  const local = filter.get(props.index.location)?.elements;
  if (local) {
    for (const edge of projection.value.edges) {
      const id = edge.entityId ?? edge.id;
      // Archive boundary edges use their external node's qualified ID.
      if (
        !byId.value.has(id) &&
        (local.has(id) || edge.members?.some((member) => local.has(member.entityId)))
      )
        ids.add(id);
    }
  }
  return { ids, matches };
});
/** What the toolbar says about the size of the graph. The projection is empty while the worker
 * prepares a layout, which is not a graph of no objects. */
const counts = computed(() => {
  if (status.value === "layout" || (status.value === "loading" && !baseProjection.value))
    return "Preparing…";
  const matched = filteredGraph.value?.matches.length;
  const total = nodes.value.length;
  const objects = matched === undefined ? total : `${matched} / ${total}`;
  return `${objects} objects · ${projection.value.edges.length} links`;
});
const edgeAnchors = computed(() => {
  const anchors = new Map<string, string>();
  for (const edge of projection.value.edges) {
    const entity = edge.entityId ?? edge.id;
    if (!anchors.has(entity)) anchors.set(entity, edge.source);
  }
  return anchors;
});
// Nodes of the current entry use their primary key. Archive boundary nodes use qualified ids.
const selected = computed(() => view.state.value.pk);
const selectedAnchor = computed(() => {
  const visualId = workspace?.selectedNode.value;
  if (visualId && byId.value.has(visualId)) return visualId;
  const visualEdge = workspace?.selectedEdge.value;
  const edgeIndex = visualEdge ? byEdge.value.get(visualEdge) : undefined;
  if (edgeIndex !== undefined) return projection.value.edges[edgeIndex]?.source ?? null;
  const id = selected.value;
  if (!id) return null;
  return byId.value.get(id)?.id ?? edgeAnchors.value.get(id) ?? null;
});
const selectedNode = computed(() =>
  selectedAnchor.value ? byId.value.get(selectedAnchor.value) : undefined,
);
const degrees = computed(() =>
  baseProjection.value ? cofactorDegrees(baseProjection.value) : new Map<string, number>(),
);
const selectedCofactor = computed(() => {
  const node = selectedNode.value;
  if (!node || node.sbmlType !== "Species") return null;
  const id = node.cofactorClone ? node.entityId : node.id;
  return id && degrees.value.has(id) ? id : null;
});
const splitVisible = computed(
  () => new Set(nodes.value.filter((node) => node.cofactorClone).map((node) => node.entityId)).size,
);
const suggestedCofactors = computed(() => {
  const preset = currencyPreset(currency.value);
  return (baseProjection.value?.nodes ?? []).filter(
    (node) => degrees.value.has(node.id) && !split.value.has(node.id) && isCurrency(node, preset),
  );
});
const allSuggested = computed(
  () => new Set([...split.value, ...suggestedCofactors.value.map((node) => node.id)]),
);
const scopeActive = computed(() => !!neighborhood.value || collapsed.value.size > 0);
const scopeLabels: Record<NeighborhoodMode, string> = {
  "one-hop": "1-hop neighborhood",
  "two-hop": "2-hop neighborhood",
  producers: "Producers",
  consumers: "Consumers",
  modifiers: "Modifiers",
  math: "Mathematical dependencies",
};
const relationChoices = computed(() => {
  const node = selectedNode.value;
  if (!node || node.collapsedCount) return [];
  const choices: { mode: NeighborhoodMode; label: string }[] = [];
  if (["Species", "QualitativeSpecies", "Reaction", "Transition"].includes(node.sbmlType)) {
    const reaction = node.sbmlType === "Reaction" || node.sbmlType === "Transition";
    choices.push(
      { mode: "producers", label: reaction ? "Products" : "Producers" },
      { mode: "consumers", label: reaction ? "Reactants" : "Consumers" },
    );
    if (node.sbmlType === "Reaction" || node.sbmlType === "Species")
      choices.push({ mode: "modifiers", label: "Modifiers" });
  }
  for (const mode of ["math", "one-hop", "two-hop"] as const)
    choices.push({ mode, label: scopeLabels[mode] });
  return choices;
});
const targets = computed(() => [
  ...new Set(
    [
      selected.value,
      hoveredEntity.value,
      ...(labelMode.value === "annotation" ? visible.value.slice(0, 48) : []),
    ].filter((id): id is string => !!id),
  ),
]);
const { metadata, pending } = useNetworkMetadata(byId, targets);
const emptyMetadata = new Map<string, NetworkMetadata>();
const graphLabels = computed(() =>
  networkLabels(
    projection.value,
    labelMode.value,
    labelMode.value === "annotation" ? metadata.value : emptyMetadata,
  ),
);
const options = (["base", "kinetic", "all"] as const).map((value) => ({
  value,
  label: conceptEntry(`network-${value}`)!.label,
}));
const matches = computed(() => {
  const filtered = filteredGraph.value;
  if (filtered !== null) return filtered.matches;
  const text = normalizeQuery(view.state.value.q);
  if (!text) return nodes.value;
  return nodes.value.filter(
    (node) =>
      `${node.label} ${node.name} ${node.sbmlType} ${resolvedNodeLabel(node, metadata.value) ?? ""}`
        .toLowerCase()
        .includes(text) ||
      (node.element && matchesReport(node.element, view.state.value.q, node.index)),
  );
});
const selectedVisible = computed(() => !selected.value || !!selectedAnchor.value);
let viewer: CosmosViewer | null = null,
  worker: Worker | null = null,
  generation = 0;
let workerIndex: object | null = null;
let pendingNetwork: { generation: number; request: NetworkRequest } | null = null;
let workerTimer: ReturnType<typeof setTimeout> | undefined;
let workerBusy = false;
let sceneReady = false;
let pendingStyles = false;
let palettes: { light: Palette; dark: Palette } | null = null;
let basePrepared: PreparedNetwork | null = null;
let baseline: NetworkSizing | null = null;
let locateAfterBuild: { pk: string; preserveZoomIn?: NetworkKind } | null = null;
let positionKey: string | null = null;
let originalPositions: Float32Array | null = null;
const adjusted = new Map<string, [number, number]>();

function selectEntity(id: string | null, visual?: { nodeId?: string; edgeId?: string }): void {
  if (workspace) {
    workspace.selectedNode.value = visual?.nodeId ?? null;
    workspace.selectedEdge.value = visual?.edgeId ?? null;
  }
  if (visual?.edgeId) {
    const edgeIndex = byEdge.value.get(visual.edgeId);
    const row = edgeIndex === undefined ? undefined : graphData(projection.value).edges[edgeIndex];
    const pk = row?.pk ?? row?.values.inspectPk;
    if (row && typeof pk === "string") {
      emit("inspect");
      if (row.entry && (row.entry !== props.index.location || row.model !== props.model?.id))
        void router.push(view.routeFor(pk, { entry: row.entry, model: row.model }));
      else void view.select(pk);
      return;
    }
  }
  if (!id) {
    void view.select(null);
    return;
  }
  const node = byId.value.get(visual?.nodeId ?? id);
  if (!node) {
    if (props.index.has(id)) {
      emit("inspect");
      void view.select(id);
    }
    return;
  }
  if (!node.inspectable) {
    hover.value = "This graph object has no SBML object in the report.";
    return;
  }
  emit("inspect");
  if (
    node.entry &&
    (node.index !== props.index || (node.model && node.model !== props.model?.id))
  ) {
    void router.push(view.routeFor(node.pk, { entry: node.entry, model: node.model }));
  } else void view.select(node.pk);
}

function toggleObjects(): void {
  objectList.value = !objectList.value;
  if (objectList.value) groupList.value = false;
  if (objectList.value && headerTarget.value) navigation?.open();
  if (props.embedded) settings.value?.hidePopover?.();
}

function toggleGroups(): void {
  groupList.value = !groupList.value;
  if (groupList.value) objectList.value = false;
  navigation?.open();
  if (props.embedded) settings.value?.hidePopover?.();
}

function toggleGroup(id: string): void {
  const next = new Set(collapsed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsed.value = next;
  rebuild();
}

function expandGroups(): void {
  collapsed.value = new Set();
  rebuild();
}

function openGroupReference(group: NetworkGroup): void {
  const target = group.reference;
  if (!target) return;
  emit("inspect");
  if (target.entry) {
    void router.push(view.routeFor(target.pk, { entry: target.entry, model: target.model }));
  } else {
    void router.push({
      query: {
        ...router.currentRoute.value.query,
        pk: target.pk,
        model: target.model ?? undefined,
      },
    });
  }
}

function focusRelationship(mode: NeighborhoodMode, label: string): void {
  const node = selectedNode.value;
  if (!node || node.collapsedCount) return;
  const anchor = node.cofactorClone ? (node.entityId ?? node.id) : node.id;
  neighborhood.value = { anchor, mode, label: `${label} of ${node.name || node.label}` };
  relationships.value?.hidePopover?.();
  navigation?.open();
  if (mode === "math" && kind.value === "base") void view.setNetwork("kinetic");
  else rebuild();
}

function resetScope(): void {
  neighborhood.value = null;
  expandGroups();
}

function revealSelection(): void {
  const pk = selected.value;
  if (!pk) return;
  const current = kind.value;
  const target = projectionForSelection(props.index, props.model, pk);
  const scoped = scopeActive.value;
  const keepProjection =
    scoped &&
    (current === target || current === "all" || (current === "kinetic" && target === "base"));
  locateAfterBuild = { pk, ...(keepProjection ? { preserveZoomIn: current } : {}) };
  navigation?.open();
  if (scoped) {
    neighborhood.value = null;
    collapsed.value = new Set();
  }
  // Clear the scope before the projection watcher prepares the replacement graph.
  if (keepProjection) rebuild();
  else if (target !== current) void view.setNetwork(target);
  else if (current !== "all") void view.setNetwork("all");
  else locateAfterBuild = null;
}

async function navigateGraph(anchor?: string): Promise<void> {
  if (headerTarget.value) {
    navigation?.open();
    await nextTick();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  if (anchor) viewer?.center(anchor);
  else viewer?.fit();
}

const PAN_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
function keyGraph(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey || !viewer || status.value !== "ready") return;
  const direction = PAN_KEYS[event.key];
  if (direction) {
    event.preventDefault();
    const [x, y] = direction;
    if (event.shiftKey) {
      if (selectedAnchor.value) viewer.move(selectedAnchor.value, x * 8, y * 8);
    } else viewer.pan(x * 40, y * 40);
  } else if (event.key.toLowerCase() === "f") {
    event.preventDefault();
    viewer.fit();
  } else if (event.key === "+" || event.key === "=" || event.key === "-") {
    event.preventDefault();
    viewer.zoom(event.key === "-" ? 0.8 : 1.25);
  } else if (event.key === "n" || event.key === "p") {
    const list = filteredGraph.value?.matches ?? nodes.value;
    if (!list.length) return;
    event.preventDefault();
    const current = list.findIndex(
      (node) => node.id === (keyboardId.value ?? selectedAnchor.value),
    );
    const delta = event.key === "n" ? 1 : -1;
    const next =
      list[(Math.max(current, delta === 1 ? -1 : 0) + delta + list.length) % list.length]!;
    keyboardId.value = next.id;
    viewer.center(next.id);
  } else if (event.key === "Enter" && keyboardId.value) {
    event.preventDefault();
    selectEntity(keyboardId.value, { nodeId: keyboardId.value });
  }
}

function rememberPositions(): void {
  if (scene.value && originalPositions) {
    const { ids, positions } = scene.value;
    ids.forEach((id, i) => {
      const offset = i * 2;
      if (
        positions[offset] !== originalPositions![offset] ||
        positions[offset + 1] !== originalPositions![offset + 1]
      )
        adjusted.set(id, [positions[offset]!, positions[offset + 1]!]);
    });
  }
}

function graphPositions(): ReadonlyMap<string, readonly [number, number]> {
  const current = scene.value;
  return new Map(
    current?.ids.map((id, i) => [id, [current.positions[i * 2]!, current.positions[i * 2 + 1]!]]),
  );
}

function clearPublishedGraph(): void {
  if (!workspace || workspace.positions.value !== graphPositions) return;
  workspace.positions.value = null;
  workspace.projection.value = null;
  workspace.legends.value = [];
}

function publishGraph(): void {
  if (!workspace) return;
  workspace.projection.value = projection.value;
  workspace.positions.value = graphPositions;
  const node = workspace.selectedNode.value;
  const edge = workspace.selectedEdge.value;
  if (node && !byId.value.has(node)) workspace.selectedNode.value = null;
  if (edge && !byEdge.value.has(edge)) workspace.selectedEdge.value = null;
}

function setMappedSizing({ sizes, linkWidths }: NetworkSizing): void {
  const previous = mappedSizing.value;
  if (previous?.sizes !== sizes || previous.linkWidths !== linkWidths)
    mappedSizing.value = { sizes, linkWidths };
}

function applySizing(): void {
  const styles = renderedSizing.value;
  if (!viewer || !scene.value || !styles) return;
  const sizes = styles.sizes !== scene.value.sizes ? styles.sizes : undefined;
  const widths = styles.linkWidths !== scene.value.linkWidths ? styles.linkWidths : undefined;
  if (!sizes && !widths) return;
  if (!sceneReady) {
    pendingStyles = true;
    return;
  }
  viewer.updateStyles({ ...(sizes ? { sizes } : {}), ...(widths ? { linkWidths: widths } : {}) });
}

function applyMapping(): void {
  if (!viewer || !scene.value || !palettes || !baseline) return;
  if (!sceneReady) {
    pendingStyles = true;
    return;
  }
  pendingStyles = false;
  const palette = palettes[theme.value];
  const base = { ...baseline, colors: palette.colors, linkColors: palette.linkColors };
  const mapped = workspace
    ? mappedNetworkStyle(projection.value, base, workspace.mappings.value)
    : null;
  // The underlying renderer receives only fields that changed. Theme and mapping share one baseline.
  const styles = mapped?.styles ?? base;
  if (
    styles.colors !== scene.value.colors ||
    styles.linkColors !== scene.value.linkColors ||
    palette.background !== scene.value.background
  )
    viewer.updatePalette({ ...palette, colors: styles.colors, linkColors: styles.linkColors });
  setMappedSizing(styles);
  if (workspace) workspace.legends.value = mapped?.legends ?? [];
}

function drawGraph(fit: boolean): void {
  const base = baseProjection.value;
  const prepared = basePrepared;
  if (!base || !prepared || !viewer) return;
  const drawn = split.value.size
    ? splitCofactors(
        base,
        split.value,
        new Map(
          prepared.scene.ids.map((id, i) => [
            id,
            adjusted.get(id) ??
              ([prepared.scene.positions[i * 2]!, prepared.scene.positions[i * 2 + 1]!] as const),
          ]),
        ),
      )
    : base;
  projection.value = drawn;
  const packet =
    drawn === base
      ? { ...prepared.scene, positions: prepared.scene.positions.slice() }
      : networkScene(drawn, "light");
  publishGraph();
  if (!packet.ids.length) {
    viewer.clear();
    scene.value = null;
    mappedSizing.value = null;
    status.value = "empty";
    if (workspace) workspace.loading.value = false;
    return;
  }
  const source = drawn !== base ? new Map(prepared.scene.ids.map((id, i) => [id, i])) : null;
  const remap = (colors: Float32Array) => {
    const result = new Float32Array(packet.ids.length * 4);
    drawn.nodes.forEach((node, i) => {
      const original = source!.get(node.cofactorClone ? (node.entityId ?? node.id) : node.id)!;
      result.set(colors.subarray(original * 4, original * 4 + 4), i * 4);
    });
    return result;
  };
  palettes = {
    light: {
      colors: packet.colors,
      strokeColors: packet.strokeColors,
      linkColors: packet.linkColors,
      background: packet.background,
      foreground: packet.foreground,
    },
    dark:
      drawn === base
        ? prepared.dark
        : {
            ...prepared.dark,
            colors: remap(prepared.dark.colors),
            strokeColors: remap(prepared.dark.strokeColors),
          },
  };
  baseline = { sizes: packet.sizes, linkWidths: packet.linkWidths };
  const palette = palettes[theme.value];
  Object.assign(packet, palette);
  if (workspace) {
    const mapped = mappedNetworkStyle(
      drawn,
      { ...baseline, colors: palette.colors, linkColors: palette.linkColors },
      workspace.mappings.value,
    );
    Object.assign(packet, mapped.styles);
    workspace.legends.value = mapped.legends;
  }
  setMappedSizing(packet);
  Object.assign(packet, renderedSizing.value);
  packet.labels = graphLabels.value;
  if (adjusted.size)
    packet.ids.forEach((id, i) => {
      const position = adjusted.get(id);
      if (position) packet.positions.set(position, i * 2);
    });
  originalPositions = packet.positions.slice();
  scene.value = packet;
  sceneReady = false;
  pendingStyles = false;
  void viewer.setScene(packet, { labels: labels.value, fit });
}

function setCofactors(next: Set<string>): void {
  if (status.value !== "ready" || !fitsCofactors(next, degrees.value)) return;
  rememberPositions();
  for (const node of nodes.value)
    if (node.cofactorClone && node.entityId && !next.has(node.entityId)) adjusted.delete(node.id);
  split.value = next;
  keyboardId.value = null;
  drawGraph(false);
}

function toggleCofactor(id: string): void {
  const next = new Set(split.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  setCofactors(next);
}

function sendNetwork(
  job: { generation: number; request: NetworkRequest },
  reports?: Uint8Array,
): void {
  workerBusy = true;
  clearTimeout(workerTimer);
  workerTimer = setTimeout(() => {
    worker?.terminate();
    worker = null;
    workerIndex = null;
    workerBusy = false;
    pendingNetwork = null;
    status.value = "failed";
    error.value = "Network preparation exceeded its 60 second limit.";
    if (workspace) workspace.loading.value = false;
  }, 60_000);
  worker!.postMessage({ ...job, reports }, reports ? [reports.buffer as ArrayBuffer] : []);
}

function rebuild(): void {
  if (!viewer) return;
  const current = ++generation;
  rememberPositions();
  originalPositions = null;
  sceneReady = false;
  keyboardId.value = null;
  viewer.clear();
  scene.value = null;
  projection.value = { scope: "", nodes: [], edges: [], unresolved: [] };
  baseProjection.value = null;
  basePrepared = null;
  palettes = null;
  baseline = null;
  mappedSizing.value = null;
  clearPublishedGraph();
  if (workspace) workspace.loading.value = true;
  error.value = "";
  status.value = "layout";
  try {
    let reports;
    if (!worker || workerIndex !== props.index.networkIdentity()) {
      worker?.terminate();
      clearTimeout(workerTimer);
      pendingNetwork = null;
      workerBusy = false;
      worker = new NetworkWorker();
      workerIndex = props.index.networkIdentity();
      const activeWorker = worker;
      reports = encodeNetworkInput(networkInput(props.index));
      worker.onmessage = (
        event: MessageEvent<{ generation: number; result?: PreparedNetwork; error?: string }>,
      ) => {
        if (worker !== activeWorker || !viewer) return;
        clearTimeout(workerTimer);
        workerBusy = false;
        if (pendingNetwork) {
          const next = pendingNetwork;
          pendingNetwork = null;
          sendNetwork(next);
          return;
        }
        if (event.data.generation !== generation) return;
        if (event.data.error || !event.data.result) {
          status.value = "failed";
          error.value = event.data.error ?? "The network could not be prepared.";
          if (workspace) workspace.loading.value = false;
          return;
        }
        const prepared = event.data.result;
        groups.value = prepared.groups;
        scopeLimited.value = prepared.limited;
        totals.value = prepared.totals;
        baseProjection.value = {
          ...prepared.projection,
          nodes: prepared.projection.nodes.map((node) => {
            const index = props.index.entry(node.entry) ?? props.index;
            return { ...node, index, element: index.get(node.pk) };
          }),
        };
        basePrepared = prepared;
        const nextKey = JSON.stringify([prepared.projection.scope, layout.value, spacing.value]);
        if (positionKey !== nextKey) adjusted.clear();
        positionKey = nextKey;
        drawGraph(locateAfterBuild?.preserveZoomIn !== kind.value);
      };
      worker.onerror = () => {
        if (worker !== activeWorker) return;
        clearTimeout(workerTimer);
        workerBusy = false;
        pendingNetwork = null;
        status.value = "failed";
        error.value = "The network could not be prepared.";
        worker?.terminate();
        worker = null;
        workerIndex = null;
        if (workspace) workspace.loading.value = false;
      };
    }
    const job = {
      generation: current,
      request: {
        entry: props.index.location,
        model: props.model?.pk ?? null,
        kind: kind.value,
        biological: layout.value === "biological",
        spacing: Number(spacing.value),
        neighborhood: neighborhood.value ?? undefined,
        collapsed: [...collapsed.value],
      },
    };
    if (workerBusy) pendingNetwork = job;
    else sendNetwork(job, reports);
  } catch (cause) {
    clearTimeout(workerTimer);
    workerBusy = false;
    pendingNetwork = null;
    status.value = "failed";
    error.value = cause instanceof Error ? cause.message : "The network could not be prepared.";
    worker?.terminate();
    worker = null;
    workerIndex = null;
    if (workspace) workspace.loading.value = false;
  }
}

onMounted(async () => {
  await nextTick();
  if (!container.value) return;
  viewer = new CosmosViewer(container.value, {
    draggable: true,
    curvedEdges: false,
    glyphWorldScale: 3,
    labelFontSize: labelSize.value,
    fadeUnselected: false,
    selectionStyle: graphSelectionStyle(),
    onSelect: selectEntity,
    onHover: (label, id) => {
      const node = id ? byId.value.get(id) : undefined;
      hover.value =
        node && [node.label, node.name, resolvedNodeLabel(node, metadata.value)].includes(label)
          ? nodeCaption(node, label)
          : label;
      hoveredEntity.value = id ?? null;
    },
    onVisible: (ids) => {
      visible.value = ids;
    },
    onStatus: (next, cause) => {
      status.value = next;
      sceneReady = next === "ready";
      if (sceneReady && pendingStyles) {
        applyMapping();
        applySizing();
      }
      if (workspace) workspace.loading.value = next === "loading";
      if (next === "failed") {
        error.value = cause instanceof Error ? cause.message : "WebGL2 could not start.";
        clearPublishedGraph();
      }
      if (next === "ready" && locateAfterBuild) {
        if (selected.value !== locateAfterBuild.pk) {
          locateAfterBuild = null;
        } else if (selectedAnchor.value) {
          locateAfterBuild = null;
          void navigateGraph(selectedAnchor.value);
        } else if (kind.value !== "all") {
          void view.setNetwork("all");
        } else {
          locateAfterBuild = null;
        }
      }
    },
  });
  viewer.select(selected.value);
  viewer.selectLink(workspace?.selectedEdge.value ?? null);
  viewer.setFilter(filteredGraph.value?.ids ?? null);
  rebuild();
});
watch(
  [() => props.index, () => props.model, kind],
  ([index, model, nextKind], [previousIndex, previousModel, previousKind]) => {
    if (index !== previousIndex || (model !== previousModel && nextKind !== "all")) {
      neighborhood.value = null;
      collapsed.value = new Set();
      groupList.value = false;
      groups.value = [];
      split.value = new Set();
    }
    // A complete projection covers the entire entry regardless of its active model.
    if (index === previousIndex && nextKind === "all" && previousKind === "all") return;
    rebuild();
  },
);
watch([layout, spacing], () => rebuild());
watch(selected, (pk) => {
  if (workspace?.selectedNode.value) {
    const node = byId.value.get(workspace.selectedNode.value);
    if (node && node.pk !== pk) workspace.selectedNode.value = null;
  }
  if (workspace?.selectedEdge.value) {
    const edgeIndex = byEdge.value.get(workspace.selectedEdge.value);
    const row = edgeIndex === undefined ? undefined : graphData(projection.value).edges[edgeIndex];
    if (row && (row.pk ?? row.values.inspectPk) !== pk) workspace.selectedEdge.value = null;
  }
  viewer?.select(pk);
});
watch(
  () => workspace?.selectedEdge.value,
  (id) => viewer?.selectLink(id ?? null),
);
watch(labelSize, (size) => viewer?.setLabelFontSize(size));
watch(theme, () => viewer?.setSelectionStyle(graphSelectionStyle()), { flush: "post" });
watch(filteredGraph, (filter) => viewer?.setFilter(filter?.ids ?? null));
watch([graphLabels, labels], () => {
  if (scene.value) {
    scene.value.labels = graphLabels.value;
    viewer?.updateLabels(graphLabels.value, labels.value);
  }
});
watch([theme, () => workspace?.mappings.value], applyMapping, { deep: true });
watch(renderedSizing, applySizing);
onBeforeUnmount(() => {
  clearTimeout(workerTimer);
  pendingNetwork = null;
  generation++;
  worker?.terminate();
  viewer?.destroy();
  clearPublishedGraph();
  if (workspace) workspace.loading.value = false;
  viewer = null;
  palettes = null;
  workerIndex = null;
});
</script>

<template>
  <section
    class="flex min-h-0 min-w-0 flex-1 flex-col"
    data-testid="network-view"
    aria-label="SBML network"
  >
    <Teleport :to="headerTarget ?? 'body'" :disabled="!headerTarget">
      <div
        :class="
          headerTarget
            ? 'flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-nowrap text-xs'
            : [
                'flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-gray-200 bg-gray-50',
                embedded ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm',
              ]
        "
        data-testid="network-toolbar"
      >
        <SelectInput
          :model-value="kind"
          :options="options"
          :size="embedded ? 'xs' : 'sm'"
          aria-label="network projection"
          data-testid="network-kind"
          @update:model-value="(value: string) => (kind = value as NetworkKind)"
        />
        <button
          type="button"
          class="rounded border border-gray-300 bg-white px-2 hover:bg-gray-100"
          :class="embedded ? 'py-0.5' : 'py-1'"
          data-testid="network-fit"
          @click="navigateGraph()"
        >
          Fit
        </button>
        <button
          type="button"
          class="rounded border border-gray-300 bg-white px-2 hover:bg-gray-100 disabled:opacity-50"
          :class="embedded ? 'py-0.5' : 'py-1'"
          :disabled="status !== 'ready' || !selectedAnchor"
          aria-label="Locate selected object"
          data-testid="network-locate"
          @click="selectedAnchor && navigateGraph(selectedAnchor)"
        >
          Locate
        </button>
        <button
          v-if="embedded"
          type="button"
          :popovertarget="settingsId"
          class="network-options-trigger inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 hover:bg-gray-100"
          data-testid="network-options"
        >
          <Settings2Icon class="size-3.5" aria-hidden="true" />
          Options
        </button>
        <NetworkMappings v-if="workspace" />
        <button
          v-if="relationChoices.length && status === 'ready'"
          type="button"
          :popovertarget="relationshipsId"
          class="network-relationships-trigger inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2 hover:bg-gray-100"
          :class="embedded ? 'py-0.5' : 'py-1'"
          aria-label="Inspect graph relationships"
          title="Inspect graph relationships"
          data-testid="network-relationships"
        >
          <NetworkIcon class="size-3.5" aria-hidden="true" />
          <span v-if="!embedded">Relationships</span>
        </button>
        <div
          :id="relationshipsId"
          ref="relationships"
          popover="auto"
          aria-label="Graph relationships"
          class="network-relationships w-56 max-w-[calc(100vw-2rem)] rounded border border-gray-300 bg-white p-1.5 text-xs text-gray-900 shadow-lg"
        >
          <p
            class="truncate px-2 py-1 font-medium"
            :title="selectedNode?.name || selectedNode?.label"
          >
            {{ selectedNode?.name || selectedNode?.label }}
          </p>
          <button
            v-for="choice in relationChoices"
            :key="choice.mode"
            type="button"
            :data-mode="choice.mode"
            data-testid="network-relationship-action"
            class="block w-full rounded px-2 py-1.5 text-left hover:bg-gray-100"
            @click="focusRelationship(choice.mode, choice.label)"
          >
            {{ choice.label }}
          </button>
          <button
            v-if="selectedCofactor"
            type="button"
            class="block w-full rounded px-2 py-1.5 text-left hover:bg-gray-100"
            data-testid="network-cofactor-selected"
            :disabled="
              !split.has(selectedCofactor) &&
              !fitsCofactors(new Set([...split, selectedCofactor]), degrees)
            "
            @click="
              toggleCofactor(selectedCofactor);
              relationships?.hidePopover?.();
            "
          >
            {{ split.has(selectedCofactor) ? "Merge cofactor" : "Split cofactor" }}
          </button>
        </div>
        <div
          :id="embedded ? settingsId : undefined"
          ref="settings"
          :popover="embedded ? 'auto' : undefined"
          :aria-label="embedded ? 'Network options' : undefined"
          :class="
            embedded
              ? 'network-options w-64 max-w-[calc(100vw-2rem)] rounded border border-gray-300 bg-white p-3 text-xs text-gray-900 shadow-lg'
              : 'contents'
          "
        >
          <div :class="embedded ? 'grid gap-2' : 'contents'">
            <label :class="embedded ? 'flex items-center justify-between gap-2' : 'contents'">
              <span v-if="embedded">Layout</span>
              <SelectInput
                v-model="layout"
                :options="[
                  { value: 'force', label: conceptEntry('network-force-layout')!.label },
                  { value: 'biological', label: conceptEntry('network-biological-layout')!.label },
                ]"
                :size="embedded ? 'xs' : 'sm'"
                aria-label="network layout"
                data-testid="network-layout"
              />
            </label>
            <label :class="embedded ? 'flex items-center justify-between gap-2' : 'contents'">
              <span v-if="embedded">Spacing</span>
              <SelectInput
                v-model="spacing"
                :options="[
                  { value: '0.8', label: 'Compact' },
                  { value: '1', label: 'Balanced' },
                  { value: '1.4', label: 'Spacious' },
                ]"
                :size="embedded ? 'xs' : 'sm'"
                aria-label="network spacing"
              />
            </label>
            <SelectInput
              v-if="!embedded && props.theme === undefined"
              :model-value="theme"
              :options="[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]"
              aria-label="network style"
              @update:model-value="(value: string) => (theme = value as NetworkTheme)"
            />
            <label :class="embedded ? 'flex items-center justify-between gap-2' : 'contents'">
              <span v-if="embedded">Label source</span>
              <SelectInput
                :model-value="labelMode"
                :options="[
                  { value: 'id', label: conceptEntry('network-label-id')!.label },
                  { value: 'name', label: conceptEntry('network-label-name')!.label },
                  { value: 'annotation', label: conceptEntry('network-label-annotation')!.label },
                ]"
                :size="embedded ? 'xs' : 'sm'"
                aria-label="network label source"
                data-testid="network-label-source"
                @update:model-value="(value: string) => (labelMode = value as NetworkLabels)"
              />
            </label>
            <label class="flex items-center gap-1.5">
              <input v-model="labels" type="checkbox" data-testid="network-labels" />Labels
            </label>
            <label v-if="embedded" class="flex items-center gap-1.5">
              <input v-model="legend" type="checkbox" data-testid="network-legend-toggle" />Legend
            </label>
            <button
              type="button"
              class="justify-self-start rounded border border-gray-300 bg-white px-2 hover:bg-gray-100"
              :class="embedded ? 'py-0.5' : 'py-1'"
              :aria-pressed="objectList"
              data-testid="network-objects-toggle"
              @click="toggleObjects"
            >
              Objects
            </button>
            <button
              v-if="groups.length"
              type="button"
              class="justify-self-start rounded border border-gray-300 bg-white px-2 hover:bg-gray-100"
              :class="embedded ? 'py-0.5' : 'py-1'"
              :aria-pressed="groupList"
              data-testid="network-groups-toggle"
              @click="toggleGroups"
            >
              Groups
            </button>
            <button
              type="button"
              :popovertarget="cofactorsId"
              class="network-cofactor-trigger justify-self-start rounded border border-gray-300 bg-white px-2 hover:bg-gray-100"
              :class="embedded ? 'py-0.5' : 'py-1'"
              data-testid="network-cofactors-toggle"
            >
              Cofactors<span v-if="splitVisible"> ({{ splitVisible }} split)</span>
            </button>
          </div>
        </div>
        <div
          :id="cofactorsId"
          popover="auto"
          aria-label="Cofactor display"
          class="network-cofactors w-72 max-w-[calc(100vw-2rem)] space-y-2 rounded border border-gray-300 bg-white p-3 text-xs text-gray-900 shadow-lg"
        >
          <p>Split a species into dashed copies, one per link. Each copy opens the same species.</p>
          <label class="grid gap-1">
            <span class="font-medium">Currency preset</span>
            <span class="text-gray-600"
              >One identifier per line, such as id:atp_c or chebi:CHEBI:15422.</span
            >
            <textarea
              v-model="currency"
              rows="5"
              maxlength="4000"
              class="min-w-0 rounded border border-gray-300 bg-white px-2 py-1 font-mono"
              data-testid="network-currency-preset"
            />
          </label>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded border border-gray-300 px-2 hover:bg-gray-100 disabled:opacity-50"
              :disabled="
                status !== 'ready' ||
                !suggestedCofactors.length ||
                !fitsCofactors(allSuggested, degrees)
              "
              data-testid="network-cofactor-split-suggested"
              @click="setCofactors(allSuggested)"
            >
              Split {{ suggestedCofactors.length }} suggested
            </button>
            <button
              type="button"
              class="rounded border border-gray-300 px-2 hover:bg-gray-100 disabled:opacity-50"
              :disabled="status !== 'ready' || !split.size"
              data-testid="network-cofactor-merge-all"
              @click="setCofactors(new Set())"
            >
              Merge all
            </button>
          </div>
          <p v-if="!fitsCofactors(allSuggested, degrees)" role="status" class="text-gray-600">
            Narrow the preset to stay under 5,000 copies.
          </p>
        </div>
        <span
          class="whitespace-nowrap text-gray-600 tabular-nums"
          :class="headerTarget ? 'min-w-0 truncate' : 'ml-auto'"
          :title="headerTarget ? counts : undefined"
          data-testid="network-counts"
          >{{ counts }}</span
        >
        <span
          v-if="pending"
          :class="headerTarget ? 'sr-only' : 'text-xs text-gray-500'"
          data-testid="network-metadata-pending"
          >Resolving metadata…</span
        >
      </div>
    </Teleport>
    <div
      v-if="scopeActive"
      class="flex shrink-0 items-center gap-2 border-b border-gray-200 px-3 py-1 text-xs text-gray-600"
      data-testid="network-scope"
    >
      <div class="min-w-0 flex-1" aria-live="polite">
        <span v-if="neighborhood" class="font-medium">{{ neighborhood.label }} · </span>
        <span class="tabular-nums">{{ nodes.length }} / {{ totals.objects }} objects</span>
        <span v-if="scopeLimited"> · Neighborhood limited to 1,000 objects or 6,000 links</span>
        <span v-else-if="neighborhood && projection.edges.length === 0">
          · No matching relationships</span
        >
      </div>
      <button
        type="button"
        class="shrink-0 rounded px-1 text-link hover:bg-gray-100"
        data-testid="network-scope-reset"
        :disabled="status === 'layout'"
        @click="resetScope"
      >
        Reset view
      </button>
    </div>
    <div
      v-if="projection.unresolved.length"
      class="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900"
      role="status"
    >
      {{ projection.unresolved.length }} references could not be resolved.
    </div>
    <div
      v-if="!selectedVisible && (status === 'ready' || status === 'empty')"
      class="flex items-center gap-2 border-b border-gray-200 px-3 py-1 text-xs text-gray-600"
      data-testid="network-selection-notice"
    >
      <span>Selected object is outside this graph view.</span>
      <button
        type="button"
        class="shrink-0 rounded border border-gray-300 bg-white px-2 py-0.5 text-link hover:bg-gray-100"
        data-testid="network-reveal"
        @click="revealSelection"
      >
        Reveal in graph
      </button>
    </div>
    <div class="relative flex min-h-0 flex-1">
      <NetworkGroups
        v-if="groupList"
        :groups="groups"
        :collapsed="collapsed"
        :busy="status !== 'ready'"
        @toggle="toggleGroup"
        @reference="openGroupReference"
        @reset="expandGroups"
      />
      <aside
        v-if="objectList || status === 'failed'"
        class="flex w-60 shrink-0 flex-col border-r border-gray-200 bg-white max-md:w-44"
        aria-label="network objects"
      >
        <div class="min-h-0 flex-1 overflow-auto">
          <button
            v-for="node in matches.slice(0, 200)"
            :key="node.id"
            type="button"
            class="block w-full border-b border-gray-100 px-3 py-2 text-left hover:bg-gray-50"
            :class="{ 'bg-selected': selected === (node.entityId ?? node.id) }"
            :aria-pressed="selected === (node.entityId ?? node.id)"
            :data-pk="node.pk"
            :data-entry="node.entry"
            data-testid="network-object"
            @click="
              selectEntity(node.entityId ?? node.id, { nodeId: node.id });
              viewer?.center(node.id);
            "
          >
            <span class="block truncate font-mono text-sm">{{ node.label }}</span><span
              class="block truncate text-xs text-gray-500"
              >{{ node.sbmlType
              }}<template v-if="resolvedNodeLabel(node, metadata) || node.name">
                · {{ resolvedNodeLabel(node, metadata) || node.name }}</template
              ><template v-if="node.external"> · {{ node.entry }}</template></span
            >
          </button>
          <p v-if="matches.length > 200" class="p-3 text-sm text-gray-500">
            Showing 200 of {{ matches.length }} objects. Search to narrow the list.
          </p>
          <p v-if="!matches.length" class="p-3 text-sm text-gray-500">No objects match.</p>
        </div>
      </aside>
      <p :id="keyboardHelpId" class="sr-only">
        Use arrow keys to pan, Shift and arrow keys to move the selected object, N or P to browse
        objects and Enter to inspect one. F fits the graph. Plus and minus control zoom.
      </p>
      <div
        ref="container"
        class="relative min-h-0 min-w-0 flex-1 overflow-hidden"
        :style="{ background: theme === 'dark' ? '#17212b' : '#ffffff' }"
        data-testid="network-canvas"
        tabindex="0"
        aria-label="Network graph"
        :aria-describedby="keyboardHelpId"
        @keydown="keyGraph"
        @blur="keyboardId = null"
        @pointerdown.capture="container?.focus({ preventScroll: true })"
      >
        <p
          v-if="status === 'empty'"
          data-testid="network-empty"
          class="absolute inset-0 flex items-center justify-center p-8 text-center text-gray-500"
        >
          This projection has no objects. Choose another projection or model.
        </p>
        <div
          v-else-if="status !== 'ready'"
          class="absolute inset-0 z-10 flex items-center justify-center p-8"
        >
          <div
            class="max-w-md rounded border border-gray-200 bg-white p-5 text-sm text-gray-700 shadow-sm"
            role="status"
            data-testid="network-status"
          >
            <template v-if="status === 'failed'"
              ><strong class="block text-gray-900">Network drawing unavailable</strong>
              <p class="mt-2">{{ error }}</p>
              <p class="mt-2">Use the object list or Tables to inspect the model.</p>
              <button
                type="button"
                class="mt-3 rounded border border-gray-300 px-3 py-1"
                @click="rebuild"
              >
                Retry
              </button></template
            >
            <template v-else>{{
              status === "layout" ? "Preparing network layout…" : "Starting network renderer…"
            }}</template>
          </div>
        </div>
      </div>
      <p
        v-if="keyboardNode"
        role="status"
        class="pointer-events-none absolute bottom-3 left-3 max-w-[80%] truncate rounded border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-800 shadow-sm"
        data-testid="network-keyboard-object"
      >
        {{ nodeCaption(keyboardNode) }} · Enter to inspect
      </p>
      <p
        v-else-if="hover"
        class="pointer-events-none absolute bottom-3 left-3 max-w-[80%] truncate rounded border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-800 shadow-sm"
      >
        {{ hover }}
      </p>
    </div>
    <div
      v-if="!embedded || legend"
      class="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-t border-gray-200 px-4 py-1.5 text-xs text-gray-500"
      data-testid="network-legend"
    >
      <span v-for="glyph in legendGlyphs" :key="glyph.type" class="inline-flex items-center gap-1">
        <svg aria-hidden="true" class="size-4 shrink-0" viewBox="0 0 20 20">
          <path
            :d="glyph.outline"
            :fill="glyph.fill"
            :stroke="glyph.stroke"
            :stroke-width="glyph.strokeWidth"
            stroke-linejoin="round"
          />
        </svg>
        {{ glyph.label }}
      </span>
      <span v-if="legendEdges.has('activator')" class="inline-flex items-center gap-1.5">
        <i class="size-2.5 rotate-45" :style="{ backgroundColor: edgeSwatch('activator') }" />
        Activation
      </span>
      <span v-if="legendEdges.has('inhibitor')" class="inline-flex items-center gap-1.5">
        <i class="h-2.5 w-0.5" :style="{ backgroundColor: edgeSwatch('inhibitor') }" />
        Inhibition
      </span>
      <span v-if="legendEdges.has('modifier')" class="inline-flex items-center gap-1.5">
        <i
          class="size-2.5 rounded-full border-2"
          :style="{ borderColor: edgeSwatch('modifier') }"
        />
        Modifier
      </span>
      <span v-if="kind === 'all'">Dotted grey: containment</span>
      <span v-if="splitVisible">Dashed border: cofactor copy</span>
      <span>Click to inspect · Drag a node to move it</span
      ><span v-if="projection.nodes.length > 160 && labels">Up to 160 labels, without overlap</span>
    </div>
  </section>
</template>

<style scoped>
.network-options-trigger {
  anchor-name: --network-options-trigger;
}

.network-relationships-trigger {
  anchor-name: --network-relationships-trigger;
}

.network-cofactor-trigger {
  anchor-name: --network-cofactor-trigger;
}

.network-options,
.network-relationships,
.network-cofactors {
  inset: 1rem 1rem auto auto;
  margin: 0;
}

@supports (position-anchor: --network-options-trigger) {
  .network-options {
    position-anchor: --network-options-trigger;
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
  .network-relationships {
    position-anchor: --network-relationships-trigger;
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
  .network-cofactors {
    position-anchor: --network-cofactor-trigger;
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
}
</style>
