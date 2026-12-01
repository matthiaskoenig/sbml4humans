<script setup lang="ts">
import { ArrowDownWideNarrowIcon, ArrowUpDownIcon, ArrowUpNarrowWideIcon } from "@lucide/vue";
import { computed, nextTick, ref, watch, type Component } from "vue";

import type { ElementType, SbmlElement } from "@/api/types";
import HelpButton from "@/components/help/HelpButton.vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";
import ElementCell from "@/components/report/ElementCell.vue";
import { useNarrow } from "@/narrow";
import { fieldValue, visibleColumns, type ColumnDef } from "@/report/columns";
import { useReportIndex, useValidationIndex } from "@/report/context";
import { attributeEntry, attributeKey, conceptEntry, conceptKey } from "@/report/glossary";
import { elementFormulas } from "@/report/element-equations";
import EquationOptions from "@/components/equations/EquationOptions.vue";
import { expansionPosition } from "@/report/equation-expansion";
import type { OdeSection } from "@/report/index";
import { elementLabel } from "@/report/label";
import { rowWindow } from "@/report/rowWindow";
import { sortRows, type SortState } from "@/report/sort";
import { useReportView } from "@/report/view";
import { useReadability } from "@/readability";
import { useSimulation } from "@/report/simulation";
import TableSimulationInput from "@/components/simulation/TableSimulationInput.vue";

/** A table with more rows renders only the rows in view. */
const VIRTUAL_ROWS = 200;
/** Fixed heights keep the rendered rows and window offsets in agreement. */
const ROW_HEIGHT = 36;
const COMPACT_ROW_HEIGHT = 28;
/** The rows a windowed table shows at once. */
const VIEWPORT_ROWS = 15;
/** The rows rendered above and below the viewport of a windowed table. */
const OVERSCAN = 5;
/** The stroke of the 14 px sort icon (1.3 px): its glyph is 12 px wide and high, and the
 * `-mx-px` of the icon keeps its layout width at 12 px. */
const SORT_ICON_STROKE = 2.25;
/** A click on these elements of a row does not change the selection. */
const INTERACTIVE = "a, button, input, select, textarea, [contenteditable]";

const props = defineProps<{
  type: ElementType;
  /** The id of the model the rows belong to. */
  model: string;
  rows: SbmlElement[];
  /** Every row of the type, which decides the optional columns; the rows of a search are a
   * part of it and would let a column come and go while a reader types. */
  allRows?: SbmlElement[];
  /** Reveal the selected row when another report pane changes the selection. */
  followSelection?: boolean;
  /** Use the workspace pane's height as the scroll viewport. */
  fillHeight?: boolean;
  compact?: boolean;
}>();
const view = useReportView();
const navigation = usePanelNavigation();
const { textScale } = useReadability();
const narrow = useNarrow();
const index = useReportIndex();
const simulation = useSimulation();
/** Match each control to its authored field, including the amount or concentration its slider sets. */
const simulationSources = computed(() => {
  const sources = new Map<string, { field: string; value?: number; replaced: boolean }>();
  const type = props.type;
  if (!simulation?.opened.value || !["Species", "Parameter", "Compartment"].includes(type))
    return sources;
  for (const row of props.allRows ?? props.rows) {
    const control = simulation.controlsByPk.value.get(row.pk);
    if (!control) continue;
    const field =
      type === "Species"
        ? control.id.startsWith("[")
          ? "initialConcentration"
          : "initialAmount"
        : type === "Compartment"
          ? "size"
          : "value";
    const value = fieldValue(row, field);
    sources.set(row.pk, {
      field,
      value: typeof value === "number" ? value : undefined,
      replaced: control.editable && (value == null || value === control.value),
    });
  }
  return sources;
});

function isReplacedSource(pk: string, field: string): boolean {
  const source = simulationSources.value.get(pk);
  return source?.field === field && source.replaced;
}
const simulationSourceField = computed(() => {
  const fields = new Set([...simulationSources.value.values()].map(({ field }) => field));
  return fields.size === 1 ? fields.values().next().value : undefined;
});

