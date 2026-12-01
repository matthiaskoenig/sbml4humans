<script setup lang="ts">
import { computed, ref, watch } from "vue";

import TimecoursePlot from "@/components/simulation/TimecoursePlot.vue";
import {
  numberLabel,
  type Scale,
  type SimulationResult,
  type TraceStyle,
  traceStyle,
} from "@/components/simulation/timecourse";
import type { SimulationControl, SimulationScanRun } from "@/simulation/types";
import { useTheme } from "@/theme";

const props = defineProps<{
  control: SimulationControl;
  runs: readonly SimulationScanRun[];
  liveResult: SimulationResult | null;
  liveVisibleKeys: ReadonlySet<string>;
  selectedKey?: string | null;
  timeUnit?: string;
  pending: boolean;
  scale: Scale;
}>();
const emit = defineEmits<{ clear: []; "update:scale": [scale: Scale] }>();
const { theme } = useTheme();

const outputs = computed(() => {
  const first = props.runs[0];
  return first
    ? first.result.series
        .filter((series) => series.kind === "state")
        .map((series) => ({ key: series.id, label: series.label }))
    : (props.liveResult?.series ?? []);
});
const outputKey = ref("");
watch(
  outputs,
  (series) => {
    if (series.some(({ key }) => key === outputKey.value)) return;
    outputKey.value =
      (
        series.find(({ key }) => key === props.selectedKey) ??
        series.find(({ key }) => props.liveVisibleKeys.has(key)) ??
        series[0]
      )?.key ?? "";
  },
  { immediate: true },
);
const output = computed(() => outputs.value.find(({ key }) => key === outputKey.value));

const linePatterns = [
  [5, 3],
  [2, 2],
  [8, 3],
  [4, 2, 1, 2],
  [6, 2, 2, 2],
  [10, 4],
  [3, 5],
  [8, 2, 1, 2],
  [10, 2, 2, 2, 2, 2],
];

function valueLabel(value: number): string {
  const formatted = numberLabel(value);
  const values = [props.control.value, ...props.runs.map((run) => run.value)];
  const repeated = values.some(
    (other) => other !== null && other !== value && numberLabel(other) === formatted,
  );
  const unit = props.control.unit ? ` ${props.control.unit}` : "";
  return `${repeated ? value : formatted}${unit}`;
}

function swatchStyle({ color, dash }: TraceStyle) {
  if (!dash.length) return { backgroundColor: color };
  let start = 0;
  const stops = dash.map((length, index) => {
    const end = start + length;
    const stop = `${index % 2 === 0 ? color : "transparent"} ${start}px ${end}px`;
    start = end;
    return stop;
  });
  return { backgroundImage: `repeating-linear-gradient(90deg, ${stops.join(", ")})` };
}

const traces = computed(() => {
  const dark = theme.value === "dark";
  const baseline = props.control.value;
  const colors = {
    "Below default": dark ? "#68c5fc" : "#0067a7",
    "Above default": dark ? "#f7b76b" : "#a34c02",
    Default: dark ? "#a8b0bc" : "#626973",
  };
  return props.runs.flatMap(({ value, result }, index) => {
    const series = result.series.find(({ id, kind }) => id === outputKey.value && kind === "state");
    if (!series) return [];
    const relation =
      baseline === null
        ? null
        : value < baseline
          ? "Below default"
          : value > baseline
            ? "Above default"
            : "Default";
    const style = relation
      ? {
          color: colors[relation],
          dash: relation === "Default" ? [] : linePatterns[index % linePatterns.length]!,
        }
      : traceStyle(index, dark);
    const label = `${props.control.label} = ${valueLabel(value)}`;
    return [
      {
        relation,
        style,
        swatch: swatchStyle(style),
        series: { ...series, key: String(value), label, times: result.time },
      },
    ];
  });
});
const result = computed<SimulationResult>(() => ({
  times: props.runs[0]?.result.time ?? props.liveResult?.times ?? [],
  series: traces.value.map(({ series }) => series),
  elapsedMs: props.runs.reduce((total, { wallMs }) => total + wallMs, 0),
  timeUnit: props.timeUnit,
}));
const hiddenKeys = ref(new Set<string>());
watch(
  () => props.runs.length,
  (length) => {
    if (!length) hiddenKeys.value.clear();
  },
);
const visibleKeys = computed(
  () =>
    new Set(
      traces.value.map(({ series }) => series.key).filter((key) => !hiddenKeys.value.has(key)),
    ),
);
const styles = computed(
  () => new Map(traces.value.map(({ series, style }) => [series.key, style])),
);
function toggle(key: string, shown: boolean): void {
  if (shown) hiddenKeys.value.delete(key);
  else hiddenKeys.value.add(key);
}
</script>

