import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, h, nextTick, shallowRef, type Ref } from "vue";

import ModelMathPanel from "@/components/equations/ModelMathPanel.vue";
import WorkspacePanel from "@/components/layout/WorkspacePanel.vue";
import { ReportIndexKey } from "@/report/context";
import { ReportIndex } from "@/report/index";
import { ReportFilterKey, type ReportFilter } from "@/report/search-state";
import { router } from "@/router";

import { loadReport } from "./fixtures";

let wrapper: ReturnType<typeof mount> | null = null;

function mountPanel(
  index: ReportIndex,
  model = index.mainModel,
  filter?: Ref<ReportFilter | null>,
) {
  wrapper = mount(ModelMathPanel, {
    props: { index, model, location: "./model.xml" },
    global: {
      plugins: [router, createPinia()],
      provide: {
        [ReportIndexKey as symbol]: shallowRef(index),
        [ReportFilterKey as symbol]: computed(() => filter?.value ?? null),
      },
    },
  });
  return wrapper;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

describe("ModelMathPanel", () => {
  it("renders the report's embedded equations for a dynamical model", async () => {
    await router.push("/report?view=equations");
    const index = new ReportIndex(loadReport("repressilator"));
    const panel = mountPanel(index);

    expect(panel.find("[data-testid=equations-tabs]").exists()).toBe(true);
    expect(panel.find("[data-testid=equations-odeSystem]").exists()).toBe(true);
    expect(panel.find("[data-testid=constraint-based-math]").exists()).toBe(false);
  });

  it("presents FBC objectives, reaction bounds and constraints without zero-rate equations", async () => {
    await router.push("/report?view=equations");
    const index = new ReportIndex(loadReport("fbc_constraints_v3"));
    const model = index.mainModel!;
    expect(index.odeSystem?.reactions?.length).toBeGreaterThan(0);
    const panel = mountPanel(index);
    const objective = model.listOfObjectives![0]!;
    const constraint = model.listOfUserDefinedConstraints![0]!;

    expect(panel.find("[data-testid=equations-view]").exists()).toBe(false);
    expect(panel.get("[data-testid=math-objectives]").text()).toContain("fbc:activeObjective");
    expect(panel.get(`[data-testid=math-objectives] a[data-pk="${objective.pk}"]`).text()).toBe(
      objective.id,
    );
    expect(panel.get("[data-testid=math-reaction-bounds]").text()).toContain("fbc:upperFluxBound");
    expect(
      panel.get(`[data-testid=math-user-defined-constraints] a[data-pk="${constraint.pk}"]`).text(),
    ).toBe(constraint.id);
    expect(
      panel.find("[data-testid=math-user-defined-constraints] [data-testid=terms]").exists(),
    ).toBe(true);
  });

  it("navigates constraint-based groups from the same workspace heading", async () => {
    await router.push("/report");
    const index = new ReportIndex(loadReport("fbc_constraints_v3"));
    wrapper = mount(WorkspacePanel, {
      props: { name: "equations", title: "Equations", collapsed: true },
      slots: {
        default: () =>
          h(ModelMathPanel, { index, model: index.mainModel, location: "./model.xml" }),
      },
      global: {
        plugins: [router],
        provide: { [ReportIndexKey as symbol]: shallowRef(index) },
      },
    });
    await nextTick();
    const panel = wrapper;
    const heading = panel.get('[data-testid="workspace-navigation-equations"]');
    const selector = heading.get('[data-testid="equations-group"]');
    expect(selector.get('option[value="math-objectives"]').text()).toContain("Objective");
    expect(heading.find('[data-testid="equations-format"]').exists()).toBe(false);
    const group = panel.get('[data-testid="math-user-defined-constraints"]');
    const scroll = vi.fn();
    Object.defineProperty(group.element, "scrollIntoView", { value: scroll });

    await selector.setValue("math-user-defined-constraints");
    await flushPromises();
    expect(panel.emitted("collapse")).toHaveLength(1);
    expect(scroll).toHaveBeenCalledWith({ block: "start", inline: "nearest" });
  });

  it("keeps version-one bound operations and values", async () => {
    await router.push("/report?view=equations");
    const index = new ReportIndex(loadReport("fbc_bounds_v1"));
    const panel = mountPanel(index);

    const bounds = panel.get("[data-testid=math-flux-bounds]");
    expect(bounds.text()).toContain("greaterEqual");
    expect(bounds.text()).toContain("-10");
    expect(bounds.findAll("tbody tr")).toHaveLength(index.mainModel!.listOfFluxBounds!.length);
  });

  it("filters FBC rows using projected holders and direct matches", async () => {
    await router.push("/report?view=equations");
    const index = new ReportIndex(loadReport("fbc_constraints_v3"));
    const model = index.mainModel!;
    const objective = model.listOfObjectives![0]!;
    const bounded = model.listOfReactions!.find(({ fbc }) => fbc?.lowerFluxBound)!;
    const filter = shallowRef<ReportFilter | null>(
      new Map([
        [
          index.location,
          {
            rows: new Set([objective.pk]),
            elements: new Set([bounded.pk]),
            equations: new Map(),
          },
        ],
      ]),
    );
    const panel = mountPanel(index, model, filter);
    expect(panel.find(`[data-testid="math-objectives"] [data-pk="${objective.pk}"]`).exists()).toBe(
      true,
    );
    expect(panel.get('[data-testid="math-reaction-bounds"]').findAll("tbody tr")).toHaveLength(1);
    expect(panel.find('[data-testid="math-user-defined-constraints"]').exists()).toBe(false);
    filter.value = new Map();
    await nextTick();
    expect(panel.find('[data-testid="math-no-filter-results"]').exists()).toBe(true);
    filter.value = null;
    await nextTick();
    expect(panel.find('[data-testid="math-user-defined-constraints"]').exists()).toBe(true);
  });

  it("navigates from a model definition to the main model while preserving report state", async () => {
    const index = new ReportIndex(loadReport("comp_deletion"));
    const other = index.models.find((model) => model.kind === "modelDefinition")!;
    const query = {
      view: "equations",
      entry: "./comp_deletion.xml",
      url: "https://example.org/comp_deletion.xml",
      network: "all",
      q: "cell",
    };
    await router.push({ path: "/report", query: { ...query, model: other.id } });
    const panel = mountPanel(index, other);

    expect(panel.find("[data-testid=equations-view]").exists()).toBe(false);
    const link = panel.get("[data-testid=math-main-model] a");
    const mainPk = index.mainModel!.pk;
    expect(link.text()).toBe(index.mainModel!.id);
    expect(router.resolve(link.attributes("href")!).query).toEqual({ ...query, pk: mainPk });
    await link.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ ...query, pk: mainPk });
  });

  it("limits large FBC term previews in Explore and offers the full terms in context", async () => {
    await router.push("/report");
    const report = loadReport("fbc_constraints_v3");
    const model = report.models![0]!;
    const objective = model.listOfObjectives![0]!;
    const objectiveTerm = objective.listOfFluxObjectives![0]!;
    objective.listOfFluxObjectives = Array.from({ length: 25 }, (_, i) => ({
      ...objectiveTerm,
      pk: `${objectiveTerm.pk}_${i}`,
      coefficient: 1000 + i,
    }));
    const constraint = model.listOfUserDefinedConstraints![0]!;
    const constraintTerm = constraint.listOfUserDefinedConstraintComponents![0]!;
    constraint.listOfUserDefinedConstraintComponents = Array.from({ length: 23 }, (_, i) => ({
      ...constraintTerm,
      pk: `${constraintTerm.pk}_${i}`,
      coefficient: `test_coefficient_${i}`,
    }));
    const panel = mountPanel(new ReportIndex(report));
    const objectiveTerms = () =>
      panel.get("[data-testid=math-objectives] [data-testid=terms]").text();
    const constraintTerms = () =>
      panel.get("[data-testid=math-user-defined-constraints] [data-testid=terms]").text();
    expect(objectiveTerms()).toContain("1019");
    expect(objectiveTerms()).not.toContain("1020");
    expect(constraintTerms()).toContain("test_coefficient_19");
    expect(constraintTerms()).not.toContain("test_coefficient_20");

    const links = panel.findAll("[data-testid=math-more-terms]");
    expect(links.map((link) => link.text())).toEqual(["View 5 more terms", "View 3 more terms"]);
    expect(links.map((link) => link.attributes("data-pk"))).toEqual([objective.pk, constraint.pk]);
    await links[0]!.trigger("click");
    await flushPromises();
    expect(panel.emitted("inspect")).toHaveLength(1);
    expect(router.currentRoute.value.query.pk).toBe(objective.pk);

    await panel.setProps({ embedded: false });
    expect(objectiveTerms()).toContain("1024");
    expect(constraintTerms()).toContain("test_coefficient_22");
    expect(panel.find("[data-testid=math-more-terms]").exists()).toBe(false);
  });

  it("offers the transitions of a qualitative model without presenting an ODE system", async () => {
    await router.push("/report?view=equations");
    const index = new ReportIndex(loadReport("qual_example"));
    const panel = mountPanel(index);

    expect(panel.get("[data-testid=math-no-equations]").text()).toContain("no equations");
    expect(
      panel.findAll("[data-testid=math-transitions] a").map((link) => link.attributes("data-pk")),
    ).toEqual(index.mainModel!.listOfTransitions!.map(({ pk }) => pk));
  });

  it("shows only the matched qualitative transition", async () => {
    await router.push("/report?view=equations");
    const index = new ReportIndex(loadReport("qual_example"));
    const model = index.mainModel!;
    const transitions = model.listOfTransitions!;
    const match = transitions.at(-1)!;
    const filter = shallowRef<ReportFilter | null>(
      new Map([
        [index.location, { rows: new Set([match.pk]), elements: new Set(), equations: new Map() }],
      ]),
    );
    const panel = mountPanel(index, model, filter);
    const links = () => panel.findAll('[data-testid="math-transitions"] a[data-pk]');
    expect(links().map((link) => link.attributes("data-pk"))).toEqual([match.pk]);
    filter.value = null;
    await nextTick();
    expect(links().map((link) => link.attributes("data-pk"))).toEqual(
      transitions.map(({ pk }) => pk),
    );
  });
});
