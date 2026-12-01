import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import type {
  ElementType,
  Event,
  Parameter,
  Reaction,
  SbmlElement,
  Species,
  Transition,
} from "@/api/types";
import ElementCell from "@/components/report/ElementCell.vue";
import ElementTable from "@/components/report/ElementTable.vue";
import { vTooltip } from "@/directives/tooltip";
import { columnsOf, type ColumnDef } from "@/report/columns";
import { attributeEntry } from "@/report/glossary";
import type * as Glossary from "@/report/glossary";
import { ReportIndexKey, ValidationIndexKey } from "@/report/context";
import { ReportIndex } from "@/report/index";
import { ROW_ISSUE_NAME_LIMIT } from "@/report/validation";
import { ValidationIndex } from "@/report/validationIndex";
import { elementLabel } from "@/report/label";
import { router } from "@/router";
import { SimulationKey } from "@/report/simulation";
import type { SimulationControl } from "@/simulation/types";

import { loadReport, loadValidation, withIssues } from "./fixtures";
import { helpKeyOf } from "./help";
import { summaryOf } from "./summary";

// a field a test below withholds the key of, to pin that the column of a field the glossary
// cannot resolve renders no help button; every field of the report does resolve in fact (the
// glossary check enforces it), so a real column never exercises this, and the mock stands in for
// one which would not. `vi.hoisted` gives the factory of the mock, which is itself hoisted above
// this import, a variable it can read at call time.
const noHelp = vi.hoisted(() => ({ field: null as string | null }));
vi.mock("@/report/glossary", async (importOriginal) => {
  const actual = await importOriginal<typeof Glossary>();
  return {
    ...actual,
    attributeKey: (type: Parameters<typeof actual.attributeKey>[0], field: string) =>
      field === noHelp.field ? undefined : actual.attributeKey(type, field),
  };
});

// jsdom does not implement scrollIntoView.
Element.prototype.scrollIntoView ??= function () {};

/** The row height ElementTable pins a windowed row to. */
const ROW_HEIGHT = 36;

const index = new ReportIndex(loadReport("repressilator"));
const species = index.byType("BIOMD0000000012").get("Species") as Species[];
const cellCycle = new ReportIndex(loadReport("cell_cycle"));

let wrapper: ReturnType<typeof mount> | null = null;

function mountTable(
  rows: SbmlElement[],
  type: ElementType = "Species",
  reportIndex: ReportIndex = index,
  validation: ValidationIndex | null = null,
  options: { compact?: boolean; followSelection?: boolean } = {},
) {
  wrapper = mount(ElementTable, {
    props: { type, model: reportIndex.mainModel!.id!, rows, ...options },
    attachTo: document.body,
    global: {
      plugins: [router],
      directives: { tooltip: vTooltip },
      provide: {
        [ReportIndexKey as symbol]: ref(reportIndex),
        [ValidationIndexKey as symbol]: ref(validation),
      },
    },
  });
  return wrapper;
}

const header = (table: ReturnType<typeof mount>, title: string) =>
  table.findAll("thead th").find((th) => th.text() === title)!;
