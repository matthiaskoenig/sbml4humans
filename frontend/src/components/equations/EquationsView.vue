<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { type OdeFormat } from "@/api/client";
import { AppError } from "@/errors";
import type { OdeEquation, OdeEvent } from "@/api/types";
import EquationCode from "@/components/equations/EquationCode.vue";
import EquationEvent from "@/components/equations/EquationEvent.vue";
import EquationList from "@/components/equations/EquationList.vue";
import EquationOptions from "@/components/equations/EquationOptions.vue";
import EquationRow from "@/components/equations/EquationRow.vue";
import EquationSection from "@/components/equations/EquationSection.vue";
import EquationSymbolInspector from "@/components/equations/EquationSymbolInspector.vue";
import EquationTabs from "@/components/equations/EquationTabs.vue";
import { tabId } from "@/components/equations/tabId";
import SelectInput from "@/components/input/SelectInput.vue";
import ErrorState from "@/components/layout/ErrorState.vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";
import ElementLink from "@/components/misc/ElementLink.vue";
import HelpButton from "@/components/help/HelpButton.vue";
import { expandEquations } from "@/parsing/reader";
import {
  EXPANSION_BATCH_SIZE,
  expandable,
  expansionBatchStart,
  expansionPosition,
  type ExpandableSection,
  useEquationExpansion,
} from "@/report/equation-expansion";
import { conceptEntry, conceptKey } from "@/report/glossary";
import type { OdeSection, ReportIndex } from "@/report/index";
import { withoutDrawn } from "@/report/draws";
import { initialValueFor } from "@/report/initial-values";
import { equationSymbol } from "@/report/equation-symbols";
import { useReportFilter } from "@/report/search-state";
import { useSimulation } from "@/report/simulation";
import { useReportView } from "@/report/view";
import { readStorage, writeStorage } from "@/storage";

/** The differential equations of the model of the document, the view next to the tables. The
 * tabs of its header show the math or the code of a format of sbmlsim-core (`code` of the query). The
 * math reads from the definitions to the system: the constructs the system leaves out first, then
 * the function definitions, the assignment rules, the reaction rates, the ODE system, the initial
 * values and assignments, and then the events. Empty sections stay hidden. Clicking a symbol
 * selects its element, marks the symbol in every equation and marks the row of its own equation. */
const props = withDefaults(
  defineProps<{
    index: ReportIndex;
    location: string;
    embedded?: boolean;
    allowCode?: boolean;
    searchTarget?: EquationSearchTarget | null;
  }>(),
  { allowCode: true, searchTarget: null },
);
const emit = defineEmits<{ "symbol-select": [pk: string] }>();
const view = useReportView();
const filter = useReportFilter();
const navigation = usePanelNavigation();
const heading = computed(() => (props.embedded ? (navigation?.target.value ?? null) : null));

const system = computed(() => props.index.odeSystem);
const failure = computed(() =>
  props.index.odeError === null ? null : new AppError(props.index.odeError),
);
const selected = computed(() => view.state.value.pk);
const modelId = computed(() => props.index.equationModel?.id ?? null);
const equations = conceptEntry("equations");
const equationsKey = conceptKey("equations");
const unsupported = conceptEntry("odeUnsupported");
const unsupportedKey = conceptKey("odeUnsupported");

const SECTIONS = [
  ["functions", "odeFunctions"],
  ["assignments", "odeAssignments"],
  ["reactions", "reactionRates"],
  ["odes", "odeSystem"],
  ["initial", "odeInitial"],
  ["algebraic", "odeAlgebraic"],
] as const;
const WORKSPACE_SECTIONS = [
  SECTIONS[3],
  SECTIONS[4],
  SECTIONS[5],
  SECTIONS[2],
  SECTIONS[1],
  SECTIONS[0],
];
const SELECTION_SETTLE_MS = 200;

interface ExpansionPage {
  loading?: boolean;
  error?: boolean;
  limited?: number;
  lines?: Map<number, string[]>;
}

interface SectionRows {
  field: OdeSection;
  concept: string;
  rows: (OdeEquation | OdeEvent)[];
  mixed?: boolean;
}

interface FilteredSection extends SectionRows {
  total: number;
  positions: number[] | null;
  matches: ReadonlySet<number> | null;
}

interface EquationLocation {
  field: OdeSection;
  position: number;
}

