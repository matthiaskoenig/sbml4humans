import { nextTick, shallowRef } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";

import WorkspaceTables from "@/components/report/WorkspaceTables.vue";
import { ReportIndexKey, ValidationIndexKey } from "@/report/context";
import { ReportIndex } from "@/report/index";
import { buildNetwork } from "@/report/network";
import { graphData } from "@/report/network-data";
import { createNetworkWorkspace, NetworkWorkspaceKey } from "@/report/network-workspace";
import { ReportFilterKey, type ReportFilter } from "@/report/search-state";
import { router } from "@/router";

import { loadReport } from "./fixtures";

const index = new ReportIndex(loadReport("repressilator"));
const model = index.mainModel!;
const projection = buildNetwork(index, model, "base", "dark");
const species = model.listOfSpecies!.find((species) => species.id === "PX")!;
const speciesNode = projection.nodes.find((node) => node.pk === species.pk)!;
const reaction = model.listOfReactions![0]!;
const reference = reaction.listOfReactants![0]!;
const selector = '[data-testid="workspace-table-type"]';
const graphRow = '[data-testid="graph-table-row"]';
const sbmlTable = '[data-testid^="table-"]';
let component: ReturnType<typeof mount> | undefined;
afterEach(() => {
  component?.unmount();
  component = undefined;
});

function mountTables(network = projection) {
  const workspace = createNetworkWorkspace();
  workspace.projection.value = network;
  const filter = shallowRef<ReportFilter | null>(null);
  component = mount(WorkspaceTables, {
    props: {
      sections: [
        {
          type: "Species",
          model: model.id!,
          list: null,
          rows: model.listOfSpecies!,
          all: model.listOfSpecies!,
          total: model.listOfSpecies!.length,
        },
        {
          type: "Reaction",
          model: model.id!,
          list: null,
          rows: model.listOfReactions!,
          all: model.listOfReactions!,
          total: model.listOfReactions!.length,
        },
      ],
      index,
      emptyMessage: "No SBML rows.",
    },
    global: {
      plugins: [router],
      provide: {
        [NetworkWorkspaceKey as symbol]: workspace,
        [ReportIndexKey as symbol]: shallowRef(index),
        [ValidationIndexKey as symbol]: shallowRef(null),
        [ReportFilterKey as symbol]: filter,
      },
    },
  });
  return { tables: component, workspace, filter };
}

function rowSelector(id: string) {
  return `${graphRow}[data-visual-id="${id}"]`;
}

describe("graphData", () => {
  it("keeps visual clones distinct and exposes authored annotation identifiers and fields", () => {
    const copy = { ...speciesNode, id: "PX-copy" };
    const data = graphData({ ...projection, nodes: [...projection.nodes, copy] });
    const rows = data.nodes.filter((row) => row.pk === species.pk);
    expect(rows.map((row) => row.id)).toEqual([species.pk, copy.id]);
    for (const row of rows) {
      expect(row.values).toMatchObject({
        pk: species.pk,
        id: "PX",
        type: "Species",
        model: model.id,
        compartment: species.compartment,
        "annotation:uniprot": ["P03023"],
      });
    }
    expect(data.nodeColumns).toContainEqual({
      id: "annotation:uniprot",
      label: "uniprot IDs",
      numeric: false,
    });
  });

  it("keeps edge endpoints, authored reference and kinetic parameter data separate", () => {
    const data = graphData(projection);
    const row = data.edges.find((row) => row.id === reference.pk)!;
    expect(row.pk).toBe(reference.pk);
    expect(row.values).toMatchObject({
      source: reference.species,
      target: reaction.id,
      role: "reactant",
      type: "SpeciesReference",
      stoichiometry: reference.stoichiometry,
      targetPk: reaction.pk,
    });
    expect(row.values["reaction:parameter:kd_mRNA"]).toBeUndefined();
    const transcription = model.listOfReactions!.find((item) => item.id === "Reaction10")!;
    const product = data.edges.find((row) => row.pk === transcription.listOfProducts![0]!.pk)!;
    expect(product.values["reaction:parameter:KM"]).toBe(40);
    expect(data.edgeColumns).toContainEqual({
      id: "reaction:parameter:KM",
      label: "Parameter KM",
      numeric: true,
    });
  });

  it("gives graph-only containment edges a related object without borrowing its identity", () => {
    const data = graphData(buildNetwork(index, model, "all", "dark"));
    const row = data.edges.find((row) => row.values.role === "contains" && row.values.inspectPk)!;
    expect(row.pk).toBeNull();
    expect(row.id).not.toBe(row.values.inspectPk);
    expect(index.has(row.values.inspectPk as string)).toBe(true);
  });

  it("reads FBC bounds from the linked parameters, including numeric zero", () => {
    const index = new ReportIndex(loadReport("fbc_example"));
    const model = index.mainModel!;
    const reaction = model.listOfReactions![0]!;
    const data = graphData(buildNetwork(index, model, "base", "dark"));
    const node = data.nodes.find((row) => row.pk === reaction.pk)!;
    const edge = data.edges.find((row) => row.values.targetPk === reaction.pk)!;
    for (const row of [node, edge]) {
      expect(row.values["reaction:lowerFluxBound"]).toBe(0);
      expect(row.values["reaction:upperFluxBound"]).toBe("Infinity");
    }
  });
});

