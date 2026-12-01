<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { conceptEntry } from "@/report/glossary";
import type { ReportViewKind } from "@/report/query";
import { useReportView } from "@/report/view";
import { useSimulation } from "@/report/simulation";
import { PlayIcon } from "@lucide/vue";

/** Views share the report selection and its inspector. */
const props = withDefaults(defineProps<{ hasEquations?: boolean }>(), { hasEquations: true });
const view = useReportView();
const simulation = useSimulation();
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
  <div class="flex min-w-0 max-w-full flex-wrap items-center gap-1">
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
        @click="
          simulation && (simulation.focused.value = false);
          view.setView(option.kind);
        "
        @keydown="onKeydown($event, index)"
      >
        {{ option.label }}
      </button>
    </div>
    <button
      v-if="simulation"
      type="button"
      class="inline-flex shrink-0 items-center gap-1 rounded border border-gray-300 px-1.5 py-1 text-xs text-link enabled:hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
      aria-label="Open simulation"
      :disabled="!simulation.available.value"
      :title="simulation.unavailable.value || 'Simulate this ODE model'"
      data-testid="simulation-open-view"
      @click="
        view.setView('dashboard');
        simulation.open();
      "
    >
      <PlayIcon class="size-3.5" /><span class="max-md:hidden">Simulate</span>
    </button>
  </div>
</template>