const simulationColumns = computed<ColumnDef[]>(() => {
  if (!simulation?.opened.value) return [];
  const rows = props.allRows ?? props.rows;
  return [
    ...(rows.some((row) => simulation.seriesByPk.value.has(row.pk))
      ? [{ field: "$plot", kind: "text" as const, header: "Plot", width: "3rem" }]
      : []),
    ...(rows.some((row) => simulation.controlsByPk.value.has(row.pk))
      ? [
          {
            field: "$simulation",
            kind: "text" as const,
            header: "Simulation input",
            width: "12rem",
          },
        ]
      : []),
  ];
});
const validation = useValidationIndex();
const formulaSections = computed(() => {
  const sections = new Set<OdeSection>();
  if (!index.value) return [];
  for (const row of props.allRows ?? props.rows) {
    for (const formula of elementFormulas(index.value, row.pk)) {
      const def = formula.definition;
      if (def && expansionPosition(def.equation, def.section, def.position))
        sections.add(def.section);
    }
    if (sections.size === 2) break;
  }
  return [...sections];
});

const columns = computed(() => {
  const all = props.allRows ?? props.rows;
  const replacedFields = new Set<string>();
  for (const source of simulationSources.value.values()) {
    if (source.replaced) replacedFields.add(source.field);
  }
  const base = visibleColumns(props.type, all).filter(
    (column) =>
      !replacedFields.has(column.field) ||
      all.some(
        (row) => !isReplacedSource(row.pk, column.field) && fieldValue(row, column.field) != null,
      ),
  );
  const withSimulation = (items: readonly ColumnDef[]) => {
    const first = items.findIndex((column) => column.field !== "id" && column.field !== "name");
    const position = first < 0 ? items.length : first;
    return [...items.slice(0, position), ...simulationColumns.value, ...items.slice(position)];
  };
  if (!index.value || !all.some((row) => elementFormulas(index.value!, row.pk).length))
    return withSimulation(base);
  const formulas: ColumnDef = {
    field: "$equations",
    kind: "formulas",
    header: conceptEntry("definingEquations")?.label ?? "equations",
    width: "22rem",
  };
  return [
    ...withSimulation(
      base.filter((column) => column.field !== "math" && column.field !== "kineticLaw.math"),
    ),
    formulas,
  ];
});
/** A table of a type with an error or a warning in its model keeps the place of the mark in the
 * id of every row, so that the ids of the marked and the unmarked rows line up; a table without
 * one keeps its narrow width. */
const issueSlot = computed(() => {
  const worst = validation.value?.worstSeverityOfType(props.type, props.model) ?? null;
  return worst === "error" || worst === "warning";
});
const sort = ref<SortState | null>(null);

/** The value a row sorts by in a column: its field, and in the id column the name a row the
 * file gives no id is shown by. */
function sortValue(row: SbmlElement, field: string): unknown {
  if (field === "$simulation") {
    const control = simulation?.controlsByPk.value.get(row.pk);
    return control ? (simulation?.overrides.value[control.id] ?? control.value) : undefined;
  }
  const column = columns.value.find((c) => c.field === field);
  if (column?.kind === "id" && !row.id) return elementLabel(index.value, row.pk);
  return fieldValue(row, field);
}

const sorted = computed(() => sortRows(props.rows, sort.value, sortValue));
const virtual = computed(() => props.rows.length > VIRTUAL_ROWS);
const rowHeight = computed(() =>
  Math.ceil(((props.compact ? COMPACT_ROW_HEIGHT : ROW_HEIGHT) * textScale.value) / 100),
);
const defaultViewportHeight = computed(() => rowHeight.value * VIEWPORT_ROWS);
const selectedPk = computed(() => view.state.value.pk);
const highlightedPk = computed(() => {
  const pk = selectedPk.value;
  return props.followSelection && pk ? (index.value?.holderOf(pk) ?? pk) : pk;
});
const positions = computed(() => new Map(sorted.value.map((row, position) => [row.pk, position])));
const selectedPosition = computed(() => {
  const pk = highlightedPk.value;
  return props.followSelection && pk ? positions.value.get(pk) : undefined;
});

const scroller = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const headerHeight = ref(0);
const measuredHeight = ref(0);
const viewportHeight = computed(() => measuredHeight.value || defaultViewportHeight.value);
let frame = 0;
let frameView: Window = window;

