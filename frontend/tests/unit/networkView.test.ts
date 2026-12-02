import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import * as GraphViewer from "@graphvis/viewer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { computed, ref, shallowRef } from "vue";

import NetworkView from "@/components/network/NetworkView.vue";
import { ReportIndex } from "@/report/index";
import {
  decodeNetworkInput,
  NetworkPipeline,
  type NetworkRequest,
} from "@/report/network-pipeline";
import { ReportFilterKey, type ReportFilter } from "@/report/search-state";
import { createNetworkWorkspace, NetworkWorkspaceKey } from "@/report/network-workspace";
import { SimulationKey } from "@/report/simulation";
import { router } from "@/router";
import type { SimulationResult } from "@/simulation/types";
import { loadReport } from "./fixtures";

const viewer = vi.hoisted(() => ({
  setSelectionStyle: vi.fn(),
  setScene: vi.fn(),
  clear: vi.fn(),
  select: vi.fn(),
  selectLink: vi.fn(),
  setFilter: vi.fn(),
  updateLabels: vi.fn(),
  updatePalette: vi.fn(),
  updateStyles: vi.fn(),
  center: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock("@graphvis/viewer", async (original) => ({
  ...(await original<typeof GraphViewer>()),
  CosmosViewer: vi.fn(function (_container: HTMLElement, options: GraphViewer.ViewerOptions) {
    viewer.setScene.mockImplementation(async (scene: GraphViewer.Scene) => {
      viewer.updateStyles.mockImplementation((styles) => Object.assign(scene, styles));
      options.onStatus?.("ready");
    });
    return viewer;
  }),
}));

class TestWorker {
  private pipeline?: NetworkPipeline;
  onmessage?: (event: MessageEvent) => void;

  postMessage(payload: { generation: number; reports?: Uint8Array; request: NetworkRequest }) {
    const { generation, reports, request } = payload;
    if (reports) this.pipeline = new NetworkPipeline(decodeNetworkInput(reports));
    if (!this.pipeline) throw new Error("The test worker has no report.");
    this.onmessage?.(
      new MessageEvent("message", { data: { generation, result: this.pipeline.prepare(request) } }),
    );
  }

  terminate = vi.fn();
}

const index = new ReportIndex(loadReport("repressilator"));
const model = index.mainModel!;

enableAutoUnmount(afterEach);

beforeEach(async () => {
  vi.stubGlobal("Worker", TestWorker);
  await router.push("/examples/BIOMD0000000012?view=network");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("publishes per-link cofactors and restores the original dragged position when merged", async () => {
  const workspace = createNetworkWorkspace();
  const species = model.listOfSpecies!.find((species) => species.id === "PX")!;
  await router.push({ query: { view: "network", pk: species.pk } });
  const wrapper = mount(NetworkView, {
    props: { index, model },
    global: { plugins: [router], provide: { [NetworkWorkspaceKey]: workspace } },
  });
  await flushPromises();
  expect(vi.mocked(GraphViewer.CosmosViewer).mock.lastCall?.[1]?.curvedEdges).toBe(false);
  const original = viewer.setScene.mock.calls[0]![0] as GraphViewer.Scene;
  const ordinal = original.ids.indexOf(species.pk);
  original.positions.set([1000, 500], ordinal * 2);
  // Popovers are inert in jsdom. The button can still dispatch the production action.
  await wrapper.get("[data-testid=network-cofactor-selected]").trigger("click");
  await flushPromises();
  const rendered = viewer.setScene.mock.lastCall![0] as GraphViewer.Scene;
  const clones = rendered.entityIds.filter((id) => id === species.pk);
  expect(clones).toHaveLength(3);
  expect(rendered.dashedStrokes?.filter(Boolean)).toHaveLength(3);
  expect(workspace.projection.value?.edges).toHaveLength(original.linkIds.length);
  expect(workspace.positions.value?.().has(species.pk)).toBe(false);
  expect(viewer.setScene.mock.lastCall![1]).toMatchObject({ fit: false });
  await wrapper.get("[data-testid=network-cofactor-selected]").trigger("click");
  await flushPromises();
  expect(workspace.positions.value?.().get(species.pk)).toEqual([1000, 500]);
  expect(workspace.projection.value?.nodes).toHaveLength(original.ids.length);
  expect(viewer.setScene).toHaveBeenCalledTimes(3);
});

it("applies mappings chosen while the graph is initializing after the first GPU upload", async () => {
  let ready: (() => void) | undefined;
  vi.mocked(GraphViewer.CosmosViewer).mockImplementationOnce(function (_container, options) {
    ready = () => options?.onStatus?.("ready");
    viewer.setScene.mockResolvedValue(undefined);
    return viewer as unknown as GraphViewer.CosmosViewer;
  });
  const workspace = createNetworkWorkspace();
  mount(NetworkView, {
    props: { index, model },
    global: { plugins: [router], provide: { [NetworkWorkspaceKey]: workspace } },
  });
  await flushPromises();
  expect(workspace.projection.value?.nodes).toHaveLength(18);
  workspace.mappings.value.nodeColor = { column: "type", mode: "categorical", palette: "viridis" };
  await flushPromises();
  expect(viewer.updatePalette).not.toHaveBeenCalled();
  ready!();
  expect(viewer.updatePalette).toHaveBeenCalledTimes(1);
  expect(workspace.legends.value[0]?.column).toBe("type");
});

it.each(["base", "all"] as const)(
  "renders simulation sizing in place in the %s graph",
  async (network) => {
    await router.replace({ query: { view: "network", network } });
    const species = model.listOfSpecies![0]!;
    const zeroSpecies = model.listOfSpecies![1]!;
    const unmappedSpecies = model.listOfSpecies![2]!;
    const reaction = model.listOfReactions!.find((item) =>
      item.listOfProducts?.some((reference) => reference.species === species.id),
    )!;
    const product = reaction.listOfProducts![0]!;
    const modifier = reaction.listOfModifiers![0]!;
    const result = shallowRef<SimulationResult | null>(null);
    const simulation = {
      index: computed(() => index),
      result,
      frameIndex: ref(0),
      mapNodeSizes: ref(false),
      mapEdgeWidths: ref(false),
    };
    const workspace = createNetworkWorkspace();
    workspace.mappings.value.nodeSize = { column: "initialAmount", min: 12, max: 40 };
    workspace.mappings.value.edgeWidth = { column: "stoichiometry", min: 1, max: 4 };
    mount(NetworkView, {
      props: { index, model },
      global: {
        plugins: [router],
        provide: { [NetworkWorkspaceKey]: workspace, [SimulationKey]: simulation },
      },
    });
    await flushPromises();
    const packet = viewer.setScene.mock.calls[0]![0] as GraphViewer.Scene;
    const { sizes, linkWidths, positions } = packet;
    const node = packet.ids.indexOf(species.pk);
    const zero = packet.ids.indexOf(zeroSpecies.pk);
    const unmapped = packet.ids.indexOf(unmappedSpecies.pk);
    const edges = workspace.projection.value!.edges;
    const productLinks = edges.flatMap((edge, ordinal) =>
      edge.kind === "product" && [edge.id, edge.source, edge.target].includes(product.pk)
        ? [ordinal]
        : [],
    );
    const modifierLink = edges.findIndex((edge) => [edge.id, edge.target].includes(modifier.pk));
    expect(productLinks).toHaveLength(network === "base" ? 1 : 2);
    expect(modifierLink).toBeGreaterThanOrEqual(0);
    positions.set([1000, 500], node * 2);

    simulation.mapNodeSizes.value = true;
    simulation.mapEdgeWidths.value = true;
    result.value = {
      time: Float64Array.of(0, 1, 2),
      series: [
        {
          id: species.id!,
          pk: species.pk,
          label: "State",
          kind: "state",
          values: Float64Array.of(0, -4, Infinity),
        },
        {
          id: zeroSpecies.id!,
          pk: zeroSpecies.pk,
          label: "Zero state",
          kind: "state",
          values: Float64Array.of(0, 0, 0),
        },
        {
          id: unmappedSpecies.id!,
          label: "Unlinked state",
          kind: "state",
          values: Float64Array.of(1, 2, 3),
        },
        {
          id: reaction.id!,
          pk: reaction.pk,
          label: "Rate",
          kind: "reaction",
          values: Float64Array.of(0, -4, NaN),
        },
      ],
      compileMs: 1,
      simulationMs: 1,
    };
    await flushPromises();
    expect(packet.sizes[node]).toBeCloseTo(sizes[node]! * 0.65);
    for (const link of productLinks)
      expect(packet.linkWidths[link]).toBeCloseTo(linkWidths[link]! * 0.65);
    expect(packet.sizes[zero]).toBe(sizes[zero]);
    expect(packet.sizes[unmapped]).toBe(sizes[unmapped]);
    expect(packet.linkWidths[modifierLink]).toBe(linkWidths[modifierLink]);

    simulation.frameIndex.value = 1;
    await flushPromises();
    expect(packet.sizes[node]).toBeCloseTo(sizes[node]! * 1.6);
    for (const link of productLinks)
      expect(packet.linkWidths[link]).toBeCloseTo(linkWidths[link]! * 1.6);
    expect(viewer.updateStyles).toHaveBeenLastCalledWith({
      sizes: packet.sizes,
      linkWidths: packet.linkWidths,
    });
    expect(packet.positions).toBe(positions);
    expect(workspace.positions.value?.().get(species.pk)).toEqual([1000, 500]);

    simulation.frameIndex.value = 2;
    await flushPromises();
    expect(packet.sizes).toBe(sizes);
    expect(packet.linkWidths).toBe(linkWidths);

    simulation.frameIndex.value = 1;
    simulation.mapNodeSizes.value = false;
    await flushPromises();
    expect(packet.sizes).toBe(sizes);
    for (const link of productLinks)
      expect(packet.linkWidths[link]).toBeCloseTo(linkWidths[link]! * 1.6);
    result.value = null;
    await flushPromises();
    expect(packet.linkWidths).toBe(linkWidths);
    expect(viewer.setScene).toHaveBeenCalledTimes(1);
    expect(viewer.updatePalette).not.toHaveBeenCalled();
  },
);

it("switches a mounted reaction graph to the complete document and back", async () => {
  const wrapper = mount(NetworkView, { props: { index, model }, global: { plugins: [router] } });
  await flushPromises();
  const counts = wrapper.get("[data-testid=network-counts]");
  expect(counts.text()).toBe("18 objects · 18 links");
  expect(wrapper.get<HTMLSelectElement>("[data-testid=network-layout]").element.value).toBe(
    "force",
  );

  const projection = wrapper.get("[data-testid=network-kind]");
  await projection.setValue("all");
  await flushPromises();
  expect(counts.text()).toBe("79 objects · 162 links");

  await wrapper.setProps({ model: null });
  expect(viewer.setScene).toHaveBeenCalledTimes(2);
  await wrapper.setProps({ model });
  await projection.setValue("base");
  await flushPromises();
  expect(counts.text()).toBe("18 objects · 18 links");
});

it("changes a shared theme in place and locates a selected report object on the graph", async () => {
  const wrapper = mount(NetworkView, {
    props: { index, model, theme: "dark" },
    global: { plugins: [router] },
  });
  await flushPromises();
  expect(viewer.setScene).toHaveBeenCalledWith(
    expect.objectContaining({ background: "#17212b" }),
    expect.anything(),
  );
  expect(wrapper.find('[aria-label="network style"]').exists()).toBe(false);
  await wrapper.setProps({ theme: "light" });
  expect(viewer.updatePalette).toHaveBeenCalledWith(
    expect.objectContaining({ background: "#ffffff" }),
  );

  const reaction = model.listOfReactions!.find((entry) => entry.listOfProducts?.length)!;
  const pk = reaction.listOfProducts![0]!.pk;
  const locate = wrapper.get("[data-testid=network-locate]");
  expect(locate.attributes("disabled")).toBeDefined();
  await router.replace({ query: { view: "network", pk } });
  expect(viewer.select).toHaveBeenLastCalledWith(pk);
  expect(viewer.center).not.toHaveBeenCalled();
  expect(locate.attributes("disabled")).toBeUndefined();
  await locate.trigger("click");
  expect(viewer.center).toHaveBeenLastCalledWith(reaction.pk);
  expect(viewer.setScene).toHaveBeenCalledTimes(1);
});

it("applies shared entry-scoped node and edge matches without rebuilding the network", async () => {
  const active = shallowRef<ReportFilter | null>(null);
  const wrapper = mount(NetworkView, {
    props: { index, model },
    global: {
      plugins: [router],
      provide: { [ReportFilterKey]: computed(() => active.value) },
    },
  });
  await flushPromises();
  await wrapper.get("[data-testid=network-objects-toggle]").trigger("click");
  await router.replace({ query: { view: "network", q: "a resolved annotation synonym" } });
  const objects = () => wrapper.findAll("[data-testid=network-object]");
  const counts = wrapper.get("[data-testid=network-counts]");
  expect(objects()).toHaveLength(0);
  expect(counts.text()).toBe("18 objects · 18 links");
  const node = model.listOfSpecies![0]!;
  const other = model.listOfSpecies![1]!;
  const reaction = model.listOfReactions!.find((item) => item.listOfProducts?.length)!;
  const edge = reaction.listOfProducts![0]!;
  active.value = new Map([
    [
      index.location,
      { elements: new Set([node.pk, edge.pk]), rows: new Set(), equations: new Map() },
    ],
    ["./other.xml", { elements: new Set([other.pk]), rows: new Set(), equations: new Map() }],
  ]);
  await flushPromises();
  expect(viewer.setFilter).toHaveBeenLastCalledWith(new Set([node.pk, edge.pk]));
  expect(objects().map((item) => item.attributes("data-pk"))).toEqual([node.pk]);
  expect(counts.text()).toBe("1 / 18 objects · 18 links");
  active.value = new Map();
  await flushPromises();
  expect(viewer.setFilter).toHaveBeenLastCalledWith(new Set());
  expect(objects()).toHaveLength(0);
  expect(counts.text()).toBe("0 / 18 objects · 18 links");
  active.value = null;
  await flushPromises();
  expect(viewer.setFilter).toHaveBeenLastCalledWith(null);
  expect(objects()).toHaveLength(0);
  expect(counts.text()).toBe("18 objects · 18 links");
  expect(viewer.setScene).toHaveBeenCalledTimes(1);
  expect(viewer.updatePalette).not.toHaveBeenCalled();
  expect(viewer.center).not.toHaveBeenCalled();
});

it("uses the report search and requests details on every object pick without fading the graph", async () => {
  const report = loadReport("repressilator");
  const model = report.models![0]!;
  const species = model.listOfSpecies![0]!;
  species.cvterms = [];
  const wrapper = mount(NetworkView, {
    props: { index: new ReportIndex(report), model, embedded: true },
    global: { plugins: [router] },
  });
  await flushPromises();
  expect(GraphViewer.CosmosViewer).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ draggable: true, fadeUnselected: false, glyphWorldScale: 3 }),
  );
  expect(wrapper.get("[data-testid=network-options]").attributes("popovertarget")).toBeTruthy();
  expect(wrapper.find("[data-testid=network-legend]").exists()).toBe(false);
  await wrapper.get("[data-testid=network-objects-toggle]").trigger("click");
  const all = wrapper.findAll("[data-testid=network-object]").length;
  await router.replace({ query: { view: "network", q: species.name! } });
  expect(wrapper.findAll("[data-testid=network-object]").length).toBeLessThan(all);
  expect(wrapper.find("input[type=search]").exists()).toBe(false);

  const result = wrapper.get(`[data-testid=network-object][data-pk=${JSON.stringify(species.pk)}]`);
  await result.trigger("click");
  await flushPromises();
  await result.trigger("click");
  expect(wrapper.emitted("inspect")).toHaveLength(2);
  expect(router.currentRoute.value.query.pk).toBe(species.pk);
  expect(viewer.setScene).toHaveBeenCalledTimes(1);
});

it("says the graph is being prepared instead of counting the empty projection of a layout", async () => {
  const held: (() => void)[] = [];
  class HeldWorker extends TestWorker {
    override postMessage(payload: Parameters<TestWorker["postMessage"]>[0]) {
      held.push(() => super.postMessage(payload));
    }
  }
  vi.stubGlobal("Worker", HeldWorker);
  const wrapper = mount(NetworkView, { props: { index, model }, global: { plugins: [router] } });
  await flushPromises();
  const counts = wrapper.get("[data-testid=network-counts]");
  expect(counts.text()).toBe("Preparing…");
  held.splice(0).forEach((answer) => answer());
  await flushPromises();
  expect(counts.text()).toBe("18 objects · 18 links");

  await wrapper.get("[data-testid=network-layout]").setValue("biological");
  await flushPromises();
  expect(counts.text()).toBe("Preparing…");
  held.splice(0).forEach((answer) => answer());
  await flushPromises();
  expect(counts.text()).toBe("18 objects · 18 links");
});
