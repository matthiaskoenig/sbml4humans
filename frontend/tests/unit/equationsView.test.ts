import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { describe, expect, it, vi } from "vitest";
import { computed, h, ref, type Ref } from "vue";

import type { OdeEquation } from "@/api/types";
import EquationBlock from "@/components/equations/EquationBlock.vue";
import EquationsView from "@/components/equations/EquationsView.vue";
import InspectorPanel from "@/components/inspector/InspectorPanel.vue";
import WorkspacePanel from "@/components/layout/WorkspacePanel.vue";
import * as reader from "@/parsing/reader";
import { ReportIndexKey, ValidationIndexKey } from "@/report/context";
import { ReportIndex } from "@/report/index";
import { ReportFilterKey, type ReportFilter } from "@/report/search-state";
import { SimulationKey } from "@/report/simulation";
import { router } from "@/router";

import { loadReport } from "./fixtures";

vi.mock("@/parsing/reader", async (importOriginal) => ({
  ...(await importOriginal<typeof reader>()),
  expandEquations: vi.fn(),
}));

const report = loadReport("repressilator");
const repressilator = new ReportIndex(report);

function mountView(
  index: ReportIndex,
  embedded = false,
  filter?: Ref<ReportFilter | null>,
  valuesByPk?: Ref<Map<string, { time: number; value: number }>>,
  initialEquationValuesByPk = ref(new Map<string, number>()),
  draws: { drawnPks: Ref<ReadonlySet<string>>; drawSeed: Ref<number | undefined> } = {
    drawnPks: ref(new Set<string>()),
    drawSeed: ref(undefined),
  },
) {
  return mount(EquationsView, {
    props: { index, location: "./model.xml", embedded },
    global: {
      plugins: [router, createPinia()],
      provide: {
        [ReportIndexKey as symbol]: ref(index),
        [ReportFilterKey as symbol]: computed(() => filter?.value ?? null),
        ...(valuesByPk
          ? { [SimulationKey as symbol]: { valuesByPk, initialEquationValuesByPk, ...draws } }
          : {}),
      },
    },
  });
}

