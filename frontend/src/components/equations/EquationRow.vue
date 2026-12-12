<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";

import type { OdeEquation } from "@/api/types";
import EquationOptions from "@/components/equations/EquationOptions.vue";
import EquationLiveValue from "@/components/equations/EquationLiveValue.vue";
import type { ExpandedEquation } from "@/parsing/reader";
import { type ExpansionPosition, useEquationExpansion } from "@/report/equation-expansion";
import { vEquationSymbols } from "@/report/equation-symbols";
import type { ReportIndex } from "@/report/index";
import { equationLhs, initialExpressionLatex, type InitialValue } from "@/report/initial-values";
import { elementLabel } from "@/report/label";
import { renderLatex } from "@/report/latex";
import { useSimulation } from "@/report/simulation";

/** An equation of the differential equations: its left hand side, `=` and its right hand side,
 * the lines of a long sum one below the other. The symbols are the links of KaTeX the model reader
 * writes, which the view selects by their `data-pk`.
 *
 * A model with thousands of reactions has thousands of rows, and KaTeX renders one in about a
 * millisecond: a row renders when it comes near the visible part of its scroll, before that it
 * shows its LaTeX as quiet text of about its height. A row whose LaTeX is longer than
 * `MAX_LATEX_LENGTH` stays text until "render formula" renders it. */
const props = defineProps<{
  equation: OdeEquation;
  selected?: boolean;
  showOrigin?: boolean;
  compact?: boolean;
  symbolIndex?: ReportIndex | null;
  expansionTarget?: ExpansionPosition;
  original?: OdeEquation;
  initialValue?: InitialValue;
  showLiveValue?: boolean;
}>();
const simulation = useSimulation();
const { choices, override, expandOne } = useEquationExpansion(() => props.symbolIndex ?? null);
const customization = computed(() => override(props.expansionTarget));
const effective = computed(() => ({ ...choices.value, ...customization.value }));
const independent = computed(() => {
  const section = props.expansionTarget?.section;
  return (
    !!customization.value &&
    !!section &&
    (effective.value[section] !== choices.value[section] ||
      (section === "odes" &&
        effective.value.odes &&
        effective.value.reactions !== choices.value.reactions))
  );
});
const variant = shallowRef<ExpandedEquation>();
const status = ref<"pending" | "failed" | null>(null);

watch(
  [
    independent,
    () => effective.value.odes,
    () => effective.value.reactions,
    () => props.expansionTarget?.section,
    () => props.expansionTarget?.position,
    () => props.symbolIndex,
  ],
  async (_, __, onCleanup) => {
    variant.value = undefined;
    status.value = null;
    const row = props.expansionTarget;
    if (!independent.value || !row || !effective.value[row.section]) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    status.value = "pending";
    try {
      const result = await expandOne(row, effective.value, controller.signal);
      if (controller.signal.aborted) return;
      variant.value = result;
      status.value = null;
    } catch {
      if (!controller.signal.aborted) status.value = "failed";
    }
  },
  { immediate: true },
);

const displayed = computed(() => {
  if (!independent.value || !props.original) return props.equation;
  const lines = variant.value?.lines;
  return lines ? { ...props.original, lines } : props.original;
});
const message = computed(() => {
  if (status.value === "pending") return "Expanding equation…";
  if (status.value === "failed") return "Could not expand this equation.";
  if (independent.value && variant.value?.lines === null)
    return "This equation exceeds the expansion limit and remains compact.";
  return null;
});

const root = ref<HTMLElement | null>(null);
const near = ref(typeof IntersectionObserver === "undefined");
const unlimited = ref(false);
let observer: IntersectionObserver | null = null;

onMounted(() => {
  if (near.value || !root.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        near.value = true;
        observer?.disconnect();
        observer = null;
      }
    },
    { rootMargin: "600px 0px" },
  );
  observer.observe(root.value);
});
onBeforeUnmount(() => observer?.disconnect());

/** The right hand side: one line, or the lines aligned at their start, a line after the first
 * indented and beginning with its sign. */
const rhs = computed(() => {
  const lines = displayed.value.lines;
  if (lines.length <= 1) return lines[0] ?? "";
  return `\\begin{aligned} &${lines.map((line) => `\\mathrm{${line}}`).join(" \\\\ &\\quad ")}\\end{aligned}`;
});

const lhs = computed(() => equationLhs(displayed.value));
const lhsHtml = computed(() =>
  near.value
    ? renderLatex(`\\displaystyle ${lhs.value} =`, {
        links: true,
        unlimited: unlimited.value,
      })
    : null,
);
const rhsHtml = computed(() =>
  near.value
    ? renderLatex(`\\displaystyle ${rhs.value}`, { links: true, unlimited: unlimited.value })
    : null,
);
const rendered = computed(() => lhsHtml.value !== null && rhsHtml.value !== null);
const hintLabel = computed(() =>
  elementLabel(props.symbolIndex ?? null, props.equation.variable ?? ""),
);
const initialized = computed(() =>
  ["initial_value", "initial_assignment"].includes(props.equation.origin),
);
const liveSample = computed(() => {
  const variable = props.equation.variable;
  if (
    simulation?.opened?.value === false ||
    !props.showLiveValue ||
    !variable ||
    !props.symbolIndex?.has(variable)
  )
    return undefined;
  const initial = simulation?.initialEquationValuesByPk?.value.get(variable);
  const sample = initialized.value
    ? initial === undefined
      ? undefined
      : { value: initial, time: 0 }
    : simulation?.valuesByPk.value.get(variable);
  return sample && Number.isFinite(sample.value) && Number.isFinite(sample.time)
    ? sample
    : undefined;
});
const hintHtml = computed(() => {
  if (!near.value || props.initialValue?.kind !== "expression") return null;
  const latex = initialExpressionLatex(props.initialValue.equation, 280);
  return latex ? renderLatex(latex) : null;
});

