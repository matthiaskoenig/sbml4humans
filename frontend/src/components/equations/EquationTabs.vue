<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import type { OdeFormat } from "@/api/client";
import { tabId } from "@/components/equations/tabId";
import SelectInput from "@/components/input/SelectInput.vue";

/** Three views share the source selection. Each export group remembers its last format. */
const props = withDefaults(
  defineProps<{
    code: OdeFormat | null;
    panel: string;
    compact?: boolean;
    allowCode?: boolean;
  }>(),
  { allowCode: true },
);
const emit = defineEmits<{ select: [code: OdeFormat | null] }>();
type Mode = "math" | "code" | "reports";
const MODES = computed(
  () =>
    [
      { value: "math", label: "Math" },
      ...(props.allowCode === false ? [] : ([{ value: "code", label: "Code" }] as const)),
      { value: "reports", label: "Reports" },
    ] as const,
);
const FORMATS = {
  code: [
    { value: "python", label: "Python" },
    { value: "diffrax", label: "Diffrax/JAX" },
    { value: "julia", label: "Julia" },
    { value: "r", label: "R" },
  ],
  reports: [
    { value: "antimony", label: "Antimony" },
    { value: "markdown", label: "Markdown" },
    { value: "typst", label: "Typst" },
    { value: "latex", label: "LaTeX" },
  ],
} as const;
const mode = computed<Mode>(() =>
  props.code === null
    ? "math"
    : FORMATS.reports.some(({ value }) => value === props.code)
      ? "reports"
      : "code",
);
const formats = computed(() => (mode.value === "math" ? [] : FORMATS[mode.value]));
const lastCode = ref<OdeFormat>("python");
const lastReport = ref<OdeFormat>("antimony");
watch(
  () => props.code,
  (value) => {
    if (value !== null) {
      if (mode.value === "reports") lastReport.value = value;
      else lastCode.value = value;
    }
  },
  { immediate: true },
);
function selectMode(value: string): void {
  emit("select", value === "math" ? null : value === "code" ? lastCode.value : lastReport.value);
}
const buttons = ref<(HTMLButtonElement | null)[]>([]);
async function onKeydown(event: KeyboardEvent, index: number): Promise<void> {
  const last = MODES.value.length - 1;
  const next = {
    ArrowRight: index === last ? 0 : index + 1,
    ArrowLeft: index === 0 ? last : index - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  selectMode(MODES.value[next]!.value);
  await nextTick();
  buttons.value[next]?.focus();
}
</script>

<template>
  <div class="ml-auto flex min-w-0 items-center gap-1" data-testid="equations-tabs">
    <SelectInput
      v-if="compact"
      :id="tabId(code)"
      :model-value="mode"
      :options="MODES"
      size="xs"
      aria-label="Equation view"
      :aria-controls="panel"
      data-testid="equations-mode"
      @update:model-value="selectMode"
    />
    <div v-else class="flex items-center text-xs" role="tablist" aria-label="Equations">
      <button
        v-for="(tab, k) in MODES"
        :id="mode === tab.value ? tabId(code) : `equations-tab-${tab.value}`"
        :key="tab.value"
        :ref="(element) => (buttons[k] = element as HTMLButtonElement | null)"
        type="button"
        role="tab"
        :aria-controls="panel"
        class="border-b-2 px-2 py-1 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-link"
        :class="
          mode === tab.value
            ? 'border-link font-semibold text-link'
            : 'border-transparent text-gray-600'
        "
        :aria-selected="mode === tab.value"
        :tabindex="mode === tab.value ? 0 : -1"
        :data-testid="`equations-tab-${tab.value}`"
        @click="selectMode(tab.value)"
        @keydown="onKeydown($event, k)"
      >
        {{ tab.label }}
      </button>
    </div>
    <SelectInput
      v-if="code !== null"
      :model-value="code"
      :options="formats"
      size="xs"
      :aria-label="mode === 'reports' ? 'Report format' : 'Code format'"
      :aria-controls="panel"
      data-testid="equations-format"
      @update:model-value="(value: string) => emit('select', value as OdeFormat)"
    />
  </div>
</template>