/** Whether the table is scrolled sideways, which is when its pinned column covers the others
 * and draws the line that says so. */
const sideways = ref(false);

/** One update of the window per animation frame. */
function onScroll(): void {
  if (frame) return;
  frameView = scroller.value?.ownerDocument.defaultView ?? window;
  frame = frameView.requestAnimationFrame(() => {
    frame = 0;
    updateScroll();
  });
}

function updateScroll(): void {
  scrollTop.value = scroller.value?.scrollTop ?? 0;
  sideways.value = (scroller.value?.scrollLeft ?? 0) > 0;
}

watch(
  [scroller, () => props.fillHeight, () => navigation?.document?.value],
  ([element, fillHeight], _previous, onCleanup) => {
    measuredHeight.value = 0;
    headerHeight.value = 0;
    if (!element) return;
    updateScroll();
    onCleanup(() => {
      if (frame) frameView.cancelAnimationFrame?.(frame);
      frame = 0;
    });
    const header = element.querySelector("thead");
    const measure = () => {
      headerHeight.value = header?.offsetHeight ?? 0;
      if (fillHeight) measuredHeight.value = Math.max(0, element.clientHeight - headerHeight.value);
    };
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
    if (fillHeight) observer.observe(element);
    if (header) observer.observe(header);
    onCleanup(() => {
      observer.disconnect();
      if (resizeFrame) ownerWindow.cancelAnimationFrame?.(resizeFrame);
    });
  },
  { flush: "post" },
);

/** The scroll position can drift when the table switches between windowed and short,
 * for example a search that thins the rows resets the scroll of the browser without a
 * scroll event we catch in time; resync it once the mode or the rows change instead of
 * trusting only the last scroll event. */
watch(
  [virtual, () => props.rows],
  () => {
    scrollTop.value = scroller.value?.scrollTop ?? 0;
  },
  { flush: "post" },
);

const range = computed(() =>
  virtual.value
    ? rowWindow(
        scrollTop.value,
        sorted.value.length,
        rowHeight.value,
        viewportHeight.value,
        OVERSCAN,
      )
    : { start: 0, end: sorted.value.length, before: 0, after: 0 },
);
const visible = computed(() => sorted.value.slice(range.value.start, range.value.end));

/** A column of rendered content has no order a reader could follow: the formulas and the units
 * have none, and a list of assignments would be compared as a list of objects, which leaves
 * every row equal and a sort that changes nothing under a header that promises one. */
function sortable(column: ColumnDef): boolean {
  if (column.field === "$plot") return false;
  return (
    column.kind !== "math" &&
    column.kind !== "formulas" &&
    column.kind !== "units" &&
    column.kind !== "assignments" &&
    column.kind !== "terms" &&
    column.kind !== "elements" &&
    column.kind !== "geneAssociation" &&
    column.kind !== "influence" &&
    column.kind !== "functionTerms"
  );
}

/** The tooltip of a header: the summary of the attribute of the column. */
function headerTooltip(column: ColumnDef): string | undefined {
  if (column.kind === "formulas") return conceptEntry("definingEquations")?.summary;
  const field = column.field === "$simulation" ? simulationSourceField.value : column.field;
  const summary = field ? attributeEntry(props.type, field)?.summary : undefined;
  return props.compact ? [column.header, summary].filter(Boolean).join(" · ") : summary;
}

/** Allow the narrow visual header to wrap at word boundaries in names such as initialAmount. */
function columnLabel(column: ColumnDef): string {
  if (!props.compact) return column.header;
  return column.header.replace(
    /([a-z\d])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );
}

/** The entry the help of a header opens, the attribute of its column. A column the glossary does
 * not name, which its tests rule out, gets no help rather than one which leads nowhere. */
function helpKey(column: ColumnDef): string | undefined {
  if (column.kind === "formulas") return conceptKey("definingEquations");
  const field = column.field === "$simulation" ? simulationSourceField.value : column.field;
  return field ? attributeKey(props.type, field) : undefined;
}

function toggleSort(column: ColumnDef): void {
  sort.value =
    sort.value?.field === column.field
      ? { field: column.field, order: sort.value.order === 1 ? -1 : 1 }
      : { field: column.field, order: 1 };
}