describe("graph tables", () => {
  it("switches among node, edge and SBML rows and selects their canonical objects", async () => {
    await router.push("/report?q=PX");
    const clone = { ...speciesNode, id: "PX-copy" };
    const { tables, workspace } = mountTables({
      ...projection,
      nodes: [...projection.nodes, clone],
    });
    await tables.get(selector).setValue("nodes");
    expect(tables.findAll(sbmlTable)).toHaveLength(0);
    await tables.get(rowSelector(clone.id)).trigger("click");
    await flushPromises();
    expect(workspace.selectedNode.value).toBe(clone.id);
    expect(router.currentRoute.value.query).toEqual({ q: "PX", pk: species.pk });
    expect(tables.get(selector).element).toHaveProperty("value", "nodes");
    await tables.get('[data-testid="graph-table-selected-only"]').trigger("click");
    expect(tables.findAll(graphRow)).toHaveLength(1);
    expect(tables.get(graphRow).attributes("data-visual-id")).toBe(clone.id);

    await tables.get(selector).setValue("edges");
    await tables.get(rowSelector(reference.pk)).trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(workspace.selectedNode.value).toBeNull();
    expect(workspace.selectedEdge.value).toBe(reference.pk);
    expect(router.currentRoute.value.query).toEqual({ q: "PX", pk: reference.pk });
    expect(tables.get(rowSelector(reference.pk)).attributes("aria-selected")).toBe("true");

    await tables.get(selector).setValue("Reaction");
    expect(tables.findAll(sbmlTable)).toHaveLength(1);
    expect(
      tables.get('[data-testid="table-Reaction"] tr[aria-selected="true"]').attributes("data-pk"),
    ).toBe(reaction.pk);
    expect(tables.findAll(graphRow)).toHaveLength(0);
  });

  it("matches the shared report filter and remembers visible columns across kinds", async () => {
    await router.push("/report");
    const { tables, filter } = mountTables();
    await tables.get(selector).setValue("nodes");
    const annotation = tables.findAll("label").find((label) => label.text() === "uniprot IDs")!;
    await annotation.get("input").setValue(true);
    expect(tables.get(rowSelector(species.pk)).text()).toContain("P03023");

    filter.value = new Map([
      [
        null,
        { elements: new Set([species.pk]), rows: new Set([species.pk]), equations: new Map() },
      ],
    ]);
    await nextTick();
    expect(tables.findAll(graphRow)).toHaveLength(1);
    await tables.get(selector).setValue("edges");
    expect(tables.findAll(graphRow).length).toBeGreaterThan(0);
    expect(tables.findAll(graphRow).length).toBeLessThan(projection.edges.length);
    await tables.get(selector).setValue("nodes");
    expect(tables.get(rowSelector(species.pk)).text()).toContain("P03023");
  });

  it("mounts a bounded window and reveals an exact distant visual selection", async () => {
    await router.push("/report");
    const nodes = Array.from({ length: 1500 }, (_, i) => ({ ...speciesNode, id: `PX-${i}` }));
    const { tables, workspace } = mountTables({ ...projection, nodes, edges: [] });
    await tables.get(selector).setValue("nodes");
    expect(tables.get("table").attributes("aria-rowcount")).toBe("1501");
    expect(tables.findAll(graphRow).length).toBeLessThan(30);
    expect(tables.find(rowSelector("PX-1499")).exists()).toBe(false);
    workspace.selectedNode.value = "PX-1499";
    await nextTick();
    expect(tables.get(rowSelector("PX-1499")).attributes("aria-selected")).toBe("true");
  });
});