export interface EquationSearchTarget extends EquationLocation {
  pk: string;
  entry: string | null;
}

/** The format whose code the view shows, null for the math. */
const code = computed(() => view.state.value.code);
const executable = computed(
  () => code.value !== null && ["python", "diffrax", "julia", "r"].includes(code.value),
);
const simulation = useSimulation();
// The Math shows a draw the simulation draws; the code of an executable format cannot draw it.
const diagnostics = computed(() =>
  executable.value
    ? [...(system.value?.unsupported ?? []), ...(system.value?.exportWarnings ?? [])]
    : withoutDrawn(system.value?.unsupported ?? [], simulation?.drawnPks.value ?? new Set()),
);
const notice = computed(() =>
  executable.value ? conceptEntry("odeExportLimitations") : unsupported,
);
const noticeKey = computed(() =>
  executable.value ? conceptKey("odeExportLimitations") : unsupportedKey,
);

const sections = computed<SectionRows[]>(() => {
  const current = system.value;
  if (!current) return [];
  const order = props.embedded ? WORKSPACE_SECTIONS : SECTIONS;
  const result: SectionRows[] = order.map(([field, concept]) => {
    const rows = current[field] ?? [];
    return { field, concept, rows, mixed: new Set(rows.map((row) => row.origin)).size > 1 };
  });
  if (current.events?.length) {
    result.push({ field: "events", concept: "odeEvents", rows: current.events });
  }
  return result.filter((section) => section.rows.length > 0);
});

const displayedSections = computed<FilteredSection[]>(() => {
  const current = filter.value;
  const matches = current?.get(props.index.location)?.equations;
  return sections.value.flatMap<FilteredSection>((section) => {
    const total = section.rows.length;
    if (current === null) return [{ ...section, total, positions: null, matches: null }];
    const matched = matches?.get(section.field);
    if (!matched?.size) return [];
    const positions = [...matched]
      .filter((position) => position >= 0 && position < total)
      .sort((left, right) => left - right);
    if (!positions.length) return [];
    return [
      {
        ...section,
        rows: positions.map((position) => section.rows[position]!),
        total,
        positions,
        matches: matched,
      },
    ];
  });
});

const ranges = ref<Partial<Record<OdeSection, { start: number; end: number }>>>({});
const lists = new Map<OdeSection, InstanceType<typeof EquationList>>();
const collapsed = ref<Partial<Record<OdeSection, boolean>>>({});
const showInitialHints = ref(true);
const valuesKey = "sbml4humans.equation-values";
const showValues = ref(readStorage(valuesKey) !== "false");
watch(showValues, (value) => writeStorage(valuesKey, String(value)));
const { choices: expansion, plan: expansionPlan } = useEquationExpansion(() => props.index);
const expandedPages = ref<Partial<Record<ExpandableSection, ExpansionPage>>>({});
const groupChoice = ref("");
const optionSections = computed(() => displayedSections.value.map(({ field }) => field));
const groupOptions = computed(() => [
  { value: "", label: "Section" },
  ...displayedSections.value.map(({ field, concept, rows, total, positions }) => ({
    value: field,
    label: `${conceptEntry(concept)?.label ?? concept} (${positions ? `${rows.length}/${total}` : total})`,
  })),
]);
watch(system, () => {
  ranges.value = {};
  collapsed.value = {};
  groupChoice.value = "";
});

const visibleSections = computed(() =>
  displayedSections.value.map((section) => ({
    ...section,
    expansion:
      expandable(section.field) && expansion.value[section.field]
        ? expandedPages.value[section.field]
        : null,
    collapsed: !!collapsed.value[section.field],
  })),
);

function expandedRow(row: OdeEquation | OdeEvent, field: OdeSection, position: number) {
  const lines =
    expandable(field) && expansion.value[field]
      ? expandedPages.value[field]?.lines?.get(position)
      : undefined;
  return lines && !("trigger" in row) ? { ...row, lines } : row;
}

function setList(field: OdeSection, list: InstanceType<typeof EquationList> | null): void {
  if (list) lists.set(field, list);
  else lists.delete(field);
}

function locationKey(field: OdeSection, position: number): string {
  return `${field}:${position}`;
}