const ids = (table: ReturnType<typeof mount>) =>
  table.findAll("tbody tr[data-pk]").map((row) => row.find("td").text());
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
/** Dispatches a keydown that bubbles, so the default prevention of the row is observable. */
function pressKey(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

describe("ElementTable", () => {
  it("renders a row per element with the id, a compartment link and marks", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    expect(table.attributes("data-testid")).toBe("table-Species");
    const rows = table.findAll("tbody tr[data-pk]");
    expect(rows).toHaveLength(species.length);
    expect(rows[0]!.attributes("data-pk")).toBe(species[0]!.pk);
    expect(rows[0]!.text()).toContain(species[0]!.id);
    const link = rows[0]!.find("[data-testid=element-link]");
    expect(link.exists()).toBe(true);
    expect(link.text()).toBe(species[0]!.compartment);
    expect(table.findAll("thead th").map((th) => th.text())).toContain("compartment");
  });

  it("keeps authored defaults separate from experimental inputs and calculated values", async () => {
    await router.push("/examples/BIOMD0000000012");
    const model = index.mainModel!.id!;
    const parameters = index.byType(model).get("Parameter") as Parameter[];
    const rows = [
      { ...parameters[0]!, value: 12 },
      { ...parameters[1]!, value: 42 },
    ];
    const controlsByPk = ref(
      new Map<string, SimulationControl>(
        rows.map((row, i) => [
          row.pk,
          {
            id: row.id!,
            label: row.id!,
            value: i === 0 ? row.value : null,
            editable: i === 0,
            kind: "parameter",
          },
        ]),
      ),
    );
    const simulation = {
      opened: ref(true),
      controlsByPk,
      seriesByPk: ref(new Map()),
      overrides: ref({}),
      scanProgress: ref(null),
      valuesByPk: ref(new Map([[rows[1]!.pk, { value: 21, time: 0 }]])),
      initialValuesByPk: ref(new Map()),
      defaultValuesByPk: ref(new Map()),
    };
    const table = (wrapper = mount(ElementTable, {
      props: { type: "Parameter", model, rows, compact: true },
      global: {
        plugins: [router],
        directives: { tooltip: vTooltip },
        provide: {
          [ReportIndexKey as symbol]: ref(index),
          [ValidationIndexKey as symbol]: ref(null),
          [SimulationKey as symbol]: simulation,
        },
      },
    }));
    const valueColumn = table
      .findAll("thead th")
      .findIndex((th) => th.attributes("aria-label") === "value");
    const body = table.findAll("tbody tr[data-pk]");
    expect(body[0]!.get<HTMLInputElement>('[data-testid="simulation-input"]').element.value).toBe(
      "12",
    );
    expect(body[0]!.findAll("td")[valueColumn]!.text()).toBe("12");
    expect(body[1]!.findAll("td")[valueColumn]!.text()).toBe("42");
    expect(body[1]!.get('[data-testid="simulation-computed-value"]').text()).toBe("21");
    expect(body[1]!.find('[data-testid="simulation-scan-open"]').exists()).toBe(false);

    controlsByPk.value.set(rows[1]!.pk, {
      ...controlsByPk.value.get(rows[1]!.pk)!,
      editable: true,
      value: 42,
    });
    await table.vm.$nextTick();
    expect(table.find('th[aria-label="value"]').exists()).toBe(true);
    expect(table.findAll('[data-testid="simulation-input"]')).toHaveLength(2);

    const inputHeader = table.get('th[aria-label="Simulation input"]');
    await inputHeader.get('[data-testid="sort-button"]').trigger("click");
    expect(inputHeader.attributes("aria-sort")).toBe("ascending");
    expect(table.findAll("tbody tr[data-pk]").map((row) => row.attributes("data-pk"))).toEqual(
      rows.map((row) => row.pk),
    );
    simulation.overrides.value = { [rows[0]!.id!]: 100 };
    await table.vm.$nextTick();
    expect(table.findAll("tbody tr[data-pk]").map((row) => row.attributes("data-pk"))).toEqual(
      [...rows].reverse().map((row) => row.pk),
    );
  });

  it("explains the attribute of every column from its header, without sorting the table", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    // every column of the table is an attribute of the glossary, the two the report starts with
    // (`id` and `name`) the ones every element carries
    const keys = table
      .findAll("thead th")
      .map((th) => helpKeyOf(th.get("[data-testid=help-button]").attributes("href")));
    expect(keys.slice(0, 2)).toEqual(["types/Species/id", "types/SBase/name"]);
    expect(keys).toContain("types/Species/initialAmount");

    const help = header(table, "id").get("[data-testid=help-button]");
    expect(help.attributes("aria-label")).toBe(`explain ${attributeEntry("Species", "id")!.label}`);

    const before = ids(table);
    help.element.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await help.trigger("click", { button: 0 });
    await flushPromises();
    expect(router.currentRoute.value.query.help).toBe("types/Species/id");
    expect(header(table, "id").attributes("aria-sort")).toBe("none");
    expect(ids(table)).toEqual(before);
  });

  it("renders no help button for a column the glossary gives no key to", async () => {
    noHelp.field = "id";
    try {
      await router.push("/examples/BIOMD0000000012");
      const table = mountTable(species);
      const idHeader = header(table, "id");
      expect(idHeader.find("[data-testid=help-button]").exists()).toBe(false);
      // the column still sorts: the missing key withholds the help alone
      expect(idHeader.find("[data-testid=sort-button]").exists()).toBe(true);
    } finally {
      noHelp.field = null;
    }
  });

  it("sorts without opening the dialog when the header itself is clicked", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    await header(table, "id").get("[data-testid=sort-button]").trigger("click");
    await flushPromises();
    expect(header(table, "id").attributes("aria-sort")).toBe("ascending");
    expect(router.currentRoute.value.query.help).toBeUndefined();
  });

  it("shows the summary of the column's attribute as the tooltip of its header", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    await header(table, "id").get("[data-testid=sort-button]").trigger("mouseenter");
    expect(document.getElementById("app-tooltip")?.textContent).toBe(
      summaryOf(attributeEntry("Species", "id"), "Species.id"),
    );
  });

  it("wraps compact headers and preserves their full labels, meaning and sorting", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species, "Species", index, null, { compact: true });
    const column = table.get('th[aria-label="initialAmount"]');
    const sort = column.get('[data-testid="sort-button"]');
    expect(sort.text()).toContain("initial amount");
    expect(sort.attributes("aria-label")).toBe("initialAmount");
    expect(helpKeyOf(column.get('[data-testid="help-button"]').attributes("href"))).toBe(
      "types/Species/initialAmount",
    );
    await sort.trigger("mouseenter");
    expect(document.getElementById("app-tooltip")?.textContent).toContain("initialAmount");
    expect(document.getElementById("app-tooltip")?.textContent).toContain(
      summaryOf(attributeEntry("Species", "initialAmount"), "Species.initialAmount"),
    );
    await sort.trigger("click");
    expect(column.attributes("aria-sort")).toBe("ascending");
  });

  it("heads the function terms of a transition with the summary of the list", async () => {
    // the cell shows the terms themselves, so the header says what the glossary says of the list
    const qual = new ReportIndex(loadReport("qual_example"));
    await router.push("/examples/qual_example");
    wrapper = mount(ElementTable, {
      props: {
        type: "Transition",
        model: "qual_example",
        rows: qual.byType("qual_example").get("Transition")!,
      },
      attachTo: document.body,
      global: {
        plugins: [router],
        directives: { tooltip: vTooltip },
        provide: {
          [ReportIndexKey as symbol]: ref(qual),
          [ValidationIndexKey as symbol]: ref(null),
        },
      },
    });
    const terms = header(wrapper, "listOfFunctionTerms");
    // a rule has no order to sort the rows by
    expect(terms.find("[data-testid=sort-button]").exists()).toBe(false);
    await terms.get("span.flex").trigger("mouseenter");
    expect(document.getElementById("app-tooltip")?.textContent).toBe(
      attributeEntry("Transition", "listOfFunctionTerms")!.summary,
    );
    expect(wrapper.findAll("[data-testid=transition-terms]")).toHaveLength(2);
  });

  it("sorts by a click on the header and toggles the order", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    expect(ids(table)).toEqual(["PX", "PY", "PZ", "X", "Y", "Z"]);
    expect(header(table, "id").attributes("aria-sort")).toBe("none");

    await header(table, "id").get("[data-testid=sort-button]").trigger("click");
    expect(header(table, "id").attributes("aria-sort")).toBe("ascending");
    expect(ids(table)).toEqual(["PX", "PY", "PZ", "X", "Y", "Z"]);

    await header(table, "id").get("[data-testid=sort-button]").trigger("click");
    expect(header(table, "id").attributes("aria-sort")).toBe("descending");
    expect(ids(table)).toEqual(["Z", "Y", "X", "PZ", "PY", "PX"]);

    // another column starts ascending, equal values keep the order of the report
    await header(table, "initialAmount").get("[data-testid=sort-button]").trigger("click");
    expect(header(table, "id").attributes("aria-sort")).toBe("none");
    expect(header(table, "initialAmount").attributes("aria-sort")).toBe("ascending");
    expect(ids(table)).toEqual(["PX", "PY", "PZ", "X", "Z", "Y"]);
  });

  it("sorts a row without an identifier by the name the report gives it", async () => {
    await router.push("/examples/BIOMD0000000012");
    const rules = index.byType("BIOMD0000000012").get("AssignmentRule")!;
    wrapper = mount(ElementTable, {
      props: { type: "AssignmentRule", model: "BIOMD0000000012", rows: rules },
      attachTo: document.body,
      global: {
        plugins: [router],
        directives: { tooltip: vTooltip },
        provide: {
          [ReportIndexKey as symbol]: ref(index),
          [ValidationIndexKey as symbol]: ref(null),
        },
      },
    });
    const names = rules.map((rule) => elementLabel(index, rule.pk)!);
    await header(wrapper, "id").get("[data-testid=sort-button]").trigger("click");
    expect(ids(wrapper)).toEqual(
      [...names].sort(new Intl.Collator(undefined, { numeric: true }).compare),
    );
    expect(ids(wrapper)[0]).not.toBe(ids(wrapper)[ids(wrapper).length - 1]);
  });

  it("sorts new rows with the current sort", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species.slice(0, 4));
    await header(table, "id").get("[data-testid=sort-button]").trigger("click");
    await header(table, "id").get("[data-testid=sort-button]").trigger("click");
    expect(ids(table)).toEqual(["X", "PZ", "PY", "PX"]);

    // a search or a type toggle passes new rows
    await table.setProps({ rows: species });
    expect(header(table, "id").attributes("aria-sort")).toBe("descending");
    expect(ids(table)).toEqual(["Z", "Y", "X", "PZ", "PY", "PX"]);
  });

  it("has no sort for the units columns", async () => {
    await router.push("/examples/BIOMD0000000012");
    const derived = header(mountTable(species), "derived units");
    expect(derived.find("[data-testid=sort-button]").exists()).toBe(false);
    expect(derived.attributes("aria-sort")).toBeUndefined();
  });

  it("shows the summary as the tooltip of a non sortable header too", async () => {
    await router.push("/examples/BIOMD0000000012");
    const derived = header(mountTable(species), "derived units");
    // the non sortable header has no button, the tooltip sits on the plain span instead
    expect(derived.find("[data-testid=sort-button]").exists()).toBe(false);
    await derived.get("span").trigger("mouseenter");
    expect(document.getElementById("app-tooltip")?.textContent).toBe(
      summaryOf(attributeEntry("Species", "derivedUnits"), "Species.derivedUnits"),
    );
  });

  it("selects a row by a click and clears the selection by a second click", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    await table.findAll("tbody tr[data-pk]")[1]!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBe(species[1]!.pk);
    const selected = table.findAll("tbody tr[data-pk]")[1]!;
    expect(selected.attributes("aria-selected")).toBe("true");
    expect(selected.classes()).toContain("bg-selected");

    await selected.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBeUndefined();
    expect(table.findAll("tbody tr[data-pk]")[1]!.attributes("aria-selected")).toBe("false");
  });

  it("follows a link in a cell without selecting the row", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    const link = table.findAll("tbody tr[data-pk]")[0]!.get("[data-testid=element-link]");
    await link.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBe(link.attributes("data-pk"));
    expect(router.currentRoute.value.query.pk).not.toBe(species[0]!.pk);
  });

  it("moves the focus with the arrow keys and selects with Enter", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    const rows = table.findAll("tbody tr[data-pk]");
    expect(rows.map((row) => row.attributes("tabindex"))).toEqual([
      "0",
      "-1",
      "-1",
      "-1",
      "-1",
      "-1",
    ]);
    (rows[0]!.element as HTMLElement).focus();
    await rows[0]!.trigger("keydown", { key: "ArrowDown" });
    await flushPromises();
    expect(document.activeElement).toBe(table.findAll("tbody tr[data-pk]")[1]!.element);
    await table.findAll("tbody tr[data-pk]")[1]!.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBe(species[1]!.pk);
    expect(table.findAll("tbody tr[data-pk]")[1]!.attributes("tabindex")).toBe("0");
  });

  it("toggles the selection with Space", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    const row = () => table.findAll("tbody tr[data-pk]")[2]!;
    const space = pressKey(row().element, " ");
    expect(space.defaultPrevented).toBe(true);
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBe(species[2]!.pk);
    expect(row().attributes("aria-selected")).toBe("true");

    pressKey(row().element, " ");
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBeUndefined();
    expect(row().attributes("aria-selected")).toBe("false");
  });

  it("clears the selection with Enter on the selected row", async () => {
    await router.push(`/examples/BIOMD0000000012?pk=${encodeURIComponent(species[3]!.pk)}`);
    const table = mountTable(species);
    const row = () => table.findAll("tbody tr[data-pk]")[3]!;
    expect(row().attributes("aria-selected")).toBe("true");
    pressKey(row().element, "Enter");
    await flushPromises();
    expect(router.currentRoute.value.query.pk).toBeUndefined();
    expect(row().attributes("aria-selected")).toBe("false");
  });

  it("leaves the keys on a link in a row to the link", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    const link = table.findAll("tbody tr[data-pk]")[0]!.get("[data-testid=element-link]");
    const enter = pressKey(link.element, "Enter");
    await flushPromises();
    expect(enter.defaultPrevented).toBe(false);
    expect(router.currentRoute.value.query.pk).toBeUndefined();
    expect(table.findAll("tbody tr[data-pk]")[0]!.attributes("aria-selected")).toBe("false");
  });
});

