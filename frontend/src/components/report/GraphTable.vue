<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon, Columns3Icon, ListFilterIcon } from "@lucide/vue";
import { computed, nextTick, ref, useId, watch } from "vue";
import { useRouter } from "vue-router";

import { usePanelNavigation } from "@/components/layout/panelNavigation";
import MissingValue from "@/components/misc/MissingValue.vue";
import { useReadability } from "@/readability";
import { graphData, type GraphColumn, type GraphRow, type GraphValue } from "@/report/network-data";
import { useNetworkWorkspace } from "@/report/network-workspace";
import type { ReportIndex } from "@/report/index";
import { rowWindow } from "@/report/rowWindow";
import { useReportFilter } from "@/report/search-state";
import { sortRows, type SortState } from "@/report/sort";
import { useReportView } from "@/report/view";

export type GraphTableKind = "nodes" | "edges";
export interface GraphTableOptions {
  selectedOnly: boolean;
  columns?: string[];
  sort?: SortState | null;
}

const props = defineProps<{
  kind: GraphTableKind;
  index: ReportIndex;
  heading: HTMLElement | null;
}>();
const options = defineModel<GraphTableOptions>({ required: true });
const workspace = useNetworkWorkspace();
const filter = useReportFilter();
const router = useRouter();
const view = useReportView();
const navigation = usePanelNavigation();
const { textScale } = useReadability();
const columnMenu = useId();
const defaults: Record<GraphTableKind, readonly string[]> = {
  nodes: ["label", "type", "compartment"],
  edges: ["source", "target", "role", "stoichiometry"],
};
const projection = computed(() => workspace?.projection.value ?? null);
const data = computed(() => projection.value && graphData(projection.value));
const allRows = computed(() => data.value?.[props.kind] ?? []);
const allColumns = computed(() => {
  const columns = props.kind === "nodes" ? data.value?.nodeColumns : data.value?.edgeColumns;
  return columns ?? [];
});
const shown = computed(() => new Set(options.value.columns ?? defaults[props.kind]));
const columns = computed(() => allColumns.value.filter((column) => shown.value.has(column.id)));
const selectedPk = computed(() => view.state.value.pk);

const rowIndex = computed(() => {
  const byId = new Map(allRows.value.map((row) => [row.id, row]));
  const bySource = new Map<string | null, Map<string, Set<string>>>();
  for (const row of allRows.value) {
    if (!row.pk) continue;
    let entry = bySource.get(row.entry);
    if (!entry) {
      entry = new Map();
      bySource.set(row.entry, entry);
    }
    let ids = entry.get(row.pk);
    if (!ids) {
      ids = new Set();
      entry.set(row.pk, ids);
    }
    ids.add(row.id);
  }
  return { byId, bySource };
});
const selectedIds = computed(() => {
  const target =
    props.kind === "edges" ? workspace?.selectedEdge.value : workspace?.selectedNode.value;
  if (target && rowIndex.value.byId.has(target)) return new Set([target]);
  return selectedPk.value
    ? (rowIndex.value.bySource.get(props.index.location)?.get(selectedPk.value) ??
        new Set<string>())
    : new Set<string>();
});

const filteredIds = computed(() => {
  if (!filter.value || !projection.value) return null;
  const nodes = new Set<string>();
  for (const node of projection.value.nodes) {
    if (
      filter.value.get(node.entry)?.elements.has(node.pk) ||
      node.groupedMembers?.some((member) =>
        filter.value!.get(member.entry)?.elements.has(member.pk),
      )
    )
      nodes.add(node.id);
  }
  if (props.kind === "nodes") return nodes;
  const edges = new Set<string>();
  const local = filter.value.get(props.index.location)?.elements;
  for (const edge of projection.value.edges) {
    if (
      nodes.has(edge.source) ||
      nodes.has(edge.target) ||
      local?.has(edge.entityId ?? edge.id) ||
      edge.members?.some((member) => local?.has(member.entityId))
    )
      edges.add(edge.id);
  }
  return edges;
});
const rows = computed(() => {
  const visible = filteredIds.value;
  if (!visible && !options.value.selectedOnly) return allRows.value;
  const candidates = options.value.selectedOnly
    ? [...selectedIds.value].flatMap((id) => {
        const row = rowIndex.value.byId.get(id);
        return row ? [row] : [];
      })
    : allRows.value;
  return visible ? candidates.filter((row) => visible.has(row.id)) : candidates;
});
const sorted = computed(() =>
  sortRows(rows.value, options.value.sort ?? null, (row, key) => {
    const value = row.values[key];
    return Array.isArray(value) ? value.join(", ") : value;
  }),
);
const rowCount = computed(() => {
  const count = rows.value.length;
  const total = allRows.value.length;
  return count === total ? String(count) : `${count} / ${total}`;
});
const loading = computed(() => workspace?.loading.value ?? false);