<template>
  <section
    class="scan-results min-w-0"
    aria-label="Parameter scan"
    data-testid="simulation-scan-results"
  >
    <header
      class="scan-header flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1"
    >
      <div class="min-w-0" :title="control.label">
        <h3 class="inline font-semibold">Parameter scan</h3>
        <span class="scan-parameter font-mono">{{ control.label }}</span>
      </div>
      <button
        class="shrink-0 text-link hover:underline"
        :class="{ invisible: pending }"
        :disabled="pending"
        type="button"
        data-testid="simulation-scan-clear"
        @click="emit('clear')"
      >
        Return to time course
      </button>
    </header>
    <div class="scan-controls flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <label v-if="outputs.length" class="flex min-w-0 flex-1 items-center gap-1.5">
        <span class="shrink-0">Scan output</span>
        <select
          v-model="outputKey"
          class="scan-output min-w-0"
          data-testid="simulation-scan-output"
        >
          <option v-for="{ key, label } in outputs" :key="key" :value="key">
            {{ key === label ? label : `${label} (${key})` }}
          </option>
        </select>
      </label>
      <span
        v-if="control.value !== null"
        class="text-gray-500"
        data-testid="simulation-scan-default"
      >
        Default {{ valueLabel(control.value) }}
      </span>
      <span v-else class="text-gray-500">Default unspecified</span>
    </div>
    <TimecoursePlot
      v-if="output && traces.length"
      class="scan-chart"
      :result="result"
      :visible-keys="visibleKeys"
      :scan-output="output.label"
      :trace-styles="styles"
      :scale="scale"
      @update:scale="emit('update:scale', $event)"
    />
    <div v-else class="scan-empty flex items-center justify-center px-4 text-center text-gray-500">
      {{ pending ? "Scan curves appear as runs complete." : "No scan curves are available." }}
    </div>
    <ul v-if="traces.length" class="scan-legend" aria-label="Scan values">
      <li class="flex gap-2">
        <button
          type="button"
          class="text-link enabled:hover:underline disabled:opacity-50"
          :disabled="visibleKeys.size === traces.length"
          data-testid="simulation-scan-select-all"
          @click="hiddenKeys.clear()"
        >
          Select all
        </button>
        <button
          type="button"
          class="text-link enabled:hover:underline disabled:opacity-50"
          :disabled="visibleKeys.size === 0"
          data-testid="simulation-scan-deselect-all"
          @click="hiddenKeys = new Set(traces.map(({ series }) => series.key))"
        >
          Deselect all
        </button>
      </li>
      <li v-for="{ series, relation, swatch } in traces" :key="series.key">
        <label
          class="scan-row flex min-w-0 items-center gap-1.5"
          :title="`${series.label} · ${output?.label}`"
        >
          <input
            type="checkbox"
            class="shrink-0"
            :checked="visibleKeys.has(series.key)"
            :aria-label="`Show ${output?.label} for ${series.label}${relation ? ` (${relation.toLowerCase()})` : ''}`"
            data-testid="simulation-scan-toggle"
            @change="toggle(series.key, ($event.target as HTMLInputElement).checked)"
          />
          <span class="scan-key shrink-0" aria-hidden="true" :style="swatch" />
          <span class="min-w-0 flex-1 truncate font-mono tabular-nums">{{ series.label }}</span>
          <span v-if="relation" class="shrink-0 text-gray-500">{{ relation }}</span>
        </label>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.scan-results {
  display: grid;
  grid-template-areas: "heading" "controls" "plot" "legend";
  grid-template-rows: auto auto minmax(11rem, 1fr) auto;
  flex: 1 0 auto;
  gap: 0.35rem 0.625rem;
  padding: 0.45rem 0.625rem 0.625rem;
}

.scan-header {
  grid-area: heading;
}

.scan-parameter {
  margin-inline-start: 0.45rem;
  color: var(--color-gray-600);
  overflow-wrap: anywhere;
}

.scan-controls {
  grid-area: controls;
  color: var(--color-gray-700);
}

.scan-output {
  width: 100%;
  min-height: 1.625rem;
  padding-inline: 0.3rem;
  border: 1px solid var(--workspace-frame);
  border-radius: 3px;
  background: var(--workspace-panel);
  font-family: var(--font-mono);
}

.scan-chart,
.scan-empty {
  grid-area: plot;
}

.scan-empty,
.scan-legend {
  border: 1px solid var(--workspace-divider);
  border-radius: 3px;
  background: var(--workspace-chrome);
}

.scan-legend {
  /* Match the live legend's footprint in compact panes. */
  grid-area: legend;
  align-self: stretch;
  max-height: 7rem;
  overflow: auto;
}

.scan-row {
  min-height: 1.5rem;
  padding: 0.0625rem 0.375rem;
  cursor: pointer;
}

.scan-legend li + li {
  border-top: 1px solid var(--workspace-divider);
}

.scan-row:hover {
  background: var(--workspace-raised);
}

.scan-key {
  width: 1.45rem;
  height: 2px;
}

@container simulation (min-width: 43rem) {
  .scan-results {
    grid-template-areas: "heading heading" "controls controls" "plot legend";
    grid-template-columns: minmax(0, 1fr) minmax(14rem, 30%);
    grid-template-rows: auto auto minmax(11rem, 1fr);
  }

  .scan-legend {
    max-height: 14rem;
  }
}
</style>