/** An element's own equation takes precedence over equations that use its symbol. */
const ownLocations = computed(() => {
  const locations = new Map<string, EquationLocation>();
  for (const { field, rows } of sections.value) {
    rows.forEach((row, position) => {
      const location = { field, position };
      const pks =
        "trigger" in row
          ? [row.event, ...(row.assignments ?? []).map((r) => r.variable)]
          : [row.variable];
      for (const pk of pks) {
        if (pk && !locations.has(pk)) locations.set(pk, location);
      }
    });
  }
  return locations;
});

const linkedLocations = computed(() => {
  const locations = new Map<string, EquationLocation>();
  const link = /\\htmlData\{pk=([^},]+)\}/g;
  for (const { field, rows } of sections.value) {
    rows.forEach((row, position) => {
      const location = { field, position };
      function addLinks(latex: string | null | undefined): void {
        if (!latex) return;
        for (const match of latex.matchAll(link)) {
          const pk = match[1]!;
          if (!locations.has(pk)) locations.set(pk, location);
        }
      }
      function addEquation(equation: OdeEquation): void {
        addLinks(equation.lhs);
        equation.lines.forEach(addLinks);
      }
      if ("trigger" in row) {
        for (const part of [row.trigger, row.delay, row.priority]) addLinks(part);
        row.assignments?.forEach(addEquation);
      } else addEquation(row);
    });
  }
  return locations;
});

const selectionLocation = computed<EquationLocation | null>(() => {
  if (code.value || !selected.value) return null;
  const pk = selected.value;
  const target = props.searchTarget;
  if (
    target?.pk === pk &&
    target.entry === props.index.location &&
    system.value?.[target.field]?.[target.position]
  ) {
    return target;
  }
  const element = props.index.get(pk);
  if (!element || element.sbmlType === "Model" || element.sbmlType === "SBMLDocument") return null;
  const related = ownLocations.value.get(pk) ?? linkedLocations.value.get(pk);
  if (related) return related;
  const holder = props.index.holderOf(pk);
  return holder
    ? (ownLocations.value.get(holder) ?? linkedLocations.value.get(holder) ?? null)
    : null;
});
const selectionKey = computed(() => {
  const location = selectionLocation.value;
  return location ? locationKey(location.field, location.position) : null;
});

/** A selection still addresses the original equation when a search removes earlier rows. */
const selectedPosition = computed(() => {
  const location = selectionLocation.value;
  if (!location) return null;
  const section = displayedSections.value.find(({ field }) => field === location.field);
  if (!section) return null;
  const positions = section.positions;
  if (!positions) return location.position;
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle]! < location.position) low = middle + 1;
    else high = middle;
  }
  return positions[low] === location.position ? low : null;
});

interface ExpansionWindow {
  plan: string;
  starts: number[];
  total: number;
  matches: ReadonlySet<number> | null;
  inlineAssignments: boolean;
}

interface ExpansionBatch {
  lines: Map<number, string[]>;
  limited: number[];
}

