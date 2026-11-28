import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { computed, h, nextTick, shallowRef, type Ref } from "vue";

import WorkspacePanel from "@/components/layout/WorkspacePanel.vue";
import type { TableSection } from "@/components/report/ReportTables.vue";
import WorkspaceTables from "@/components/report/WorkspaceTables.vue";
import { ReportIndexKey, ValidationIndexKey } from "@/report/context";
import { ReportIndex } from "@/report/index";
import { ReportFilterKey, type ReportFilter } from "@/report/search-state";
import { router } from "@/router";

import { loadReport } from "./fixtures";

const index = new ReportIndex(loadReport("repressilator"));
const model = index.mainModel!;
const reaction = model.listOfReactions!.find((row) => row.kineticLaw)!;
const species = model.listOfSpecies![0]!;
const emptyMessage = "No elements match.";

function sectionsOf(report: ReportIndex): TableSection[] {
  const model = report.mainModel!.id!;
  return Array.from(report.byType(model), ([type, rows]) => ({
    type,
    model,
    rows,
    all: rows,
    total: rows.length,
    list: null,
  })).filter((section) => section.total > 0);
}

const sections = sectionsOf(index);
const mountedTable = '[data-testid^="table-"]';
let wrapper: ReturnType<typeof mount> | null = null;

function mountTables(
  available = sections,
  followSelection = true,
  filter?: Ref<ReportFilter | null>,
) {
  wrapper = mount(WorkspaceTables, {
    props: { sections: available, index, emptyMessage, followSelection },
    global: {
      plugins: [router],
      provide: {
        [ReportIndexKey as symbol]: shallowRef(index),
        [ValidationIndexKey as symbol]: shallowRef(null),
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

describe("WorkspaceTables", () => {
  it("moves the live type and row count controls into the workspace heading", async () => {
    await router.push("/report");
    wrapper = mount(WorkspacePanel, {
      props: { name: "tables", title: "Tables", collapsed: true },
      slots: { default: () => h(WorkspaceTables, { sections, index, emptyMessage }) },
      global: {
        plugins: [router],
        provide: {
          [ReportIndexKey as symbol]: shallowRef(index),
          [ValidationIndexKey as symbol]: shallowRef(null),
        },
      },
    });
    const panel = wrapper;
    await nextTick();
    const heading = panel.get('[data-testid="workspace-navigation-tables"]');
    const body = panel.get('[data-testid="workspace-tables"]');
    const selector = heading.get('[data-testid="workspace-table-type"]');
    expect(body.find('[data-testid="workspace-table-type"]').exists()).toBe(false);
    expect(heading.get('[data-testid="section-count"]').text()).toBe("6 rows");

    await selector.setValue("Reaction");
    expect(panel.emitted("collapse")).toHaveLength(1);
    expect(heading.get('[data-testid="section-count"]').text()).toBe("12 rows");
    await panel.setProps({ collapsed: false });
    expect(body.get('[data-testid="table-Reaction"]').isVisible()).toBe(true);
  });

  it("mounts one type at a time and preserves the route when choosing a table", async () => {
    await router.push({ path: "/report", query: { q: "loop", types: "Species,Reaction" } });
    const tables = mountTables();
    expect(tables.findAll(mountedTable)).toHaveLength(1);
    expect(tables.find("[data-testid=table-Species]").exists()).toBe(true);

    await tables.get("[data-testid=workspace-table-type]").setValue("Reaction");
    expect(tables.findAll(mountedTable)).toHaveLength(1);
    expect(tables.find("[data-testid=table-Reaction]").exists()).toBe(true);
    expect(router.currentRoute.value.query).toEqual({ q: "loop", types: "Species,Reaction" });
  });

  it("switches to the owner table of a nested selection and highlights the owner row", async () => {
    const query = { q: "loop", types: "Species,Reaction" };
    await router.push({ path: "/report", query: { ...query, pk: species.pk } });
    const tables = mountTables();
    expect(tables.get('tr[aria-selected="true"]').attributes("data-pk")).toBe(species.pk);

    const pk = reaction.kineticLaw!.pk;
    await router.push({ path: "/report", query: { ...query, pk } });
    expect(tables.findAll(mountedTable)).toHaveLength(1);
    expect(tables.find("[data-testid=table-Reaction]").exists()).toBe(true);
    expect(tables.get('tr[aria-selected="true"]').attributes("data-pk")).toBe(reaction.pk);
    expect(router.currentRoute.value.query).toEqual({ ...query, pk });
  });

  it("keeps the default table when selection following is disabled", async () => {
    await router.push({ path: "/report", query: { pk: reaction.pk } });
    const tables = mountTables(sections, false);
    expect(tables.findAll(mountedTable)).toHaveLength(1);
    expect(tables.find("[data-testid=table-Species]").exists()).toBe(true);
  });

  it("temporarily shows a matching type and restores the reader's chosen table on clear", async () => {
    await router.push("/report");
    const filter = shallowRef<ReportFilter | null>(null);
    const tables = mountTables(sections, true, filter);
    const selector = tables.get('[data-testid="workspace-table-type"]');
    await selector.setValue("Reaction");
    filter.value = new Map();
    await tables.setProps({
      sections: sections.map((section) => ({
        ...section,
        rows: section.type === "Parameter" ? section.all.slice(0, 1) : [],
      })),
    });
    expect(selector.element).toHaveProperty("value", "Parameter");
    filter.value = null;
    await tables.setProps({ sections });
    expect(selector.element).toHaveProperty("value", "Reaction");
  });

  it("shows a filtered count and empty message for a type without matches", async () => {
    await router.push("/report");
    const section = sections.find(({ type }) => type === "Reaction")!;
    const tables = mountTables([{ ...section, rows: [] }]);
    expect(tables.get("[data-testid=section-count]").text()).toMatch(
      new RegExp(`^0\\s*/\\s*${section.total}\\s+rows$`),
    );
    expect(tables.get("[data-testid=no-matches]").text()).toBe(emptyMessage);
    expect(tables.findAll(mountedTable)).toHaveLength(0);

    await tables.setProps({ sections: [] });
    expect(tables.get("[data-testid=no-matches]").text()).toBe(emptyMessage);
    expect(tables.find("[data-testid=workspace-table-type]").exists()).toBe(false);
  });
});