describe("EquationsView", () => {
  it("shows the sections of the system with their counts", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const wrapper = mountView(repressilator);
    const count = (concept: string) =>
      wrapper.get(`[data-testid=equations-${concept}] [data-testid=equations-count]`).text();
    expect(count("odeSystem")).toBe("6");
    expect(count("reactionRates")).toBe("12");
    expect(count("odeAssignments")).toBe("9");
    // the repressilator has no event, no function definition and no initial value of a formula
    expect(wrapper.find("[data-testid=equations-odeEvents]").exists()).toBe(false);
    expect(wrapper.findAll("[data-testid=equation-row]")).toHaveLength(27);
    expect(wrapper.find("[data-testid=equations-unsupported]").exists()).toBe(false);
    expect(wrapper.find("[data-testid=equations-tabs]").exists()).toBe(true);
    expect(wrapper.find('[data-testid="equations-group"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="equation-options"]').exists()).toBe(true);
    expect(
      wrapper.get<HTMLInputElement>('[data-testid="equation-show-values"]').element.checked,
    ).toBe(true);
    wrapper.unmount();
  });

  it("orders the sections from the definitions to the system", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const index = new ReportIndex({
      ...report,
      odeSystem: {
        ...report.odeSystem!,
        functions: [{ variable: null, lhs: "f(x)", lines: ["x"], origin: "function" }],
        initial: [{ variable: null, lhs: "y", lines: ["1 + 2"], origin: "initial_assignment" }],
      },
    });
    const wrapper = mountView(index);
    const order = wrapper
      .findAll("section[data-testid^=equations-]")
      .map((section) => section.attributes("data-testid"));
    expect(order).toEqual([
      "equations-odeFunctions",
      "equations-odeAssignments",
      "equations-reactionRates",
      "equations-odeSystem",
      "equations-odeInitial",
    ]);
    wrapper.unmount();
  });

  it("shows initial rows after the ODEs and toggles their hints without an expansion plan", async () => {
    await router.push({ path: "/examples/BIOMD0000000012" });
    const px = "BIOMD0000000012/Species:PX";
    const py = "BIOMD0000000012/Species:PY";
    const y = "BIOMD0000000012/Species:Y";
    const cell = "BIOMD0000000012/Compartment:cell";
    const literal: OdeEquation = {
      variable: px,
      lhs: "PX",
      lines: ["25"],
      origin: "initial_value",
    };
    const initial: OdeEquation[] = [
      literal,
      { ...literal, lines: [String.raw`\htmlData{pk=${y}}{Y} + 2`], origin: "initial_assignment" },
      { variable: y, lhs: "Y", lines: ["0"], origin: "initial_value" },
      { variable: cell, lhs: "cell", lines: ["2"], origin: "initial_assignment" },
      { variable: null, lhs: "n", lines: ["4"], origin: "initial_value" },
    ];
    const odeSystem = { ...report.odeSystem!, initial };
    const wrapper = mountView(new ReportIndex({ ...report, odeSystem }), true);
    expect(wrapper.find('[data-testid="equation-options"]').exists()).toBe(true);
    const sections = wrapper.findAll("section[data-testid^=equations-]");
    expect(sections.slice(0, 2).map((section) => section.attributes("data-testid"))).toEqual([
      "equations-odeSystem",
      "equations-odeInitial",
    ]);
    const initialSection = sections[1]!;
    expect(initialSection.findAll('[data-testid="equation-row"]')).toHaveLength(initial.length);
    expect(initialSection.get('[data-testid="equation-lhs"]').text()).toContain("PX(0)");
    const odeSection = sections[0]!;
    expect(odeSection.find('[aria-label="Select PX"]').exists()).toBe(true);
    const hint = (pk: string) =>
      odeSection.get(`[data-equation-of="${pk}"] [data-testid="equation-initial-hint"]`).text();
    expect(hint(px)).toMatch(/t₀\s*:=\s*Y\s*\+\s*2/);
    expect(hint(y)).toMatch(/t₀\s*=\s*0/);
    expect(hint(py)).toMatch(/t₀\s*not specified/);
    const toggle = wrapper.get('button[aria-label="Show initial value hints"]');
    expect(toggle.attributes("aria-pressed")).toBe("true");
    await toggle.trigger("click");
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(odeSection.find('[data-testid="equation-initial-hint"]').exists()).toBe(false);
    expect(initialSection.findAll('[data-testid="equation-row"]')).toHaveLength(initial.length);
    await toggle.trigger("click");
    expect(toggle.attributes("aria-pressed")).toBe("true");
    expect(hint(px)).toContain(":=");
    wrapper.unmount();
  });

  it("updates verified equation values at the playback cursor", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const px = "BIOMD0000000012/Species:PX";
    const beta = "BIOMD0000000012/Parameter:beta";
    const reaction = "BIOMD0000000012/Reaction:Reaction1";
    const unknown = "BIOMD0000000012/Species:unknown";
    const system = report.odeSystem!;
    const index = new ReportIndex({
      ...report,
      odeSystem: {
        ...system,
        odes: [
          ...(system.odes ?? []).map((row) =>
            row.variable === px ? { ...row, origin: "rate_rule" as const } : row,
          ),
          { variable: unknown, lhs: "unknown", lines: ["0"], origin: "reactions" },
        ],
        initial: [{ variable: px, lhs: "PX", lines: ["25"], origin: "initial_value" }],
      },
    });
    const valuesByPk = ref(
      new Map([
        [px, { time: 0.123456789, value: 1.23456789 }],
        [beta, { time: 0.123456789, value: 0.000123456789 }],
        [reaction, { time: 0.123456789, value: -7.654321 }],
        [unknown, { time: 0.123456789, value: 5 }],
      ]),
    );
    const initialValues = ref(new Map([[px, 12.3456]]));
    const wrapper = mountView(index, false, undefined, valuesByPk, initialValues);
    const liveValue = (section: string, pk: string) =>
      wrapper
        .get(`[data-testid="equations-${section}"] [data-equation-of="${pk}"]`)
        .find('[data-testid="equation-live-value"]');
    expect(liveValue("odeSystem", px).text()).toMatch(/PX\s*=\s*1.23/);
    expect(liveValue("odeAssignments", beta).text()).toMatch(/beta\s*=\s*1.23e-4/);
    expect(liveValue("reactionRates", reaction).text()).toMatch(/Reaction1\s*=\s*-7.65/);
    expect(liveValue("odeSystem", unknown).exists()).toBe(false);
    expect(liveValue("odeInitial", px).text()).toMatch(/PX\(0\)\s*=\s*12.35/);
    expect(liveValue("odeSystem", px).attributes("title")).toBe(
      "PX = 1.23456789 at t = 0.123456789",
    );

    valuesByPk.value.set(px, { time: 2.3456789, value: 98.7654321 });
    await wrapper.vm.$nextTick();
    expect(liveValue("odeSystem", px).text()).toMatch(/PX\s*=\s*98.77/);
    expect(liveValue("odeInitial", px).text()).toMatch(/12.35/);
    initialValues.value.set(px, 90);
    await wrapper.vm.$nextTick();
    expect(liveValue("odeInitial", px).text()).toMatch(/90.00/);
    expect(liveValue("odeSystem", px).attributes("title")).toBe("PX = 98.7654321 at t = 2.3456789");
    const odeRow = wrapper.get(`[data-testid="equations-odeSystem"] [data-equation-of="${px}"]`);
    expect(odeRow.find('[data-testid="equation-initial-hint"]').exists()).toBe(false);

    valuesByPk.value.set(px, { time: 3, value: NaN });
    await wrapper.vm.$nextTick();
    expect(liveValue("odeSystem", px).exists()).toBe(false);
    expect(odeRow.find('[data-testid="equation-initial-hint"]').text()).toMatch(/t₀\s*=\s*25/);
    wrapper.unmount();
  });

  it("shows the code of a format in place of the math", async () => {
    await router.push({
      path: "/examples/BIOMD0000000012",
      query: { view: "equations", code: "julia" },
    });
    const wrapper = mountView(repressilator);
    expect(wrapper.find("[data-testid=equations-code]").exists()).toBe(true);
    expect(wrapper.find("[data-testid=equation-row]").exists()).toBe(false);
    expect(wrapper.get("[data-testid=equations-tab-code]").attributes("aria-selected")).toBe(
      "true",
    );
    await wrapper.get("[data-testid=equations-tab-math]").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.code).toBeUndefined();
    expect(wrapper.find("[data-testid=equation-row]").exists()).toBe(true);
    wrapper.unmount();
  });

  it("selects the element of a symbol which is clicked", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const wrapper = mountView(repressilator);
    const symbol = wrapper.get('[data-pk="BIOMD0000000012/Reaction:Reaction4"]');
    await symbol.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBe("BIOMD0000000012/Reaction:Reaction4");
    expect(router.currentRoute.value.query.view).toBe("equations");
    // the row of the equation of the selected element is marked
    const row = wrapper.get('[data-equation-of="BIOMD0000000012/Reaction:Reaction4"]');
    expect(row.classes()).toContain("bg-selected");
    wrapper.unmount();
  });

  it("expands continuous rows without changing selection and restores compact lines", async () => {
    const pk = "BIOMD0000000012/Species:PX";
    await router.push({ path: "/examples/BIOMD0000000012", query: { pk } });
    const base = report.odeSystem!;
    const odes = Array.from({ length: 60 }, (_, position): OdeEquation => ({
      variable: position === 55 ? pk : null,
      lhs: `x_{${position}}`,
      lines: ["0"],
      origin: "reactions",
    }));
    const odeSystem = { ...base, odes, expansionPlan: "bounded AST plan" };
    const wrapper = mountView(new ReportIndex({ ...report, odeSystem }), true);
    await flushPromises();
    const expand = vi.mocked(reader.expandEquations);
    expand.mockReset().mockImplementation(async (_, options) => {
      if (options.section === "reactions") return [{ position: 0, lines: null }];
      return [{ position: 55, lines: options.inlineAssignments ? ["206"] : ["105"] }];
    });
    const ode = wrapper.get('[data-testid="equations-odeSystem"]');
    const rates = wrapper.get('[data-testid="equations-reactionRates"]');
    const rateExpansion = wrapper.get<HTMLInputElement>('[data-testid="equation-expand-odes"]');
    const assignments = wrapper.get<HTMLInputElement>('[data-testid="equation-expand-reactions"]');
    expect(wrapper.get('[data-testid="equation-options"]').attributes("popovertarget")).toBe(
      wrapper.get('[data-testid="equation-options-popover"]').attributes("id"),
    );
    expect(ode.find('[data-testid="equation-expand-odes"]').exists()).toBe(false);
    expect(ode.find('[data-testid="equation-row-options"]').exists()).toBe(true);
    const rhs = () => ode.get(`[data-equation-of="${pk}"] [data-testid="equation-rhs"]`).text();
    expect(rateExpansion.element.checked).toBe(false);
    expect(assignments.element.checked).toBe(false);
    expect(rhs()).toContain("0");
    expect(expand).not.toHaveBeenCalled();

    await rateExpansion.setValue(true);
    await flushPromises();
    expect(expand).toHaveBeenCalledWith(
      "bounded AST plan",
      { section: "odes", start: 48, count: 12, inlineRates: true, inlineAssignments: false },
      expect.any(AbortSignal),
    );
    expect(rhs()).toContain("105");
    expect(ode.get(`[data-equation-of="${pk}"]`).classes()).toContain("bg-selected");

    await assignments.setValue(true);
    await flushPromises();
    expect(rhs()).toContain("206");
    expect(rates.get('[role="status"]').text()).toMatch(/1 equation exceeds the expansion limit/);
    expect(router.currentRoute.value.query.pk).toBe(pk);

    await rateExpansion.setValue(false);
    await flushPromises();
    expect(rhs()).toContain("0");
    expect(ode.find('[data-testid="equation-pagination"]').exists()).toBe(false);
    expect(assignments.element.checked).toBe(true);
    wrapper.unmount();
  });

  it("filters sparse original positions and expands only their distinct source batches", async () => {
    const path = "/examples/BIOMD0000000012";
    const pk = "BIOMD0000000012/Species:PX";
    const original = Array.from({ length: 10 }, (_, i) => 29 + i * 96);
    const last = original.at(-1)!;
    const odes: OdeEquation[] = Array.from({ length: 1000 }, (_, position) => ({
      variable: position === last ? pk : null,
      lhs: `x_{${position}}`,
      lines: ["0"],
      origin: "reactions",
    }));
    const odeSystem = { ...report.odeSystem!, odes, expansionPlan: "sparse AST plan" };
    const index = new ReportIndex({ ...report, odeSystem });
    const filter = ref<ReportFilter | null>(
      new Map([
        [
          index.location,
          {
            elements: new Set(),
            rows: new Set(),
            equations: new Map([["odes", new Set([...original].reverse())]]),
          },
        ],
      ]),
    );
    await router.push({ path, query: { pk } });
    const wrapper = mountView(index, true, filter);
    await flushPromises();
    const expand = vi.mocked(reader.expandEquations);
    expand.mockReset().mockImplementation(async (_, { start }) => [
      { position: start + 5, lines: [String(2005 + start)] },
      { position: start, lines: null },
    ]);
    const group = wrapper.get('[data-testid="equations-odeSystem"]');
    const row = (position: number) => group.get(`[data-equation-location="odes:${position}"]`);
    expect(group.get('[data-testid="equations-count"]').text()).toBe("10 / 1000");
    expect(
      group
        .findAll("[data-equation-location]")
        .map((element) => element.attributes("data-equation-location")),
    ).toEqual(original.map((position) => `odes:${position}`));
    expect(group.find('[data-equation-location="odes:30"]').exists()).toBe(false);
    expect(row(original[0]!).attributes("data-equation-of")).toBeUndefined();
    expect(row(last).classes()).toContain("bg-selected");
    expect(wrapper.find('[data-testid="equations-reactionRates"]').exists()).toBe(false);

    await wrapper.get('[data-testid="equation-expand-odes"]').setValue(true);
    await flushPromises();
    expect(expand.mock.calls.map((call) => call[1])).toEqual(
      original.map((position) => ({
        section: "odes",
        start: position - 5,
        count: 24,
        inlineRates: true,
        inlineAssignments: false,
      })),
    );
    expect(row(original[0]!).get('[data-testid="equation-rhs"]').text()).toContain("2029");
    expect(row(last).get('[data-testid="equation-rhs"]').text()).toContain(String(2000 + last));
    expect(group.find('[role="status"]').exists()).toBe(false);

    filter.value = new Map();
    await flushPromises();
    expect(wrapper.get('[data-testid="equations-no-filter-results"]').text()).toMatch(
      /No equations/,
    );
    expect(wrapper.find('[data-testid="equations-odeSystem"]').exists()).toBe(false);
    filter.value = null;
    await flushPromises();
    const restored = wrapper.get('[data-testid="equations-odeSystem"]');
    expect(restored.get('[data-testid="equations-count"]').text()).toBe("1000");
    expect(restored.get(`[data-equation-location="odes:${last}"]`).classes()).toContain(
      "bg-selected",
    );
    expect(wrapper.find('[data-testid="equations-reactionRates"]').exists()).toBe(true);
    expect(router.currentRoute.value.query.pk).toBe(pk);
    wrapper.unmount();
  });

  it("shares expansion choices between the math and focused inspector headings", async () => {
    const path = "/examples/BIOMD0000000012";
    const pk = "BIOMD0000000012/Species:PX";
    await router.push({ path, query: { pk } });
    const odes: OdeEquation[] = Array.from({ length: 60 }, (_, position) => ({
      variable: position === 55 ? pk : null,
      lhs: `x_{${position}}`,
      lines: ["0"],
      origin: "reactions",
    }));
    const odeSystem = { ...report.odeSystem!, odes, expansionPlan: "shared plan" };
    const index = new ReportIndex({ ...report, odeSystem });
    const expand = vi.mocked(reader.expandEquations);
    expand
      .mockReset()
      .mockImplementation(async (_, options) =>
        options.section === "odes" && options.start === 48
          ? [{ position: 55, lines: [options.inlineAssignments ? "206" : "105"] }]
          : [],
      );
    const wrapper = mount(
      {
        render: () =>
          h("div", [
            h(EquationsView, { index, location: "./model.xml", embedded: true }),
            h(InspectorPanel, { pk }),
          ]),
      },
      {
        global: {
          plugins: [router, createPinia()],
          provide: {
            [ReportIndexKey as symbol]: ref(index),
            [ValidationIndexKey as symbol]: ref(null),
          },
        },
      },
    );
    const math = wrapper.get('[data-testid="equations-view"]');
    const details = wrapper.get('[data-testid="equation-block"]');
    const lower = math.get('[data-testid="equation-options-popover"]');
    const upper = details.get('[data-testid="equation-options-popover"]');
    expect(lower.attributes("id")).not.toBe(upper.attributes("id"));
    const mainRate = lower.get<HTMLInputElement>('[data-testid="equation-expand-odes"]');
    const mainRules = lower.get<HTMLInputElement>('[data-testid="equation-expand-reactions"]');
    const detailRate = upper.get<HTMLInputElement>('[data-testid="equation-expand-odes"]');
    const detailRules = upper.get<HTMLInputElement>('[data-testid="equation-expand-reactions"]');
    const displayed = () =>
      [math, details].map((scope) =>
        scope.get(`[data-equation-of="${pk}"] [data-testid="equation-rhs"]`).text(),
      );

    await detailRate.setValue(true);
    await flushPromises();
    expect(mainRate.element.checked).toBe(true);
    for (const text of displayed()) expect(text).toContain("105");
    expect(expand).toHaveBeenCalledWith(
      "shared plan",
      { section: "odes", start: 48, count: 12, inlineRates: true, inlineAssignments: false },
      expect.any(AbortSignal),
    );
    await mainRules.setValue(true);
    await flushPromises();
    expect(detailRules.element.checked).toBe(true);
    for (const text of displayed()) expect(text).toContain("206");
    await detailRate.setValue(false);
    await flushPromises();
    expect(mainRate.element.checked).toBe(false);
    expect(mainRules.element.checked).toBe(true);
    for (const text of displayed()) expect(text).toContain("0");
    expect(index.odeSystem!.odes![55]!.lines).toEqual(["0"]);
    wrapper.unmount();
  });

  it("explains a report-wide expansion limit in Options", async () => {
    await router.push("/examples/BIOMD0000000012");
    const odeSystem = { ...report.odeSystem!, expansionPlan: null };
    const wrapper = mountView(new ReportIndex({ ...report, odeSystem }));
    const options = wrapper.get('[data-testid="equation-options-popover"]');
    expect(options.text()).toContain("This model exceeds the expansion limit.");
    expect(options.find('[data-testid="equation-show-values"]').exists()).toBe(true);
    expect(options.find('[data-testid^="equation-expand-"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("keeps the complete code tab and offers filtered math", async () => {
    await router.push({
      path: "/examples/BIOMD0000000012",
      query: { view: "equations", code: "python" },
    });
    const wrapper = mountView(repressilator, true, ref<ReportFilter | null>(new Map()));
    const status = wrapper.get('[data-testid="equations-code-filter-status"]');
    expect(status.text()).toContain("Source shown in full");
    expect(wrapper.find('[data-testid="equations-code"]').exists()).toBe(true);
    await status.get("button").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.code).toBeUndefined();
    expect(wrapper.find('[data-testid="equations-no-filter-results"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("switches an embedded export format without leaving the coordinated workspace", async () => {
    const pk = "BIOMD0000000012/Species:PX";
    await router.push({ path: "/examples/BIOMD0000000012", query: { pk } });
    const wrapper = mountView(repressilator, true);
    const group = (name: string) =>
      wrapper.get(`[data-testid="equations-${name}"] [data-testid="equation-group-toggle"]`);
    expect(group("odeSystem").attributes("aria-expanded")).toBe("true");
    expect(group("reactionRates").attributes("aria-expanded")).toBe("true");
    expect(group("odeAssignments").attributes("aria-expanded")).toBe("true");
    const format = wrapper.get("[data-testid=equations-mode]");
    expect(format.attributes("aria-label")).toBe("Equation view");
    await format.setValue("code");
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ pk, code: "python" });
    expect(router.currentRoute.value.query.view).toBeUndefined();
    expect(wrapper.find("[data-testid=equations-code]").exists()).toBe(true);
    await format.setValue("math");
    await flushPromises();
    expect(router.currentRoute.value.query.code).toBeUndefined();
    expect(wrapper.find("[data-testid=equation-row]").exists()).toBe(true);
    wrapper.unmount();
  });

  it("opens and scrolls to a group chosen from the workspace heading", async () => {
    const pk = "BIOMD0000000012/Species:PX";
    await router.push({ path: "/examples/BIOMD0000000012", query: { pk } });
    const panel = mount(WorkspacePanel, {
      props: { name: "equations", title: "Equations", collapsed: true },
      slots: {
        default: () =>
          h(EquationsView, { index: repressilator, location: "./model.xml", embedded: true }),
      },
      global: {
        plugins: [router, createPinia()],
        provide: { [ReportIndexKey as symbol]: ref(repressilator) },
      },
    });
    await flushPromises();
    const heading = panel.get('[data-testid="workspace-navigation-equations"]');
    const view = panel.get('[data-testid="equations-view"]');
    expect(view.find('[data-testid="equations-format"]').exists()).toBe(false);
    expect(heading.find('[data-testid="equations-mode"]').exists()).toBe(true);
    const selector = heading.get<HTMLSelectElement>('[data-testid="equations-group"]');
    expect(selector.get('option[value="assignments"]').text()).toMatch(/assignment rules \(9\)/i);
    const group = view.get('[data-testid="equations-odeAssignments"]');
    const toggle = group.get('[data-testid="equation-group-toggle"]');
    expect(toggle.attributes("aria-expanded")).toBe("true");
    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    const scroll = vi.fn();
    Object.defineProperty(group.get("h3").element, "scrollIntoView", { value: scroll });

    await selector.setValue("assignments");
    await flushPromises();
    expect(panel.emitted("collapse")).toHaveLength(1);
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(group.findAll('[data-testid="equation-row"]')).toHaveLength(9);
    expect(scroll).toHaveBeenCalledWith({ block: "start", inline: "nearest" });
    expect(selector.element.value).toBe("");
    expect(router.currentRoute.value.query.pk).toBe(pk);
    panel.unmount();
  });

  it("opens a collapsed group and reveals the selected equation in the workspace", async () => {
    const path = "/examples/BIOMD0000000012";
    await router.push({ path, query: { view: "equations" } });
    const species = "BIOMD0000000012/Species:PX";
    const parameter = "BIOMD0000000012/Parameter:alpha";
    const odes: OdeEquation[] = Array.from({ length: 60 }, (_, i) => ({
      variable: null,
      lhs: `x_{${i}}`,
      lines: ["0"],
      origin: "reactions",
    }));
    odes[34] = { ...odes[34]!, lines: [`\\htmlData{pk=${parameter}}{\\alpha}`] };
    odes[58] = { ...odes[58]!, variable: species };
    const index = new ReportIndex({ ...report, odeSystem: { odes } });
    const wrapper = mountView(index, true);
    const rows = () => wrapper.findAll("[data-testid=equation-row]");
    const toggle = wrapper.get('[data-testid="equation-group-toggle"]');
    expect(rows()).toHaveLength(60);
    expect(wrapper.find(`[data-equation-of="${species}"]`).exists()).toBe(true);
    expect(toggle.attributes("aria-expanded")).toBe("true");
    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(rows()).toHaveLength(0);

    await router.push({ path, query: { view: "equations", pk: species } });
    await flushPromises();
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(rows()).toHaveLength(60);
    expect(wrapper.get(`[data-equation-of="${species}"]`).classes()).toContain("bg-selected");

    await router.push({ path, query: { view: "equations", pk: parameter } });
    await flushPromises();
    expect(rows()).toHaveLength(60);
    const symbol = wrapper.get(`[data-pk="${parameter}"]`);
    expect(symbol.element.closest("[data-testid=equation-row]")?.classList).toContain(
      "bg-selected",
    );
    wrapper.unmount();
  });

  it("reveals an exact search hit for an anonymous equation in a filtered section", async () => {
    const path = "/examples/BIOMD0000000012";
    const entry = "./model.xml";
    const index = new ReportIndex(
      {
        ...report,
        odeSystem: {
          ...report.odeSystem!,
          functions: Array.from({ length: 60 }, (_, position) => ({
            variable: null,
            lhs: `f_{${position}}(x)`,
            lines: ["x"],
            origin: "function",
          })),
        },
      },
      entry,
    );
    const pk = index.mainModel!.pk;
    await router.push({ path, query: { pk } });
    const filter = ref<ReportFilter | null>(
      new Map([
        [
          entry,
          {
            rows: new Set(),
            elements: new Set(),
            equations: new Map([["functions", new Set([3, 12, 55])]]),
          },
        ],
      ]),
    );
    const wrapper = mountView(index, true, filter);
    const group = wrapper.get('[data-testid="equations-odeFunctions"]');
    const toggle = group.get('[data-testid="equation-group-toggle"]');
    const exactRow = '[data-equation-location="functions:55"]';
    const target = { field: "functions", position: 55, pk, entry } as const;

    expect(toggle.attributes("aria-expanded")).toBe("true");
    await toggle.trigger("click");
    await wrapper.setProps({ searchTarget: { ...target, entry: "./other.xml" } });
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(group.find(exactRow).exists()).toBe(false);

    await wrapper.setProps({ searchTarget: target });
    await flushPromises();
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(group.get(exactRow).classes()).toContain("bg-selected");
    expect(group.findAll('[data-testid="equation-row"]')).toHaveLength(3);

    const species = "BIOMD0000000012/Species:PX";
    filter.value = null;
    await router.push({ path, query: { pk: species } });
    await flushPromises();
    expect(group.get(exactRow).classes()).not.toContain("bg-selected");
    expect(group.findAll('[data-testid="equation-row"]')).toHaveLength(60);
    expect(wrapper.get(`[data-equation-of="${species}"]`).classes()).toContain("bg-selected");
    wrapper.unmount();
  });

  it("names the constructs the system leaves out", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const index = new ReportIndex({
      ...report,
      odeSystem: {
        ...report.odeSystem!,
        unsupported: [{ kind: "algebraic rule", element: null }],
      },
    });
    const wrapper = mountView(index);
    expect(wrapper.get("[data-testid=equations-unsupported]").text()).toContain("algebraic rule");
    wrapper.unmount();
  });

  it("shows the initial values the simulation draws as drawn, not as unsupported", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const [drawn, refused] = report.models![0]!.listOfParameters!.map(({ pk }) => pk);
    const normal = String.raw`\operatorname{normal}\mathopen{}\left(1, 0.1\right)`;
    const index = new ReportIndex({
      ...report,
      odeSystem: {
        ...report.odeSystem!,
        initial: [drawn!, refused!].map((variable) => ({
          variable,
          lhs: variable,
          lines: [normal],
          origin: "initial_assignment" as const,
        })),
        unsupported: [
          { kind: "distrib function", element: drawn },
          { kind: "distrib function", element: refused },
          { kind: "algebraic rule", element: null },
        ],
      },
    });
    const wrapper = mountView(index, false, undefined, ref(new Map()), ref(new Map()), {
      drawnPks: ref(new Set([drawn!])),
      drawSeed: ref(0),
    });
    await flushPromises();
    const items = wrapper.findAll("[data-testid=equations-unsupported] li");
    expect(items.map((item) => item.text().split(" ")[0])).toEqual(["distrib", "algebraic"]);
    expect(items[0]!.html()).toContain(refused);
    expect(wrapper.get(`[data-equation-of="${drawn}"] [data-testid=equation-drawn]`).text()).toBe(
      "drawn (seed 0)",
    );
    expect(
      wrapper.find(`[data-equation-of="${refused}"] [data-testid=equation-drawn]`).exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it("shows the failure to build the system in place of the equations", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: { view: "equations" } });
    const index = new ReportIndex({ ...report, odeSystem: null, odeError: "could not flatten" });
    const wrapper = mountView(index);
    expect(wrapper.get("[data-testid=error-message]").text()).toBe("could not flatten");
    expect(wrapper.find("[data-testid=equation-row]").exists()).toBe(false);
    expect(wrapper.find("[data-testid=equations-tabs]").exists()).toBe(true);
    wrapper.unmount();
  });
});

describe("EquationBlock", () => {
  it("shows the equation of an element and opens it in the view", async () => {
    await router.push({ path: "/examples/BIOMD0000000012", query: {} });
    const wrapper = mount(EquationBlock, {
      props: { pk: "BIOMD0000000012/Species:PX" },
      global: { plugins: [router], provide: { [ReportIndexKey as symbol]: ref(repressilator) } },
    });
    expect(wrapper.findAll("[data-testid=equation-row]")).toHaveLength(1);
    expect(wrapper.text()).toContain("ODE system");
    await wrapper.get("[data-testid=equation-block-show]").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.view).toBe("equations");
    wrapper.unmount();
  });

  it("shows nothing for an element without an equation", async () => {
    const wrapper = mount(EquationBlock, {
      props: { pk: "BIOMD0000000012/Compartment:cell" },
      global: { plugins: [router], provide: { [ReportIndexKey as symbol]: ref(repressilator) } },
    });
    expect(wrapper.find("[data-testid=equation-block]").exists()).toBe(false);
    wrapper.unmount();
  });
});
