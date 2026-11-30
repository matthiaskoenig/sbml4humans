<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import EquationOptions from "@/components/equations/EquationOptions.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import MathView from "@/components/misc/MathView.vue";
import MissingValue from "@/components/misc/MissingValue.vue";
import ShowAllButton from "@/components/misc/ShowAllButton.vue";
import { useReportIndex } from "@/report/context";
import { elementFormulas } from "@/report/element-equations";
import { equationSymbol, vEquationSymbols } from "@/report/equation-symbols";
import { useReportView } from "@/report/view";
import { renderLatex } from "@/report/latex";
import { useLimitedList } from "@/report/limitedList";
import { expansionPosition, useEquationExpansion } from "@/report/equation-expansion";

const props = defineProps<{ pk: string; compact?: boolean }>();
const index = useReportIndex();
const view = useReportView();
const root = ref<HTMLElement | null>(null);
const { choices, override, plan, expandFormula } = useEquationExpansion(() => index.value);
const formulas = computed(() => (index.value ? elementFormulas(index.value, props.pk) : []));
const { shown, hiddenCount, showAll } = useLimitedList(
  () => formulas.value,
  props.compact ? 1 : 20,
);
const prepared = computed(() =>
  shown.value.map((formula) => ({
    ...formula,
    target: formula.definition
      ? expansionPosition(
          formula.definition.equation,
          formula.definition.section,
          formula.definition.position,
        )
      : undefined,
  })),
);
const requests = computed(() => {
  if (!plan.value) return [];
  return prepared.value.flatMap((formula) => {
    const row = formula.target;
    const options = { ...choices.value, ...override(row) };
    return row && options[row.section] ? [{ key: formula.key, row, options }] : [];
  });
});
const variants = shallowRef(new Map<string, string[] | null>());
const pending = ref(false);
const failed = ref(false);
const limited = computed(() => [...variants.value.values()].some((lines) => lines === null));
watch(
  requests,
  async (current, _, onCleanup) => {
    variants.value = new Map();
    failed.value = false;
    pending.value = current.length > 0;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    await Promise.all(
      current.map(async ({ key, row, options }) => {
        try {
          const result = await expandFormula(row, options, controller.signal);
          if (!controller.signal.aborted && result)
            variants.value = new Map(variants.value).set(key, result.lines);
        } catch {
          if (!controller.signal.aborted) failed.value = true;
        }
      }),
    );
    if (!controller.signal.aborted) pending.value = false;
  },
  { immediate: true },
);
const rendered = computed(() =>
  prepared.value.map((formula) => {
    const lines = variants.value.get(formula.key);
    const latex =
      lines && formula.definition
        ? `${formula.definition.equation.lhs} = ${lines.join(" ")}`
        : formula.latex;
    return {
      ...formula,
      html: latex
        ? renderLatex(`${props.compact ? "" : "\\displaystyle "}${latex}`, { links: true })
        : null,
    };
  }),
);
watch(
  [() => view.state.value.pk, rendered, root],
  async () => {
    await nextTick();
    for (const symbol of root.value?.querySelectorAll<HTMLElement>("[data-pk]") ?? [])
      symbol.classList.toggle("selection-symbol", symbol.dataset.pk === view.state.value.pk);
  },
  { immediate: true },
);
function select(event: MouseEvent | KeyboardEvent): void {
  if (event instanceof KeyboardEvent && event.key !== "Enter" && event.key !== " ") return;
  const pk = equationSymbol(event.target)?.dataset.pk;
  if (!pk || !index.value?.has(pk)) return;
  event.stopPropagation();
  event.preventDefault();
  void view.select(pk);
}
</script>

<template>
  <span v-if="!formulas.length"><MissingValue /></span>
  <div
    v-else
    ref="root"
    class="min-w-0"
    :class="compact ? 'flex max-w-96 items-center gap-1 text-xs' : 'space-y-1 text-xs'"
    data-testid="element-equations"
    :aria-busy="pending"
    @click="select"
    @keydown="select"
  >
    <div
      v-for="formula in rendered"
      :key="`${pk}:${formula.key}`"
      class="min-w-0"
      :class="compact ? 'overflow-x-auto' : 'overflow-x-auto py-0.5'"
    >
      <div
        v-if="!compact"
        class="mb-0.5 flex items-center justify-between gap-1 text-[.625rem] text-gray-500"
      >
        <span class="first-letter:uppercase">{{ formula.label }}</span>
        <EquationOptions
          v-if="formula.target"
          :index="index"
          :sections="[formula.target.section]"
          :row="formula.target"
          icon-only
        />
      </div>
      <!-- The renderer trusts only source-bound symbol identities. -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <span v-if="formula.html" v-equation-symbols="index" v-html="formula.html" />
      <MathView v-else-if="formula.math" :math="formula.math" />
      <ElementLink v-else :pk="formula.source" label="View equation" />
    </div>
    <span
      v-if="compact && hiddenCount"
      class="shrink-0 text-[.625rem] text-gray-500"
      :title="`${formulas.length} defining equations; select the row to see all`"
      >+{{ hiddenCount }}</span
    >
    <ShowAllButton v-if="!compact && hiddenCount" :count="hiddenCount" @click="showAll" />
    <p v-if="!compact && failed" role="status" class="text-xs text-gray-500">
      Could not expand this equation.
    </p>
    <p v-else-if="!compact && limited" role="status" class="text-xs text-gray-500">
      This equation exceeds the expansion limit and remains compact.
    </p>
  </div>
</template>