function watchExpansion(field: ExpandableSection): void {
  const cache = new Map<number, ExpansionBatch>();
  let cachePlan: string | undefined;
  let cacheAssignments: boolean | undefined;
  const request = computed<ExpansionWindow | null>((previous) => {
    const plan = expansionPlan.value;
    const section = displayedSections.value.find((current) => current.field === field);
    const range = ranges.value[field];
    if (
      !plan ||
      !section ||
      !range ||
      !expansion.value[field] ||
      code.value ||
      collapsed.value[field]
    )
      return null;

    const end = Math.min(range.end, section.rows.length);
    if (range.start >= end) return null;
    const batchStarts = new Set<number>();
    if (section.positions) {
      for (let position = range.start; position < end; position++)
        batchStarts.add(expansionBatchStart(section.positions[position]!));
    } else {
      for (let start = expansionBatchStart(range.start); start < end; start += EXPANSION_BATCH_SIZE)
        batchStarts.add(start);
    }
    const starts = [...batchStarts];
    const inlineAssignments = expansion.value.reactions;
    if (
      previous?.plan === plan &&
      previous.total === section.total &&
      previous.matches === section.matches &&
      previous.inlineAssignments === inlineAssignments &&
      previous.starts.length === starts.length &&
      previous.starts.every((start, index) => start === starts[index])
    )
      return previous;
    return { plan, starts, total: section.total, matches: section.matches, inlineAssignments };
  });

  watch(request, async (target, _, onCleanup) => {
    if (!target) {
      expandedPages.value[field] = undefined;
      return;
    }
    if (cachePlan !== target.plan || cacheAssignments !== target.inlineAssignments) {
      cache.clear();
      cachePlan = target.plan;
      cacheAssignments = target.inlineAssignments;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const { matches } = target;
    const lines = new Map<number, string[]>();
    let limited = 0;
    function include(start: number, batch: ExpansionBatch): void {
      // Older batches can leave the history cache while remaining visible in this window.
      cache.delete(start);
      cache.set(start, batch);
      if (cache.size > 8) cache.delete(cache.keys().next().value!);
      for (const [position, value] of batch.lines) {
        if (!matches || matches.has(position)) lines.set(position, value);
      }
      for (const position of batch.limited) {
        if (!matches || matches.has(position)) limited += 1;
      }
    }
    const missing = target.starts.filter((start) => {
      const batch = cache.get(start);
      if (!batch) return true;
      include(start, batch);
      return false;
    });
    function publish(loading: boolean, error = false): void {
      expandedPages.value[field] = { lines: new Map(lines), limited, loading, error };
    }

    publish(missing.length > 0);
    try {
      for (const [index, start] of missing.entries()) {
        const rows = await expandEquations(
          target.plan,
          {
            section: field,
            start,
            count: Math.min(EXPANSION_BATCH_SIZE, target.total - start),
            inlineRates: field === "odes",
            inlineAssignments: target.inlineAssignments,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const batch: ExpansionBatch = { lines: new Map(), limited: [] };
        for (const row of rows) {
          if (row.lines === null) batch.limited.push(row.position);
          else batch.lines.set(row.position, row.lines);
        }
        include(start, batch);
        publish(index + 1 < missing.length);
      }
    } catch {
      if (!controller.signal.aborted) publish(false, true);
    }
  });
}

watchExpansion("odes");
watchExpansion("reactions");

/** The mark of the symbols of the selected element: a rule of a stylesheet of this view, so that
 * a row which renders later is marked as well. A pk is a string of the report, quoted with
 * `CSS.escape`. */
const markStyle = computed(() => {
  const pk = selected.value;
  if (!pk || typeof CSS === "undefined") return "";
  const highlight = "var(--color-selected)";
  return `[data-testid="equations-view"] .katex [data-pk="${CSS.escape(pk)}"] { background-color: ${highlight}; border-radius: 2px; box-shadow: var(--selection-symbol-shadow); }`;
});

function selectSymbol(pk: string): void {
  if (!props.index.has(pk)) return;
  emit("symbol-select", pk);
  void view.select(pk);
}

function onClick(event: MouseEvent): void {
  const pk = equationSymbol(event.target)?.dataset.pk;
  if (pk) selectSymbol(pk);
}

const root = ref<HTMLElement | null>(null);

/** The rows above a selection can grow when their KaTeX renders. Follow those changes until the
 * newly visible rows settle, or until the reader takes over the scroll. */
function revealContent(
  container: HTMLElement,
  row: Element,
  block: "start" | "center",
): () => void {
  const reveal = () => row.scrollIntoView?.({ block, inline: "nearest" });
  reveal();
  const Observer = container.ownerDocument.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
  if (!Observer) return () => {};

  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    container.removeEventListener("wheel", stop);
    container.removeEventListener("pointerdown", stop);
    container.removeEventListener("keydown", stop);
  };
  const observer = new Observer(() => {
    if (!container.contains(row)) return stop();
    reveal();
    clearTimeout(timer);
    timer = setTimeout(stop, SELECTION_SETTLE_MS);
  });
  let timer = setTimeout(stop, SELECTION_SETTLE_MS);
  container.addEventListener("wheel", stop, { passive: true });
  container.addEventListener("pointerdown", stop, { passive: true });
  container.addEventListener("keydown", stop);
  const selectedSection = row.closest("section");
  for (const section of container.querySelectorAll("section")) {
    observer.observe(section);
    if (section === selectedSection) break;
  }
  return stop;
}

let stopScroll = () => {};
onBeforeUnmount(() => stopScroll());
watch(
  () => navigation?.document?.value,
  () => stopScroll(),
);

async function jumpToGroup(field: string): Promise<void> {
  const section = displayedSections.value.find((group) => group.field === field);
  if (!section) return;
  groupChoice.value = field;
  navigation?.open();
  stopScroll();
  collapsed.value[section.field] = false;
  await nextTick();
  if (groupChoice.value !== field) return;
  groupChoice.value = "";
  const container = root.value;
  const title = container?.querySelector(`[data-testid="equations-${section.concept}"] h3`);
  if (container && title) stopScroll = revealContent(container, title, "start");
}

function selectFormat(format: OdeFormat | null): void {
  navigation?.open();
  void view.setCode(format);
}

watch(
  [root, selected, selectionLocation, selectedPosition],
  async ([container, pk, location, position], _previous, onCleanup) => {
    stopScroll();
    if (!container || !location || position === null) return;
    if (props.embedded) {
      collapsed.value[location.field] = false;
    }
    await nextTick();
    const current = () =>
      root.value === container &&
      selected.value === pk &&
      selectionLocation.value === location &&
      selectedPosition.value === position;
    if (!current()) return;
    await lists.get(location.field)?.reveal(position);
    if (!current()) return;
    const row = container.querySelector(
      `[data-equation-location="${locationKey(location.field, location.position)}"]`,
    );
    if (!row) return;
    const stop = revealContent(container, row, "center");
    stopScroll = stop;
    onCleanup(stop);
  },
  { flush: "post" },
);
</script>

<template>
  <div
    ref="root"
    class="flex min-h-0 flex-1 flex-col"
    :class="[code ? 'overflow-hidden' : 'overflow-y-auto', { 'min-w-0': embedded }]"
    data-testid="equations-view"
    @click="onClick"
  >
    <component :is="'style'" v-if="markStyle">{{ markStyle }}</component>
    <Teleport :to="heading ?? 'body'" :disabled="!heading">
      <div
        class="flex min-w-0 items-center"
        :class="
          heading
            ? 'gap-1 text-xs [&_select]:max-w-28'
            : embedded
              ? 'sticky top-0 z-20 shrink-0 gap-x-2 border-b border-gray-200 bg-gray-50 px-2 py-0.5 text-xs'
              : 'flex-wrap gap-x-3 gap-y-1 border-b border-gray-200 px-4 py-2 text-sm'
        "
      >
        <span v-if="!embedded" class="font-semibold first-letter:uppercase">{{
          equations?.label
        }}</span>
        <HelpButton
          v-if="equationsKey"
          :help-key="equationsKey"
          :label="equations?.label ?? ''"
          :size="embedded ? 'sm' : 'md'"
        />
        <ElementLink
          v-if="!embedded && index.equationModel"
          :pk="index.equationModel!.pk"
          :label="modelId"
          mark
        />
        <SelectInput
          v-if="embedded && !code && displayedSections.length"
          :model-value="groupChoice"
          :options="groupOptions"
          aria-controls="equations-panel"
          aria-label="Jump to equation section"
          size="xs"
          data-testid="equations-group"
          @update:model-value="jumpToGroup"
        />
        <EquationOptions
          v-model:show-values="showValues"
          :index="index"
          :sections="code ? [] : optionSections"
          :icon-only="embedded"
        />
        <button
          v-if="showValues && !code && system?.odes?.length"
          type="button"
          class="inline-flex min-h-5 shrink-0 items-center gap-1 rounded border border-gray-300 px-1.5 text-xs hover:bg-gray-100"
          :class="showInitialHints ? 'bg-gray-100 text-gray-900' : 'bg-white text-gray-500'"
          aria-label="Show initial value hints"
          title="Show initial value hints"
          :aria-pressed="showInitialHints"
          data-testid="equation-initial-hints-toggle"
          @click="showInitialHints = !showInitialHints"
        >
          <span class="font-mono" aria-hidden="true">t₀</span>
          <span v-if="!embedded" aria-hidden="true">Initial value hints</span>
        </button>
        <EquationTabs
          v-if="index.equationModel"
          class="ml-auto"
          :class="{ '[&>span]:max-w-full': heading }"
          :code="code"
          panel="equations-panel"
          :compact="embedded"
          :allow-code="allowCode"
          @select="selectFormat"
        />
      </div>
    </Teleport>
    <ErrorState v-if="failure && !code" :error="failure" />
    <template v-else-if="system || code">
      <div
        v-if="diagnostics.length && code !== 'antimony'"
        class="rounded border border-amber-300 bg-amber-50 text-amber-900"
        :class="embedded ? 'mx-2 my-1 px-2 py-1 text-xs' : 'mx-4 mt-3 px-3 py-2 text-sm'"
        data-testid="equations-unsupported"
      >
        <span class="flex items-baseline gap-2 font-semibold">
          <span class="first-letter:uppercase">{{ notice?.label }}</span>
          <HelpButton v-if="noticeKey" :help-key="noticeKey" :label="notice?.label ?? ''" />
        </span>
        <p class="first-letter:uppercase">{{ notice?.summary }}</p>
        <ul class="mt-1 list-disc pl-5">
          <li v-for="(item, k) in diagnostics" :key="k">
            {{ item.kind }}
            <ElementLink v-if="item.element" :pk="item.element" mark />
          </li>
        </ul>
      </div>
      <div
        id="equations-panel"
        class="flex min-h-0 flex-1 flex-col"
        :role="embedded ? 'region' : 'tabpanel'"
        :aria-labelledby="tabId(code)"
      >
        <template v-if="code">
          <div
            v-if="filter !== null"
            class="flex min-h-7 shrink-0 items-center gap-2 border-b border-gray-200 px-2 text-xs text-gray-600"
            data-testid="equations-code-filter-status"
          >
            <span>Source shown in full</span>
            <button type="button" class="text-link hover:underline" @click="selectFormat(null)">
              Filter Math
            </button>
          </div>
          <EquationCode
            :index="index"
            :format="code"
            :location="location"
            :show-values="showValues"
          />
        </template>
        <div v-else class="shrink-0" data-equation-sections>
          <p
            v-if="filter !== null && !visibleSections.length"
            class="px-3 py-2 text-xs text-gray-500"
            data-testid="equations-no-filter-results"
          >
            No equations match this search.
          </p>
          <EquationSection
            v-for="section in visibleSections"
            :key="section.field"
            :concept="section.concept"
            :count="section.total"
            :matched="section.positions === null ? undefined : section.rows.length"
            :compact="embedded"
            :collapsed="section.collapsed"
            @toggle="collapsed[section.field] = !section.collapsed"
          >
            <p
              v-if="
                section.expansion?.loading || section.expansion?.error || section.expansion?.limited
              "
              role="status"
              class="px-2 py-1 text-xs text-gray-500"
            >
              <template v-if="section.expansion.loading">Expanding equations…</template>
              <template v-else-if="section.expansion.error"
                >Could not expand these equations.</template
              >
              <template v-else>
                {{ section.expansion.limited }}
                {{ section.expansion.limited === 1 ? "equation exceeds" : "equations exceed" }}
                the expansion limit and
                {{ section.expansion.limited === 1 ? "remains" : "remain" }} compact.
              </template>
            </p>
            <EquationList
              :ref="
                (list) => setList(section.field, list as InstanceType<typeof EquationList> | null)
              "
              :rows="section.rows"
              :positions="section.positions"
              :scroller="root"
              :compact="embedded"
              @range="ranges[section.field] = $event"
            >
              <template #default="{ row, position }">
                <EquationEvent
                  v-if="'trigger' in row"
                  :event="row"
                  :selected="selected"
                  :compact="embedded"
                  :symbol-index="index"
                  :data-equation-location="locationKey(section.field, position)"
                  :class="{
                    'bg-selected selection-row':
                      selectionKey === locationKey(section.field, position),
                  }"
                />
                <EquationRow
                  v-else
                  :equation="expandedRow(row, section.field, position) as OdeEquation"
                  :original="row"
                  :expansion-target="expansionPosition(row, section.field, position)"
                  :selected="
                    (!!selected && row.variable === selected) ||
                    selectionKey === locationKey(section.field, position)
                  "
                  :show-origin="section.mixed"
                  :show-live-value="
                    showValues &&
                    (section.field === 'odes' ||
                      section.field === 'assignments' ||
                      section.field === 'reactions' ||
                      section.field === 'initial')
                  "
                  :initial-value="
                    showValues &&
                    showInitialHints &&
                    section.field === 'odes' &&
                    row.variable &&
                    index.has(row.variable)
                      ? initialValueFor(system, row.variable)
                      : undefined
                  "
                  :compact="embedded"
                  :symbol-index="index"
                  :data-equation-location="locationKey(section.field, position)"
                />
              </template>
            </EquationList>
          </EquationSection>
        </div>
      </div>
    </template>
    <EquationSymbolInspector v-if="!code" :host="root" :index="index" @select="selectSymbol" />
  </div>
</template>