/** A click anywhere in the header cell sorts by its column. The button which carries the name is
 * what the keyboard reaches and what answers Enter and Space, and its click reaches this by
 * bubbling, so that the name and the cell around it are one target; the help link of the cell
 * keeps its click to itself and explains the column instead. */
function onHeaderClick(column: ColumnDef): void {
  if (sortable(column)) toggleSort(column);
}

function ariaSort(column: ColumnDef): "ascending" | "descending" | "none" | undefined {
  if (!sortable(column)) return undefined;
  if (sort.value?.field !== column.field) return "none";
  return sort.value.order === 1 ? "ascending" : "descending";
}

function sortIcon(column: ColumnDef): Component {
  if (sort.value?.field !== column.field) return ArrowUpDownIcon;
  return sort.value.order === 1 ? ArrowUpNarrowWideIcon : ArrowDownWideNarrowIcon;
}

function toggleSelection(row: SbmlElement): void {
  void view.select(row.pk === selectedPk.value ? null : row.pk);
}

function onRowClick(event: MouseEvent, row: SbmlElement): void {
  if ((event.target as Element | null)?.closest(INTERACTIVE)) return;
  toggleSelection(row);
}

/** The row the keyboard focus last moved to. */
const activePk = ref<string | null>(null);
const rowElements = new Map<string, HTMLElement>();

/** The rows actually in view, without the overscan the render window adds around it; a
 * short table's viewport is every row it renders. */
const viewport = computed(() =>
  virtual.value
    ? rowWindow(scrollTop.value, sorted.value.length, rowHeight.value, viewportHeight.value, 0)
    : { start: 0, end: sorted.value.length, before: 0, after: 0 },
);

/** The one row reachable by tab: the row the keyboard focus last moved to when it is in
 * the viewport, else the selected row when it is in the viewport, else the first row in
 * the viewport. The overscan rows a windowed table renders around the viewport are never
 * tabbable on their own, so tabbing into a scrolled table cannot land above it. */
const tabbablePk = computed(() => {
  const inView = sorted.value.slice(viewport.value.start, viewport.value.end);
  const inViewPks = new Set(inView.map((row) => row.pk));
  for (const pk of [activePk.value, highlightedPk.value]) {
    if (pk && inViewPks.has(pk)) return pk;
  }
  return inView[0]?.pk ?? null;
});

function setRowElement(pk: string, element: unknown): void {
  if (element instanceof HTMLElement) rowElements.set(pk, element);
  else rowElements.delete(pk);
}

/** Scrolls the windowed table so the row at `index` lies inside the viewport, moving the
 * render window (and so `rowElements`) with it before the caller awaits a tick. */
function scrollIndexIntoView(index: number): void {
  if (!virtual.value || !scroller.value) return;
  const height = viewportHeight.value;
  const rowTop = index * rowHeight.value;
  const rowBottom = rowTop + rowHeight.value;
  const viewTop = scroller.value.scrollTop;
  const viewBottom = viewTop + height;
  if (rowTop < viewTop) scroller.value.scrollTop = rowTop;
  else if (rowBottom > viewBottom) scroller.value.scrollTop = rowBottom - height;
  scrollTop.value = scroller.value.scrollTop;
}

watch(
  [scroller, selectedPosition, highlightedPk, viewportHeight, rowHeight],
  ([element, position, pk]) => {
    if (!element || position === undefined || !pk) return;
    if (virtual.value) scrollIndexIntoView(position);
    else rowElements.get(pk)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  },
  { flush: "post" },
);

async function onRowKeydown(event: KeyboardEvent, row: SbmlElement, index: number): Promise<void> {
  // keys on a link or another control inside the row are theirs
  if (event.target !== event.currentTarget) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const nextIndex = index + (event.key === "ArrowDown" ? 1 : -1);
    const next = sorted.value[nextIndex];
    if (!next) return;
    scrollIndexIntoView(nextIndex);
    await nextTick();
    const element = rowElements.get(next.pk);
    if (!element) return;
    activePk.value = next.pk;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    toggleSelection(row);
  }
}

