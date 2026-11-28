<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { conceptEntry } from "@/report/glossary";
import type { ReportViewKind } from "@/report/query";
import { useReportView } from "@/report/view";

/** Views share the report selection and its inspector. */
const props = withDefaults(defineProps<{ hasEquations?: boolean }>(), { hasEquations: true });
const view = useReportView();
const buttons = ref<(HTMLButtonElement | null)[]>([]);

const options = computed(() =>
  (
    [
      "dashboard",
      "network",
      "tables",
      ...(props.hasEquations ? ["equations"] : []),
    ] as ReportViewKind[]
  ).map((kind) => {
    const entry = conceptEntry(kind);
    return {
      kind,
      label: kind === "dashboard" ? "Explore" : (entry?.label ?? kind),
      summary:
        kind === "dashboard"
          ? "Explore the network, tables and equations together"
          : entry?.summary,
    };
  }),
);
async function onKeydown(event: KeyboardEvent, index: number): Promise<void> {
  const last = options.value.length - 1;
  const next = {
    ArrowRight: index === last ? 0 : index + 1,
    ArrowLeft: index === 0 ? last : index - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  await view.setView(options.value[next]!.kind);
  await nextTick();
  buttons.value[next]?.focus();
}
</script>

<template>
  <div
    role="tablist"
    aria-label="Workspace layout"
    class="inline-flex min-w-0 max-w-full shrink-0 overflow-x-auto rounded border border-gray-300"
    data-testid="view-switch"
  >
    <button
      v-for="(option, index) in options"
      :key="option.kind"
      :ref="(element) => (buttons[index] = element as HTMLButtonElement | null)"
      v-tooltip.bottom="option.summary"
      type="button"
      role="tab"
      :aria-selected="view.state.value.view === option.kind"
      :tabindex="view.state.value.view === option.kind ? 0 : -1"
      class="px-2.5 py-0.5 first-letter:uppercase not-first:border-l not-first:border-gray-300 max-md:px-1.5 max-md:py-1.5"
      :class="
        view.state.value.view === option.kind ? 'bg-gray-800 text-white' : 'hover:bg-gray-100'
      "
      :data-testid="`view-${option.kind}`"
      @click="view.setView(option.kind)"
      @keydown="onKeydown($event, index)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