/** The seed of the draw of distrib of an initial assignment which the simulation draws. */
const drawSeed = computed(() =>
  props.equation.origin === "initial_assignment" &&
  props.equation.variable &&
  simulation?.drawnPks.value.has(props.equation.variable)
    ? simulation.drawSeed.value
    : undefined,
);

/** The origin of the equation in words, `assignment rule` for `assignment_rule`, shown where the
 * equations of a section have more than one origin: where all have the same it says nothing. */
const origin = computed(() => props.equation.origin.replaceAll("_", " "));
</script>

<template>
  <div
    ref="root"
    class="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)_auto] items-center"
    :class="[
      compact ? 'min-h-6 gap-x-1 px-1.5 text-xs leading-tight' : 'gap-x-2 px-4',
      selected ? 'bg-selected selection-row' : 'hover:bg-gray-50',
      { '@container': initialValue },
    ]"
    :data-equation-of="equation.variable ?? undefined"
    data-testid="equation-row"
  >
    <template v-if="rendered">
      <!-- Keep invisible KaTeX positioning struts from intercepting the next row's links. -->
      <!-- eslint-disable vue/no-v-html -->
      <span
        v-equation-symbols="symbolIndex"
        class="text-right"
        :class="{ 'overflow-clip py-1': compact }"
        data-testid="equation-lhs"
        v-html="lhsHtml"
      />
      <!-- a scroll box clips both axes: its padding holds the fractions of KaTeX, which reach
      beyond the line box -->
      <span
        v-equation-symbols="symbolIndex"
        class="min-w-0 overflow-x-auto"
        :class="compact ? 'py-0.5' : 'py-1.5'"
        data-testid="equation-rhs"
        v-html="rhsHtml"
      />
      <!-- eslint-enable vue/no-v-html -->
    </template>
    <template v-else>
      <span class="truncate text-right font-mono text-xs text-gray-400">{{ lhs }} =</span>
      <span class="flex min-w-0 flex-col items-start" :class="compact ? 'gap-0.5' : 'gap-1'">
        <span class="w-full truncate font-mono text-xs text-gray-400">{{ rhs }}</span>
        <button
          v-if="near && !unlimited"
          type="button"
          class="text-xs text-link hover:underline"
          data-testid="equation-render"
          @click.stop="unlimited = true"
        >
          render formula
        </button>
      </span>
    </template>
    <div
      v-if="showOrigin || expansionTarget || initialValue || liveSample || drawSeed !== undefined"
      class="flex min-w-0 items-center justify-end gap-1"
    >
      <EquationLiveValue
        v-if="liveSample"
        :label="hintLabel ?? equation.variable ?? ''"
        :value="liveSample.value"
        :time="liveSample.time"
        :initial="initialized"
      />
      <button
        v-else-if="initialValue"
        type="button"
        class="inline-flex min-w-0 max-w-[min(8rem,33cqw)] items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 text-[0.6875rem] text-gray-600 hover:bg-gray-200 hover:text-gray-900"
        :aria-label="`Inspect initial ${initialValue.kind === 'expression' ? 'expression' : 'value'} of ${hintLabel ?? equation.variable}`"
        :data-initial-symbol="equation.variable"
        aria-keyshortcuts="ArrowDown"
        data-testid="equation-initial-hint"
      >
        <span class="shrink-0 font-mono" aria-hidden="true">t₀</span>
        <span v-if="initialValue.kind === 'missing'" class="truncate">not specified</span>
        <template v-else-if="initialValue.kind === 'literal'">
          <span aria-hidden="true">=</span>
          <span class="truncate font-mono">{{ initialValue.value }}</span>
        </template>
        <template v-else>
          <span aria-hidden="true">:=</span>
          <!-- eslint-disable vue/no-v-html -->
          <span v-if="hintHtml" class="truncate" v-html="hintHtml" />
          <!-- eslint-enable vue/no-v-html -->
          <span v-else class="truncate">expression</span>
        </template>
      </button>
      <span
        v-if="drawSeed !== undefined"
        class="rounded bg-gray-100 whitespace-nowrap text-gray-700"
        :class="compact ? 'px-1 text-[.625rem]' : 'px-1.5 text-xs'"
        :title="`The simulation draws this initial value once from its distribution, with the seed ${drawSeed}; every run starts from the same draw.`"
        data-testid="equation-drawn"
        >drawn (seed {{ drawSeed }})</span
      >
      <span
        v-if="showOrigin"
        class="rounded bg-gray-100 whitespace-nowrap text-gray-600"
        :class="compact ? 'px-1 text-[.625rem]' : 'px-1.5 text-xs'"
        data-testid="equation-origin"
        >{{ origin }}</span
      >
      <EquationOptions
        v-if="expansionTarget"
        :index="symbolIndex ?? null"
        :sections="[expansionTarget.section]"
        :row="expansionTarget"
        icon-only
      />
    </div>
    <p v-if="message" role="status" class="col-span-full px-1 text-xs text-gray-500">
      {{ message }}
    </p>
  </div>
</template>