function toggleColumn(id: string): void {
  const next = new Set(shown.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  const sort = options.value.sort;
  options.value = {
    ...options.value,
    columns: [...next],
    sort: sort && next.has(sort.field) ? sort : null,
  };
}

function sortColumn(column: GraphColumn): void {
  const current = options.value.sort;
  const order = current?.field === column.id && current.order === 1 ? -1 : 1;
  options.value = { ...options.value, sort: { field: column.id, order } };
}

function cellText(value: GraphValue | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return Array.isArray(value) ? value.join(", ") : `${value}`;
}

function select(row: GraphRow): void {
  const isSelected = selectedIds.value.has(row.id);
  if (workspace) {
    workspace.selectedNode.value = props.kind === "nodes" && !isSelected ? row.id : null;
    workspace.selectedEdge.value = props.kind === "edges" && !isSelected ? row.id : null;
  }
  if (isSelected) {
    void view.select(null);
    return;
  }
  const pk = row.pk ?? row.values.inspectPk;
  if (typeof pk !== "string") {
    if (props.kind === "edges") void view.select(null);
    return;
  }
  if (row.entry && row.entry !== props.index.location) {
    void router.push(view.routeFor(pk, { entry: row.entry, model: row.model }));
  } else {
    const current = view.state.value.model ?? props.index.mainModel?.id;
    if (row.model && row.model !== current) {
      const route = router.currentRoute.value;
      void router.push({ path: route.path, query: { ...route.query, pk, model: row.model } });
    } else void view.select(pk);
  }
}

const scroller = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(280);
const rowHeight = computed(() => Math.ceil((28 * textScale.value) / 100));
const virtual = computed(() => sorted.value.length > 200);
const range = computed(() =>
  virtual.value
    ? rowWindow(scrollTop.value, sorted.value.length, rowHeight.value, viewportHeight.value, 5)
    : { start: 0, end: sorted.value.length, before: 0, after: 0 },
);
const visibleRows = computed(() => sorted.value.slice(range.value.start, range.value.end));
const focusId = ref<string | null>(null);
const viewport = computed(() =>
  rowWindow(scrollTop.value, sorted.value.length, rowHeight.value, viewportHeight.value, 0),
);
const tabId = computed(() => {
  const visible = sorted.value.slice(viewport.value.start, viewport.value.end);
  return (
    visible.find((row) => row.id === focusId.value)?.id ??
    visible.find((row) => selectedIds.value.has(row.id))?.id ??
    visible[0]?.id
  );
});
const positions = computed(() => new Map(sorted.value.map((row, i) => [row.id, i])));
const activeRow = computed(() => {
  for (const id of selectedIds.value) {
    const position = positions.value.get(id);
    if (position !== undefined) return position;
  }
  return undefined;
});
const rowElements = new Map<string, HTMLElement>();
function setRowElement(id: string, element: unknown): void {
  if (element instanceof HTMLElement) rowElements.set(id, element);
  else rowElements.delete(id);
}

function updateScroll(): void {
  scrollTop.value = scroller.value?.scrollTop ?? 0;
}

watch(
  [scroller, () => navigation?.document?.value, () => navigation?.zoom?.value],
  ([element], _, onCleanup) => {
    if (!element) return;
    const header = element.querySelector("thead");
    function measure(): void {
      viewportHeight.value = Math.max(
        rowHeight.value,
        element!.clientHeight - (header?.offsetHeight ?? 0),
      );
      updateScroll();
    }
    measure();
    const ownerWindow = element.ownerDocument.defaultView ?? window;
    const Observer = ownerWindow.ResizeObserver ?? globalThis.ResizeObserver;
    if (!Observer) return;
    // Updating the virtual window can resize the observed table. Measure on the next frame
    // instead of changing its geometry during ResizeObserver delivery.
    let resizeFrame = 0;
    const observer = new Observer(() => {
      if (resizeFrame) return;
      resizeFrame = ownerWindow.requestAnimationFrame(() => {
        resizeFrame = 0;
        measure();
      });
    });
    observer.observe(element);
    if (header) observer.observe(header);
    onCleanup(() => {
      observer.disconnect();
      if (resizeFrame) ownerWindow.cancelAnimationFrame?.(resizeFrame);
    });
  },
  { flush: "post" },
);

function reveal(position: number): void {
  const element = scroller.value;
  if (!element) return;
  const top = position * rowHeight.value;
  const bottom = top + rowHeight.value;
  if (top < element.scrollTop) element.scrollTop = top;
  else if (bottom > element.scrollTop + viewportHeight.value) {
    element.scrollTop = bottom - viewportHeight.value;
  }
  updateScroll();
}
watch(
  [scroller, activeRow, viewportHeight, rowHeight],
  ([, position]) => {
    if (position !== undefined) reveal(position);
  },
  { flush: "post" },
);
watch(rows, updateScroll, { flush: "post" });

async function onRowKey(event: KeyboardEvent, row: GraphRow, position: number): Promise<void> {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    select(row);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next = position + (event.key === "ArrowDown" ? 1 : -1);
    const target = sorted.value[next];
    if (!target) return;
    reveal(next);
    await nextTick();
    rowElements.get(target.id)?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <Teleport :to="heading ?? 'body'" :disabled="!heading">
    <div
      class="flex shrink-0 items-center gap-1 text-xs"
      :class="heading ? '' : 'border-b border-gray-200 px-2 py-1'"
    >
      <span
        class="text-gray-500 tabular-nums"
        :title="`${rowCount} rows`"
        data-testid="graph-table-count"
        >{{ rowCount }}</span
      >
      <button
        type="button"
        class="rounded border border-gray-300 p-0.5 hover:bg-gray-100"
        :class="options.selectedOnly ? 'bg-selected text-link' : 'text-gray-600'"
        :aria-pressed="options.selectedOnly"
        aria-label="Selected rows only"
        title="Selected rows only"
        data-testid="graph-table-selected-only"
        @click="options = { ...options, selectedOnly: !options.selectedOnly }"
      >
        <ListFilterIcon class="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="rounded border border-gray-300 p-0.5 text-gray-600 hover:bg-gray-100"
        :popovertarget="columnMenu"
        :disabled="!allColumns.length"
        aria-label="Choose graph table columns"
        title="Choose columns"
        data-testid="graph-table-columns"
      >
        <Columns3Icon class="size-3.5" aria-hidden="true" />
      </button>
      <div
        :id="columnMenu"
        popover="auto"
        class="max-h-[65dvh] w-56 max-w-[calc(100vw-2rem)] overflow-auto rounded border border-gray-300 bg-white p-1.5 text-xs text-gray-900 shadow-lg"
      >
        <fieldset>
          <legend class="px-1.5 py-1 font-medium">Visible columns</legend>
          <label
            v-for="column in allColumns"
            :key="column.id"
            class="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-gray-50"
          >
            <input
              type="checkbox"
              :checked="shown.has(column.id)"
              :disabled="columns.length === 1 && shown.has(column.id)"
              @change="toggleColumn(column.id)"
            />
            <span>{{ column.label }}</span>
          </label>
        </fieldset>
      </div>
    </div>
  </Teleport>

  <div
    v-if="sorted.length"
    ref="scroller"
    class="min-h-0 min-w-0 flex-1 overflow-auto"
    :data-testid="`graph-table-${kind}`"
    @scroll.passive="updateScroll"
  >
    <table
      class="w-full border-separate border-spacing-0 text-xs"
      :aria-label="kind === 'nodes' ? 'Graph nodes' : 'Graph edges'"
      :aria-rowcount="sorted.length + 1"
    >
      <thead class="workspace-section-header sticky top-0 z-[2] bg-gray-50">
        <tr>
          <th
            v-for="column in columns"
            :key="column.id"
            scope="col"
            class="border-b border-gray-200 px-1.5 py-1 text-left text-[0.6875rem] leading-tight font-medium whitespace-nowrap text-gray-600"
            :aria-sort="
              options.sort?.field === column.id
                ? options.sort.order === 1
                  ? 'ascending'
                  : 'descending'
                : 'none'
            "
          >
            <button
              type="button"
              class="inline-flex items-center gap-0.5"
              @click="sortColumn(column)"
            >
              {{ column.label }}
              <component
                :is="options.sort?.order === 1 ? ArrowUpIcon : ArrowDownIcon"
                v-if="options.sort?.field === column.id"
                class="size-3"
                aria-hidden="true"
              />
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="range.before" aria-hidden="true">
          <td :colspan="columns.length" class="p-0" :style="{ height: `${range.before}px` }" />
        </tr>
        <tr
          v-for="(row, i) in visibleRows"
          :key="row.id"
          :ref="(element) => setRowElement(row.id, element)"
          data-testid="graph-table-row"
          :data-visual-id="row.id"
          :data-pk="row.pk"
          :aria-selected="selectedIds.has(row.id)"
          :aria-rowindex="range.start + i + 2"
          :tabindex="row.id === tabId ? 0 : -1"
          class="cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-link"
          :class="
            selectedIds.has(row.id) ? 'bg-selected selection-row' : 'bg-white hover:bg-gray-50'
          "
          @click="select(row)"
          @keydown="onRowKey($event, row, range.start + i)"
          @focus="focusId = row.id"
        >
          <td
            v-for="column in columns"
            :key="column.id"
            class="border-b border-gray-100 px-1.5 whitespace-nowrap"
            :class="{ 'text-right tabular-nums': column.numeric }"
            :title="cellText(row.values[column.id]) || undefined"
          >
            <div
              class="flex max-w-48 items-center"
              :class="{ 'justify-end': column.numeric }"
              :style="{ height: `${rowHeight - 1}px` }"
            >
              <span v-if="cellText(row.values[column.id])" class="truncate">{{
                cellText(row.values[column.id])
              }}</span>
              <MissingValue v-else />
            </div>
          </td>
        </tr>
        <tr v-if="range.after" aria-hidden="true">
          <td :colspan="columns.length" class="p-0" :style="{ height: `${range.after}px` }" />
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else class="m-auto p-4 text-center text-sm text-gray-500" data-testid="graph-table-empty">
    {{
      loading
        ? "Preparing graph…"
        : !projection
          ? "Open the network to load its data."
          : options.selectedOnly
            ? "No selected rows."
            : `No ${kind} to show.`
    }}
  </p>
</template>