describe("ElementTable windowing", () => {
  /** More rows than the threshold of 200, with a pk of their own. */
  const many = Array.from({ length: 1000 }, (_, i) => ({ ...species[0]!, pk: `virtual:${i}` }));

  it("renders only the rows in view of a table above 200 rows", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(many);
    expect((table.element as HTMLElement).style.height).toBe(`${ROW_HEIGHT * 15}px`);
    const rows = table.findAll("tbody tr[data-pk]");
    expect(rows).toHaveLength(20);
    expect(rows[0]!.attributes("data-pk")).toBe("virtual:0");
    expect(table.find("[data-testid=spacer-before]").exists()).toBe(false);
    expect((table.get("[data-testid=spacer-after] td").element as HTMLElement).style.height).toBe(
      `${980 * ROW_HEIGHT}px`,
    );
    expect(table.findAll("[data-testid=virtual-cell]").length).toBeGreaterThan(0);
  });

  it("renders the rows of the scroll position", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(many);
    (table.element as HTMLElement).scrollTop = ROW_HEIGHT * 500;
    await table.trigger("scroll");
    await nextFrame();
    await flushPromises();
    const rows = table.findAll("tbody tr[data-pk]");
    expect(rows[0]!.attributes("data-pk")).toBe("virtual:495");
    expect(rows).toHaveLength(25);
    expect((table.get("[data-testid=spacer-before] td").element as HTMLElement).style.height).toBe(
      `${495 * ROW_HEIGHT}px`,
    );
    expect((table.get("[data-testid=spacer-after] td").element as HTMLElement).style.height).toBe(
      `${480 * ROW_HEIGHT}px`,
    );
  });

  it("uses the compact row height when revealing a selection beyond the rendered window", async () => {
    const path = "/examples/BIOMD0000000012";
    await router.push(path);
    const table = mountTable(many, "Species", index, null, {
      compact: true,
      followSelection: true,
    });
    const rowHeight = 28;
    const scroller = table.element as HTMLElement;
    expect(scroller.style.height).toBe(`${15 * rowHeight}px`);
    expect(table.get<HTMLElement>('[data-testid="virtual-cell"]').element.style.height).toBe(
      `${rowHeight - 1}px`,
    );

    const pk = "virtual:750";
    expect(table.find(`[data-pk="${pk}"]`).exists()).toBe(false);
    await router.push({ path, query: { pk } });
    await flushPromises();
    expect(scroller.scrollTop).toBe((751 - 15) * rowHeight);
    expect(table.get(`[data-pk="${pk}"]`).attributes("aria-selected")).toBe("true");
  });

  it("reveals a nested selection's owning row without moving focus", async () => {
    const path = "/examples/BIOMD0000000012";
    await router.push(path);
    const reactions = index.byType("BIOMD0000000012").get("Reaction") as Reaction[];
    const reaction = reactions.find((row) => row.kineticLaw)!;
    const rows = Array.from({ length: 300 }, (_, i) => ({ ...reaction, pk: `virtual:${i}` }));
    rows[230] = reaction;
    const table = mountTable(rows, "Reaction", index, null, { followSelection: true });
    const selector = `[data-pk="${reaction.pk}"]`;
    expect(table.find(selector).exists()).toBe(false);
    const sort = table.get("[data-testid=sort-button]").element as HTMLElement;
    sort.focus();

    await router.push({ path, query: { pk: reaction.kineticLaw!.pk } });
    await flushPromises();
    expect(table.get(selector).attributes("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(sort);
  });

  it("renders a short table without windowing and with natural rows", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(species);
    expect((table.element as HTMLElement).style.height).toBe("");
    expect(table.find("[data-testid=virtual-cell]").exists()).toBe(false);
    expect(table.find("[data-testid=spacer-after]").exists()).toBe(false);
    expect(table.findAll("tbody tr[data-pk]")).toHaveLength(species.length);
  });

  it("scrolls the viewport when the arrow keys move the focus outside it", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(many);
    (table.element as HTMLElement).scrollTop = ROW_HEIGHT * 500;
    await table.trigger("scroll");
    await nextFrame();
    await flushPromises();

    // the first rendered row (virtual:495) is above the viewport (which starts at
    // virtual:500); ArrowUp moves to virtual:494, further above the render window too
    const first = table.findAll("tbody tr[data-pk]")[0]!;
    expect(first.attributes("data-pk")).toBe("virtual:495");
    await first.trigger("keydown", { key: "ArrowUp" });
    await flushPromises();
    expect(document.activeElement).toBe(table.get('[data-pk="virtual:494"]').element);
    expect((table.element as HTMLElement).scrollTop).toBe(494 * ROW_HEIGHT);

    // ArrowDown from the last rendered row moves past the render window's far edge too
    const last = table.findAll("tbody tr[data-pk]").at(-1)!;
    await last.trigger("keydown", { key: "ArrowDown" });
    await flushPromises();
    const lastIndex = Number(last.attributes("data-pk")!.split(":")[1]) + 1;
    expect(document.activeElement).toBe(table.get(`[data-pk="virtual:${lastIndex}"]`).element);
    expect((table.element as HTMLElement).scrollTop).toBe(500 * ROW_HEIGHT);
  });

  it("gives the roving tabindex to the first row of the viewport, not the overscan above it", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(many);
    (table.element as HTMLElement).scrollTop = ROW_HEIGHT * 500;
    await table.trigger("scroll");
    await nextFrame();
    await flushPromises();
    const rows = table.findAll("tbody tr[data-pk]");
    expect(rows[0]!.attributes("data-pk")).toBe("virtual:495");
    const tabbable = rows.filter((row) => row.attributes("tabindex") === "0");
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]!.attributes("data-pk")).toBe("virtual:500");
  });

  it("resyncs the scroll position once the table returns to windowing after a short spell", async () => {
    await router.push("/examples/BIOMD0000000012");
    const table = mountTable(many);
    (table.element as HTMLElement).scrollTop = ROW_HEIGHT * 500;
    await table.trigger("scroll");
    await nextFrame();
    await flushPromises();

    // a search that thins the rows below the threshold, then the browser resets the
    // scroll of the now unscrollable table
    await table.setProps({ rows: species });
    (table.element as HTMLElement).scrollTop = 0;
    await table.trigger("scroll");
    await nextFrame();
    await flushPromises();

    // clearing the search brings the rows back above the threshold
    await table.setProps({ rows: many });
    await flushPromises();
    const rows = table.findAll("tbody tr[data-pk]");
    expect(rows[0]!.attributes("data-pk")).toBe("virtual:0");
    expect(table.find("[data-testid=spacer-before]").exists()).toBe(false);
  });
});