/** The id of a row stays in view while its table scrolls sideways, which a table does wherever
 * the window is narrower than its columns, on a phone always: the first column is pinned to the
 * left edge of the scroll. A pinned cell covers what scrolls below it, so it carries the
 * background of its row, and while the table is scrolled sideways a line at its right edge
 * says that it does; the line is a shadow, since a border of a collapsed table stays behind when
 * its cell is pinned. Where a device pixel is not a whole
 * number of CSS pixels, a cell pinned at the very edge is rounded to a pixel the scroll is not,
 * which leaves a slit the scrolled text shows through: the cell is pinned one pixel beyond the
 * edge, where the scroll cuts it off. */
function pinned(column: ColumnDef, position: number): boolean {
  return position === 0 && column.kind === "id";
}
/** The width a column asks for. The pinned column of a narrow window asks for none and is as
 * wide as its ids, which the cell cuts off at a part of the window: the width it has on a wide
 * window is more than half of a phone. */
function widthStyle(column: ColumnDef, position: number): { width: string } | undefined {
  if (!column.width || (narrow.value && pinned(column, position))) return undefined;
  if (props.compact) return { width: column.kind === "id" ? "8rem" : "10rem" };
  return { width: column.width };
}

function compactCellWidth(column: ColumnDef): string | undefined {
  if (column.kind === "id") return "max-w-32 [&>span]:min-w-0";
  if (column.field === "name") return "max-w-40 [&>span]:truncate";
  return undefined;
}

const PINNED = "sticky -left-px";
const PINNED_LINE = "shadow-[inset_-1px_0_0_var(--color-gray-200)]";
const pinnedCell = computed(
  () => `${PINNED} z-[1] bg-inherit ${sideways.value ? PINNED_LINE : ""}`,
);
const pinnedHeader = computed(
  () => `${PINNED} z-[2] bg-gray-50 ${sideways.value ? PINNED_LINE : ""}`,
);
</script>

