<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";

import EquationOptions from "@/components/equations/EquationOptions.vue";
import EquationRow from "@/components/equations/EquationRow.vue";
import EquationSymbolInspector from "@/components/equations/EquationSymbolInspector.vue";
import { expandEquations, type ExpandedEquation } from "@/parsing/reader";
import { useReportIndex } from "@/report/context";
import {
  EXPANSION_BATCH_SIZE,
  expandable,
  expansionBatchStart,
  expansionPosition,
  type ExpandableSection,
  useEquationExpansion,
} from "@/report/equation-expansion";
import { equationSymbol } from "@/report/equation-symbols";
import { conceptEntry, type GlossaryEntry } from "@/report/glossary";
import type { EquationOf, OdeSection } from "@/report/index";
import { useReportView } from "@/report/view";

/** The equations of an element in the inspector: the ODE of a state, the rate of a reaction, an
 * assignment, an initial value, with the heading of their section and a link to the view of the
 * equations, which opens with the element selected. */
const props = withDefaults(defineProps<{ pk: string; compact?: boolean; active?: boolean }>(), {
  active: true,
});
const index = useReportIndex();
const view = useReportView();
const root = ref<HTMLElement | null>(null);
const { choices, plan } = useEquationExpansion(() => index.value);

const CONCEPTS: Record<OdeSection, string> = {
  odes: "odeSystem",
  reactions: "reactionRates",
  assignments: "odeAssignments",
  algebraic: "odeAlgebraic",
  functions: "odeFunctions",
  initial: "odeInitial",
  events: "odeEvents",
};

const equations = computed(() => index.value?.equationsOf(props.pk) ?? []);
const equationSections = computed(() => equations.value.map(({ section }) => section));
const entry: GlossaryEntry | undefined = conceptEntry("equations");
const showLink = computed(() => view.state.value.view !== "equations");

interface Batch {
  section: ExpandableSection;
  start: number;
  positions: Set<number>;
}

const request = computed(() => {
  const source = index.value?.odeSystem;
  const expansionPlan = plan.value;
  if (!props.active || !source || !expansionPlan) return null;
  const batches = new Map<string, Batch>();
  for (const { section, position } of equations.value) {
    if (!expandable(section) || !choices.value[section]) continue;
    const start = expansionBatchStart(position);
    const key = `${section}:${start}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { section, start, positions: new Set() };
      batches.set(key, batch);
    }
    batch.positions.add(position);
  }
  return batches.size
    ? { source, expansionPlan, batches, inlineAssignments: choices.value.reactions }
    : null;
});

interface ExpansionState {
  lines?: Map<string, string[]>;
  loading?: boolean;
  error?: boolean;
  limited?: number;
}

const expanded = shallowRef<ExpansionState>({});
const cache = new Map<string, ExpandedEquation[]>();
let cachePlan = "";
let cacheRules = false;
watch(
  request,
  async (target, _, onCleanup) => {
    expanded.value = {};
    if (!target) return;
    if (cachePlan !== target.expansionPlan || cacheRules !== target.inlineAssignments) {
      cache.clear();
      cachePlan = target.expansionPlan;
      cacheRules = target.inlineAssignments;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const lines = new Map<string, string[]>();
    let limited = 0;
    try {
      for (const [key, { section, start, positions }] of target.batches) {
        let rows = cache.get(key);
        if (!rows) {
          expanded.value = { loading: true };
          rows = await expandEquations(
            target.expansionPlan,
            {
              section,
              start,
              count: Math.min(EXPANSION_BATCH_SIZE, target.source[section]!.length - start),
              inlineRates: section === "odes",
              inlineAssignments: target.inlineAssignments,
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
        }
        cache.delete(key);
        cache.set(key, rows);
        if (cache.size > 8) cache.delete(cache.keys().next().value!);
        for (const row of rows) {
          if (!positions.has(row.position)) continue;
          if (row.lines === null) limited += 1;
          else lines.set(`${section}:${row.position}`, row.lines);
        }
      }
      expanded.value = { lines, limited };
    } catch {
      if (!controller.signal.aborted) expanded.value = { error: true };
    }
  },
  { immediate: true },
);

function presentation({ section, position, equation }: EquationOf) {
  const lines = expanded.value.lines?.get(`${section}:${position}`);
  return lines ? { ...equation, lines } : equation;
}

function sectionLabel(section: OdeSection): string {
  return conceptEntry(CONCEPTS[section])?.label ?? section;
}

function show(): void {
  void view.setView("equations");
}

/** A symbol of an equation selects its element, as in the view of the equations. */
function onClick(event: MouseEvent): void {
  const pk = equationSymbol(event.target)?.dataset.pk;
  if (pk && index.value?.has(pk)) void view.select(pk);
}
</script>

<template>
  <section
    v-if="equations.length"
    ref="root"
    class="flex flex-col gap-1"
    :class="{ 'pt-4': !compact }"
    data-testid="equation-block"
    @click="onClick"
  >
    <div
      v-if="!compact || showLink"
      class="flex items-center gap-2"
      :class="{ 'workspace-section-header': !compact }"
    >
      <!-- the heading of the attributes above it, the words of the glossary -->
      <h3 v-if="!compact" class="text-xs font-semibold tracking-wide text-gray-500 uppercase">
        {{ entry?.label }}
      </h3>
      <button
        v-if="showLink"
        type="button"
        class="text-xs text-link hover:underline"
        data-testid="equation-block-show"
        @click="show"
      >
        show in {{ entry?.label }}
      </button>
      <EquationOptions v-if="!compact" :index="index" :sections="equationSections" />
    </div>
    <p
      v-if="expanded.loading || expanded.error || expanded.limited"
      class="text-xs text-gray-500"
      role="status"
    >
      <template v-if="expanded.loading">Expanding equations…</template>
      <template v-else-if="expanded.error">Could not expand these equations.</template>
      <template v-else-if="expanded.limited === 1">
        1 equation exceeds the expansion limit and remains compact.
      </template>
      <template v-else>
        {{ expanded.limited }} equations exceed the expansion limit and remain compact.
      </template>
    </p>
    <div
      v-for="(row, k) in equations"
      :key="k"
      :class="
        compact ? 'min-w-0 border-t border-gray-100' : 'rounded border border-gray-200 bg-white'
      "
    >
      <div
        :class="
          compact
            ? 'text-[11px] text-gray-500 first-letter:uppercase'
            : 'px-2 pt-1 text-xs text-gray-500 first-letter:uppercase'
        "
      >
        {{ sectionLabel(row.section) }}
      </div>
      <EquationRow
        :equation="presentation(row)"
        :original="row.equation"
        :expansion-target="
          active ? expansionPosition(row.equation, row.section, row.position) : undefined
        "
        :compact="compact"
        :symbol-index="index"
      />
    </div>
    <EquationSymbolInspector v-if="active" :host="root" :index="index" @select="view.select" />
  </section>
</template>