describe("ElementTable of a document with issues", () => {
  const report = new ReportIndex(loadReport("validation"));
  const validation = new ValidationIndex(report, loadValidation("validation"));
  const modelId = report.mainModel!.id!;
  const rowOf = (table: ReturnType<typeof mount>, pk: string) =>
    table.get(`tbody tr[data-pk="${pk}"]`);

  it("marks the id of a row with an issue by its worst severity, the issues in its tooltip", async () => {
    await router.push({ path: "/report", query: {} });
    const parameters = report.byType(modelId).get("Parameter")!;
    const k1 = parameters.find((parameter) => parameter.id === "k1")!;
    const table = mountTable(parameters, "Parameter", report, validation);
    const issue = rowOf(table, k1.pk).find("[data-testid=row-issue]");
    expect(issue.exists()).toBe(true);
    expect(issue.find("[data-testid=severity-warning]").exists()).toBe(true);
    await issue.trigger("mouseenter");
    expect(document.getElementById("app-tooltip")?.textContent).toContain("10703");
  });

  it("marks the row of a reaction by the issue of its kinetic law, named in the tooltip", async () => {
    await router.push({ path: "/report", query: {} });
    const reactions = report.byType(modelId).get("Reaction")!;
    const r1 = reactions.find((reaction) => reaction.id === "R1")! as Reaction;
    const table = mountTable(reactions, "Reaction", report, validation);
    const issue = rowOf(table, r1.pk).find("[data-testid=row-issue]");
    expect(issue.find("[data-testid=severity-warning]").exists()).toBe(true);
    await issue.trigger("mouseenter");
    const label = elementLabel(report, r1.kineticLaw!.pk);
    expect(document.getElementById("app-tooltip")?.textContent).toContain(`${label}: 99505`);
  });

  it("lists a held error before the warnings of the row itself in the tooltip", async () => {
    await router.push({ path: "/report", query: {} });
    const r1 = report.mainModel!.listOfReactions!.find((r) => r.id === "R1")! as Reaction;
    const held = new ValidationIndex(
      report,
      withIssues([
        { pk: r1.pk, severity: "warning", rule: 10501 },
        { pk: r1.kineticLaw!.pk, severity: "error", rule: 99505 },
      ]),
    );
    const reactions = report.byType(modelId).get("Reaction")!;
    const table = mountTable(reactions, "Reaction", report, held);
    const issue = rowOf(table, r1.pk).get("[data-testid=row-issue]");
    expect(issue.find("[data-testid=severity-error]").exists()).toBe(true);
    await issue.trigger("mouseenter");
    const tip = document.getElementById("app-tooltip")?.textContent ?? "";
    const label = elementLabel(report, r1.kineticLaw!.pk);
    expect(tip.indexOf(`${label}: 99505`)).toBeGreaterThanOrEqual(0);
    expect(tip.indexOf(`${label}: 99505`)).toBeLessThan(tip.indexOf("10501"));
  });

  it("names the issues of a row in the accessible name of its mark, which is no tab stop", async () => {
    // a reader on the keyboard focuses the row, not the mark, and is read the name of the mark
    await router.push({ path: "/report", query: {} });
    const r1 = report.mainModel!.listOfReactions!.find((r) => r.id === "R1")! as Reaction;
    const held = new ValidationIndex(
      report,
      withIssues([
        { pk: r1.pk, severity: "warning", rule: 10501 },
        { pk: r1.kineticLaw!.pk, severity: "error", rule: 99505 },
      ]),
    );
    const reactions = report.byType(modelId).get("Reaction")!;
    const table = mountTable(reactions, "Reaction", report, held);
    const row = rowOf(table, r1.pk);
    const mark = row.get("[data-testid=row-issue] [role=img]");
    const name = mark.attributes("aria-label") ?? "";
    const label = elementLabel(report, r1.kineticLaw!.pk);
    expect(name).toMatch(/^error: /);
    expect(name).toContain(`${label}: 99505`);
    expect(name).toContain("10501");
    expect(name.indexOf("99505")).toBeLessThan(name.indexOf("10501"));
    expect(row.find("[data-testid=row-issue] [tabindex]").exists()).toBe(false);
    expect(row.get("[data-testid=row-issue]").attributes("tabindex")).toBeUndefined();
  });

  it("caps the accessible name of the mark of a row with many issues, which the tooltip lists all of", async () => {
    await router.push({ path: "/report", query: {} });
    const r1 = report.mainModel!.listOfReactions!.find((r) => r.id === "R1")! as Reaction;
    const many = new ValidationIndex(
      report,
      withIssues(
        Array.from({ length: 14 }, (_, k) => ({
          pk: r1.pk,
          severity: k === 0 ? ("error" as const) : ("warning" as const),
          rule: 10500 + k,
          shortMessage: `message ${k}`,
        })),
      ),
    );
    const reactions = report.byType(modelId).get("Reaction")!;
    const table = mountTable(reactions, "Reaction", report, many);
    const issue = rowOf(table, r1.pk).get("[data-testid=row-issue]");
    const name = issue.get("[role=img]").attributes("aria-label") ?? "";
    expect(ROW_ISSUE_NAME_LIMIT).toBe(3);
    expect(name).toBe(
      "error: 14 issues: 10500 message 0 · 10501 message 1 · 10502 message 2, and 11 more",
    );
    // the tooltip keeps every issue
    await issue.trigger("mouseenter");
    const tip = document.getElementById("app-tooltip")?.textContent ?? "";
    expect(tip).toContain("10513 message 13");
  });

  it("keeps the place of the mark in an unmarked row of a table with issues", async () => {
    // the parameter x has no issue of its own: the slot in front of its type mark lines its id up
    // with the id of k1, which carries the mark
    await router.push({ path: "/report", query: {} });
    const parameters = report.byType(modelId).get("Parameter")!;
    const x = parameters.find((parameter) => parameter.id === "x")!;
    const table = mountTable(parameters, "Parameter", report, validation);
    const row = rowOf(table, x.pk);
    expect(row.find("[data-testid=row-issue]").exists()).toBe(false);
    const slot = row.get("[data-testid=row-issue-slot]");
    expect(slot.attributes("aria-hidden")).toBe("true");
    expect(slot.classes()).toEqual(expect.arrayContaining(["size-3.5", "shrink-0"]));
  });

  it("marks no row and keeps no place for a mark while the validation is pending", () => {
    const parameters = report.byType(modelId).get("Parameter")!;
    const table = mountTable(parameters, "Parameter", report, null);
    expect(table.find("[data-testid=row-issue]").exists()).toBe(false);
    expect(table.find("[data-testid=row-issue-slot]").exists()).toBe(false);
  });

  it("leaves the id of a row without an issue unmarked", async () => {
    await router.push({ path: "/report", query: {} });
    const rows = report.byType(modelId).get("Species")!;
    const a = rows.find((row) => (row as Species).id === "A")!;
    const table = mountTable(rows, "Species", report, validation);
    expect(rowOf(table, a.pk).find("[data-testid=row-issue]").exists()).toBe(false);
    // no species has an issue, so the table keeps its narrow width without the slot
    expect(table.find("[data-testid=row-issue-slot]").exists()).toBe(false);
  });
});