<template>
  <div
    ref="scroller"
    class="overflow-auto"
    :class="{ 'h-full min-h-0': fillHeight }"
    :style="{
      height: virtual && !fillHeight ? `${defaultViewportHeight}px` : undefined,
      scrollPaddingTop: `${headerHeight}px`,
    }"
    :data-testid="`table-${type}`"
    @scroll.passive="onScroll"
  >
    <table class="w-full border-collapse" :class="compact ? 'text-xs' : 'text-sm'">
      <thead class="workspace-section-header sticky top-0 z-10 bg-gray-50">
        <tr class="border-b border-gray-200">
          <th
            v-for="(column, i) in columns"
            :key="column.field"
            scope="col"
            class="group/th text-left font-medium text-gray-600 select-none"
            :class="[
              compact
                ? 'px-1.5 py-1 text-[0.6875rem] leading-tight'
                : 'px-3 py-2 whitespace-nowrap',
              { 'cursor-pointer': sortable(column) },
              pinned(column, i) ? pinnedHeader : '',
            ]"
            :style="widthStyle(column, i)"
            :aria-sort="ariaSort(column)"
            :aria-label="column.header"
            @click="onHeaderClick(column)"
          >
            <!-- the help of the column stands next to the name and never inside the button which
            carries it, so that the click which explains the column does not sort it and the
            keyboard reaches the two one after the other. The cell names itself, since the name of
            the help would otherwise be read out with the header of every cell of the column -->
            <!-- the row of the header is as wide as the name and the arrows, so that the help
            below stands after them wherever the column is wider than its header; in the last
            column it is the whole cell, so that the help ends at the edge of the table -->
            <div
              class="relative flex items-center gap-1"
              :class="compact ? 'pr-3.5' : 'w-fit group-last/th:w-full'"
            >
              <button
                v-if="sortable(column)"
                v-tooltip.bottom="headerTooltip(column)"
                type="button"
                :aria-label="compact ? column.header : undefined"
                class="flex cursor-pointer items-center gap-1 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-link"
                data-testid="sort-button"
              >
                <span :class="{ 'line-clamp-2 max-w-[15ch] text-left': compact }">{{
                  columnLabel(column)
                }}</span>
                <component
                  :is="sortIcon(column)"
                  class="-mx-px shrink-0 text-gray-400"
                  :class="compact ? 'size-3' : 'size-3.5'"
                  :stroke-width="SORT_ICON_STROKE"
                />
              </button>
              <span
                v-else
                v-tooltip.bottom="headerTooltip(column)"
                :class="compact ? 'line-clamp-2 max-w-[15ch]' : 'flex items-center gap-1'"
                >{{ columnLabel(column) }}</span
              >
              <EquationOptions
                v-if="column.kind === 'formulas'"
                :index="index"
                :sections="formulaSections"
                icon-only
              />
              <!-- In focused tables the icon sits in the column's padding. In compact tables
              the header reserves its place so it cannot cover the wrapped label. -->
              <HelpButton
                v-if="helpKey(column)"
                :help-key="helpKey(column)!"
                :label="column.header"
                size="sm"
                class="absolute top-1/2 -translate-y-1/2 opacity-0 before:absolute before:-inset-y-1 before:-right-1 before:left-0 group-last/th:before:right-0 focus-visible:-outline-offset-2 group-focus-within/th:opacity-100 group-hover/th:opacity-100 pointer-coarse:opacity-100"
                :class="compact ? 'right-0' : 'left-full ml-1 group-last/th:ml-0'"
              />
            </div>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="range.before > 0" aria-hidden="true" data-testid="spacer-before">
          <td :colspan="columns.length" class="p-0" :style="{ height: `${range.before}px` }" />
        </tr>
        <tr
          v-for="(row, i) in visible"
          :key="row.pk"
          :ref="(element) => setRowElement(row.pk, element)"
          :data-pk="row.pk"
          :aria-selected="row.pk === highlightedPk"
          :tabindex="row.pk === tabbablePk ? 0 : -1"
          class="cursor-pointer border-b border-gray-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-link"
          :class="
            row.pk === highlightedPk ? 'bg-selected selection-row' : 'bg-white hover:bg-gray-50'
          "
          @click="onRowClick($event, row)"
          @keydown="onRowKeydown($event, row, range.start + i)"
          @focus="activePk = row.pk"
        >
          <!-- a row of a narrow window is as high as a finger needs to hit it; the rows of a
          windowed table keep `ROW_HEIGHT`, which the window is computed from -->
          <td
            v-for="(column, j) in columns"
            :key="column.field"
            class="whitespace-nowrap"
            :class="[
              compact ? 'px-1.5 align-middle' : 'px-3 align-top',
              virtual || compact ? 'py-0' : 'py-1.5 max-md:py-2.5',
              pinned(column, j) ? pinnedCell : '',
            ]"
            :style="widthStyle(column, j)"
            :title="
              compact && (column.field === 'id' || column.field === 'name')
                ? (row[column.field] ?? undefined)
                : undefined
            "
          >
            <input
              v-if="column.field === '$plot' && simulation?.seriesByPk.value.has(row.pk)"
              type="checkbox"
              class="accent-link"
              :aria-label="`Plot ${row.id ?? row.pk}`"
              :checked="simulation.visibleKeys.value.has(simulation.seriesByPk.value.get(row.pk)!)"
              data-testid="simulation-table-plot"
              @change="
                simulation.toggleSeries(
                  simulation.seriesByPk.value.get(row.pk)!,
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
            <TableSimulationInput
              v-else-if="column.field === '$simulation'"
              :pk="row.pk"
              :source="simulationSources.get(row.pk)"
            />
            <template v-else-if="isReplacedSource(row.pk, column.field)" />
            <div
              v-else-if="virtual || compact"
              class="flex items-center"
              :class="[virtual ? 'overflow-hidden' : '', compact ? compactCellWidth(column) : '']"
              :style="
                virtual ? { height: `${rowHeight - 1}px` } : { minHeight: `${rowHeight - 1}px` }
              "
              :data-testid="virtual ? 'virtual-cell' : undefined"
            >
              <ElementCell :row="row" :column="column" :issue-slot="issueSlot" />
            </div>
            <ElementCell v-else :row="row" :column="column" :issue-slot="issueSlot" />
          </td>
        </tr>
        <tr v-if="range.after > 0" aria-hidden="true" data-testid="spacer-after">
          <td :colspan="columns.length" class="p-0" :style="{ height: `${range.after}px` }" />
        </tr>
      </tbody>
    </table>
  </div>
</template>
