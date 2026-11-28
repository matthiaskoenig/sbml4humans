import { describe, expect, it } from "vitest";

import { ReportIndex } from "@/report/index";
import { buildNetwork, projectionForSelection } from "@/report/network";
import { networkInput, NetworkPipeline } from "@/report/network-pipeline";
import { networkGroups, networkHierarchy, networkNeighborhood } from "@/report/network-scope";

import { loadFixture, loadReport } from "./fixtures";

const repressilator = new ReportIndex(loadReport("repressilator"));
const model = repressilator.mainModel!;
const lacI = model.listOfSpecies!.find((species) => species.id === "PX")!;
const base = buildNetwork(repressilator, model, "base", "light");

describe("network scopes", () => {
  it("uses authored product, reactant and modifier roles and keeps complete reference paths", () => {
    for (const [mode, kind] of [
      ["producers", "product"],
      ["consumers", "reactant"],
      ["modifiers", "inhibitor"],
    ] as const) {
      const scope = networkNeighborhood(base, { anchor: lacI.pk, mode }).projection;
      expect(scope.nodes.map(({ sbmlType }) => sbmlType)).toEqual(["Species", "Reaction"]);
      expect(scope.edges.map((edge) => edge.kind)).toEqual([kind]);
    }
    const complete = buildNetwork(repressilator, model, "all", "light");
    const result = networkNeighborhood(complete, { anchor: lacI.pk, mode: "producers" }).projection;
    expect(result.nodes.map(({ sbmlType }) => sbmlType).sort()).toEqual([
      "Reaction",
      "Species",
      "SpeciesReference",
    ]);
    expect(result.edges.map(({ kind }) => kind)).toEqual(["product", "product"]);
  });

  it("includes directly related math objects only and grows the neighborhood one hop at a time", () => {
    const one = networkNeighborhood(base, { anchor: lacI.pk, mode: "one-hop" }).projection;
    const two = networkNeighborhood(base, { anchor: lacI.pk, mode: "two-hop" }).projection;
    expect(one.nodes).toHaveLength(4);
    expect(two.nodes.length).toBeGreaterThan(one.nodes.length);
    const kinetic = buildNetwork(repressilator, model, "kinetic", "light");
    const reaction = one.nodes.find((item) => item.sbmlType === "Reaction")!;
    const math = networkNeighborhood(kinetic, { anchor: reaction.id, mode: "math" }).projection;
    expect(math.edges.some((edge) => edge.kind === "math")).toBe(true);
    expect(math.nodes.some((node) => node.sbmlType === "KineticLaw")).toBe(true);
  });

  it("bounds a high-degree neighborhood without producing broken endpoints", () => {
    const template = base.nodes[0]!;
    const nodes = Array.from({ length: 1050 }, (_, index) => ({
      ...template,
      id: String(index),
      pk: String(index),
    }));
    const edges = nodes
      .slice(1)
      .map((node) => ({ id: node.id, source: "0", target: node.id, kind: "math" }));
    const result = networkNeighborhood({ ...base, nodes, edges }, { anchor: "0", mode: "two-hop" });
    expect(result.limited).toBe(true);
    expect(result.projection.nodes).toHaveLength(1000);
    expect(result.projection.edges).toHaveLength(999);
    const visible = new Set(result.projection.nodes.map(({ id }) => id));
    expect(
      result.projection.edges.every(
        ({ source, target }) => visible.has(source) && visible.has(target),
      ),
    ).toBe(true);
  });

  it("maps a hidden authored object to its smallest projection", () => {
    const reference = model.listOfReactions!.find((reaction) => reaction.listOfProducts?.length)!
      .listOfProducts![0]!;
    const parameter = model.listOfParameters![0]!;
    expect(projectionForSelection(repressilator, model, reference.pk)).toBe("base");
    expect(projectionForSelection(repressilator, model, parameter.pk)).toBe("kinetic");
    expect(projectionForSelection(repressilator, model, model.pk)).toBe("all");
  });
});

describe("network groups", () => {
  it("folds actual compartment members, retains source identities and restores cached positions", () => {
    const pipeline = new NetworkPipeline(networkInput(repressilator));
    const request = {
      entry: null,
      model: model.pk,
      kind: "base",
      biological: false,
      spacing: 1,
    } as const;
    const full = pipeline.prepare(request);
    const cell = full.groups.find(({ kind }) => kind === "Compartment")!;
    expect(cell.id).toBe(model.listOfCompartments![0]!.pk);
    expect(cell.count).toBe(18);
    const collapsed = pipeline.prepare({ ...request, collapsed: [cell.id] });
    expect(
      collapsed.projection.nodes.map(({ pk, collapsedCount }) => [pk, collapsedCount]),
    ).toEqual([[cell.id, 18]]);
    expect(collapsed.projection.nodes[0]?.groupedMembers?.map(({ pk }) => pk)).toContain(lacI.pk);
    expect(collapsed.projection.edges).toHaveLength(0);
    expect(collapsed.totals).toEqual({ objects: 18, links: 18 });
    expect(pipeline.prepare(request).scene.positions).toEqual(full.scene.positions);
  });

  it("uses a real comp model reference and retains source edges in visible boundary bundles", () => {
    const fixture = loadFixture("icg_body");
    const indexes = ReportIndex.forEntries(fixture.reports);
    const index = indexes.get("./icg_body.xml")!;
    const projection = buildNetwork(index, index.mainModel!, "all", "light");
    const groups = networkGroups(networkHierarchy(projection));
    const submodel = groups.find(({ kind }) => kind === "Submodel")!;
    expect(submodel.id).toBe("icg_body/Submodel:LI");
    expect(submodel.parent).toBe(index.mainModel!.pk);
    expect(submodel.reference).toMatchObject({
      entry: "./icg_liver.xml",
      pk: "icg_liver/Model:icg_liver",
    });
    const request = {
      entry: index.location,
      model: index.mainModel!.pk,
      kind: "all",
      biological: false,
      spacing: 1,
    } as const;
    const scoped = new NetworkPipeline(networkInput(index)).prepare({
      ...request,
      collapsed: [submodel.id],
    });
    const original = new Set(projection.edges.map((edge) => edge.id));
    const bundles = scoped.projection.edges.flatMap((edge) => edge.members ?? []);
    expect(bundles.length).toBeGreaterThan(0);
    expect(bundles.every(({ id }) => original.has(id))).toBe(true);
    expect(
      scoped.projection.nodes.find(({ pk }) => pk === submodel.id)?.collapsedCount,
    ).toBeGreaterThan(0);
  });
});