describe("ElementCell", () => {
  const reaction = index.byType("BIOMD0000000012").get("Reaction")![0]! as Reaction;
  const parameter = index.byType("BIOMD0000000012").get("Parameter")![0]! as Parameter;
  const units: ColumnDef = { field: "derivedUnits", header: "derived units", kind: "units" };

  function mountCell(row: SbmlElement, column: ColumnDef, reportIndex: ReportIndex = index) {
    return mount(ElementCell, {
      props: { row, column },
      global: {
        plugins: [router],
        directives: { tooltip: vTooltip },
        provide: {
          [ReportIndexKey as symbol]: ref(reportIndex),
          [ValidationIndexKey as symbol]: ref(null),
        },
      },
    });
  }

  const idColumn = columnsOf("Species")[0]!;

  it("renders the type mark of the row before the id", () => {
    const wrapper = mountCell(species[0]!, idColumn);
    const mark = wrapper.get("[data-testid=type-mark]");
    expect(mark.attributes("aria-label")).toBe("Species");
    // the mark carries no text of its own, the cell still reads as the identifier alone
    expect(wrapper.text()).toBe(species[0]!.id);
    expect(wrapper.get("span.font-mono").text()).toBe(species[0]!.id);
  });

  it("keeps the type mark on a row without an identifier", () => {
    const wrapper = mountCell({ ...species[0]!, id: null }, idColumn);
    expect(wrapper.get("[data-testid=type-mark]").attributes("aria-label")).toBe("Species");
  });

  it("names a row without an identifier by the name the report gives it, set apart from an id", () => {
    // the rules of a Level 2 model carry no id; the report names them by the variable they set,
    // which is what the inspector and every link call them
    const rules = index.byType("BIOMD0000000012").get("AssignmentRule")!;
    const rule = rules[0]!;
    expect(rule.id).toBeNull();
    const wrapper = mountCell(rule, columnsOf("AssignmentRule")[0]!);
    const name = wrapper.get("[data-testid=report-name]");
    expect(name.text()).toBe(elementLabel(index, rule.pk));
    expect(name.text()).toBe("t_ave");
    expect(name.classes()).not.toContain("italic");
    // an id the file writes is shown as it is
    expect(mountCell(species[0]!, idColumn).find("[data-testid=report-name]").exists()).toBe(false);
  });

  it("renders the flux objectives of an objective as the sum of its terms", () => {
    // the column counted the terms, under a header which promises them
    const bounds = new ReportIndex(loadReport("fbc_bounds_v1"));
    const constraints = new ReportIndex(loadReport("fbc_constraints_v3"));
    const column = columnsOf("Objective").find((c) => c.header === "listOfFluxObjectives")!;
    const objective = (reportIndex: ReportIndex, id: string) =>
      reportIndex.mainModel!.listOfObjectives!.find((o) => o.id === id)!;

    const linear = mountCell(objective(bounds, "glc_min"), column, bounds);
    expect(linear.get("[data-testid=terms]").text()).toBe("-1 × EX_glc");
    expect(linear.get("[data-testid=element-link]").attributes("data-pk")).toBe(
      "fbc_bounds_v1/Reaction:EX_glc",
    );
    // a mixed quadratic term multiplies two fluxes (fbc Version 3 §3.7)
    const mixed = mountCell(objective(constraints, "uptake_min"), column, constraints);
    expect(mixed.get("[data-testid=terms]").text()).toBe("4 × v1 × v2");
    expect(mixed.findAll("[data-testid=element-link]").map((l) => l.attributes("data-pk"))).toEqual(
      ["fbc_constraints_v3/Reaction:v1", "fbc_constraints_v3/Reaction:v2"],
    );
    const fbcExample = new ReportIndex(loadReport("fbc_example"));
    const sum = mountCell(objective(fbcExample, "biomass_max"), column, fbcExample);
    expect(sum.get("[data-testid=terms]").text()).toBe("1 × v1 + 1 × v2 + 1 × v3 + 1 × v4");
    // a list of terms has no order to sort the rows by
    expect(column.kind).toBe("terms");
  });

  it("renders the function terms of a transition as the rule they are", () => {
    const qual = new ReportIndex(loadReport("qual_example"));
    const column = columnsOf("Transition").find((c) => c.header === "listOfFunctionTerms")!;
    const transitions = qual.byType("qual_example").get("Transition")! as Transition[];
    const gene = transitions.find((transition) => transition.id === "tr_G")!;
    const cell = mountCell(gene, column, qual);
    // every function term with its math, in the order of the file, and the default term last
    const levels = cell.findAll("[data-testid=result-level]").map((level) => level.text());
    expect(levels).toEqual(["1", "1", "0"]);
    expect(cell.findAll("[data-testid=math]")).toHaveLength(2);
    const text = cell.get("[data-testid=transition-terms]").text();
    expect(text.match(/ if /g)).toHaveLength(2);
    expect(text.endsWith("0 otherwise")).toBe(true);
    // a transition without a term shows the placeholder, and one with the default term alone
    // shows that term
    const empty = { ...gene, listOfFunctionTerms: [], defaultTerm: null };
    expect(mountCell(empty, column, qual).text()).toBe("∅");
    const fallback = mountCell({ ...gene, listOfFunctionTerms: [] }, column, qual);
    expect(fallback.get("[data-testid=transition-terms]").text()).toBe("0 otherwise");
  });

  it("renders the components of a user defined constraint as the sum they weigh", () => {
    const constraints = new ReportIndex(loadReport("fbc_constraints_v3"));
    const column = columnsOf("UserDefinedConstraint").find(
      (c) => c.header === "listOfUserDefinedConstraintComponents",
    )!;
    const constraint = (id: string) =>
      constraints.mainModel!.listOfUserDefinedConstraints!.find((c) => c.id === id)!;
    const ratio = mountCell(constraint("ratio"), column, constraints);
    expect(ratio.get("[data-testid=terms]").text()).toBe("c_two × v1 + c_one × v2");
    expect(ratio.findAll("[data-testid=element-link]").map((l) => l.attributes("data-pk"))).toEqual(
      [
        "fbc_constraints_v3/Parameter:c_two",
        "fbc_constraints_v3/Reaction:v1",
        "fbc_constraints_v3/Parameter:c_one",
        "fbc_constraints_v3/Reaction:v2",
      ],
    );
    expect(mountCell(constraint("budget"), column, constraints).text()).toBe(
      "c_one × v2 × maintenance",
    );
  });

  it("links every deletion of a submodel", () => {
    const deletion = new ReportIndex(loadReport("comp_deletion"));
    const column = columnsOf("Submodel").find((c) => c.header === "listOfDeletions")!;
    const submodel = (id: string) => deletion.mainModel!.listOfSubmodels!.find((s) => s.id === id)!;
    const links = mountCell(submodel("cell1"), column, deletion).findAll(
      "[data-testid=element-link]",
    );
    expect(links.map((l) => l.text())).toEqual(["del_k", "del_sink"]);
    expect(mountCell(submodel("cell2"), column, deletion).text()).toBe("∅");
  });

  it("renders every assignment of an event as its variable and its formula", () => {
    const division = (cellCycle.byType("BIOMD0000000007").get("Event") as Event[]).find(
      (event) => event.id === "Division",
    )!;
    const assignments = division.listOfEventAssignments!;
    expect(assignments).toHaveLength(2);
    const column = columnsOf("Event").find((c) => c.header === "listOfEventAssignments")!;
    const wrapper = mountCell(division, column, cellCycle);

    const links = wrapper.findAll("[data-testid=element-link]");
    expect(links.map((link) => link.text())).toEqual(["kp", "Mass"]);
    // the variable is resolved through the "variable" edge of the assignment, not built from
    // its id: the assignment of "kp" points at the parameter of that id
    expect(links.map((link) => link.attributes("data-pk"))).toEqual([
      "BIOMD0000000007/Parameter:kp",
      "BIOMD0000000007/Parameter:Mass",
    ]);

    // the formula of every assignment is typeset next to its variable. KaTeX lays a fraction
    // out with the denominator first in the text flow and separates the two with a zero width
    // space, so "Mass / 2" reads as "2Mass" here.
    const maths = wrapper.findAll("[data-testid=math]");
    expect(maths.map((math) => math.text().replaceAll("​", ""))).toEqual(["2⋅kp", "2Mass"]);

    // one line: the assignments follow each other separated by a comma and a space
    expect(wrapper.text()).toBe("kp = 2⋅kp, Mass = 2Mass​");
  });

  it("shows the placeholder for an event without assignments", () => {
    const start = (cellCycle.byType("BIOMD0000000007").get("Event") as Event[])[0]!;
    const column = columnsOf("Event").find((c) => c.header === "listOfEventAssignments")!;
    const wrapper = mountCell({ ...start, listOfEventAssignments: [] }, column, cellCycle);
    expect(wrapper.find("[data-testid=element-link]").exists()).toBe(false);
    expect(wrapper.text()).toBe("∅");
  });

  it("renders the equation of the fixture verbatim", () => {
    expect(reaction.equation).toContain("\u279e");
    expect(
      mountCell(reaction, { field: "equation", header: "equation", kind: "text" }).text(),
    ).toBe(reaction.equation.trim());
  });

  it("renders the latex of a dimensionless unit as the placeholder", () => {
    expect(species[0]!.derivedUnits).toBe("item");
    expect(mountCell(species[0]!, units).find("[data-testid=units]").exists()).toBe(true);
    expect(parameter.derivedUnits).toBe("-");
    const placeholder = mountCell(parameter, units);
    expect(placeholder.find("[data-testid=units]").exists()).toBe(false);
    expect(placeholder.text()).toBe("∅");
  });
});
