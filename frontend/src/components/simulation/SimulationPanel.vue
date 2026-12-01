<script setup lang="ts">
import {
  ChartNoAxesCombinedIcon,
  InfoIcon,
  LoaderCircleIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  RepeatIcon,
  RotateCcwIcon,
} from "@lucide/vue";
import { computed, ref, useId, useTemplateRef, watch } from "vue";

import ParameterScanPlot from "@/components/simulation/ParameterScanPlot.vue";
import TimecoursePlot from "@/components/simulation/TimecoursePlot.vue";
import {
  nearestSample,
  numberLabel,
  sampleLabel,
  type Scale,
  type SimulationResult,
  type SimulationStatus,
  traceStyle,
} from "@/components/simulation/timecourse";
import type { SimulationControl, SimulationScanRun, SimulationSettings } from "@/simulation/types";
import { useTheme } from "@/theme";

const props = withDefaults(
  defineProps<{
    start: number;
    end: number;
    status: SimulationStatus;
    result: SimulationResult | null;
    visibleKeys: ReadonlySet<string>;
    currentIndex: number;
    playing: boolean;
    loop: boolean;
    speed: number;
    error?: string | null;
    timeUnit?: string | null;
    canResetInputs?: boolean;
    completedRuns?: number;
    unavailable?: string;
    selectedKey?: string | null;
    dirty?: boolean;
    mapNodeSizes?: boolean;
    mapEdgeWidths?: boolean;
    scanControl?: SimulationControl | null;
    scanResults?: readonly SimulationScanRun[];
    scanProgress?: { done: number; total: number } | null;
    scanError?: string | null;
  }>(),
  {
    error: null,
    timeUnit: null,
    completedRuns: 0,
    unavailable: "",
    selectedKey: null,
    mapNodeSizes: undefined,
    mapEdgeWidths: undefined,
    scanControl: null,
    scanResults: () => [],
    scanProgress: null,
    scanError: null,
  },
);
const emit = defineEmits<{
  run: [options: SimulationSettings];
  cancel: [];
  "reset-inputs": [];
  "clear-scan": [];
  "set-all-series-visible": [visible: boolean];
  "toggle-series": [key: string, visible: boolean];
  seek: [index: number];
  "update:playing": [playing: boolean];
  "update:loop": [loop: boolean];
  "update:speed": [speed: number];
  "update:mapNodeSizes": [mapped: boolean];
  "update:mapEdgeWidths": [mapped: boolean];
}>();

const { theme } = useTheme();
const description = useId();
const issueId = useId();
const infoId = `simulation-info-${useId()}`;
const infoPanel = useTemplateRef<HTMLElement>("infoPanel");
function dismissInfo(event: KeyboardEvent): void {
  if (infoPanel.value?.matches(":popover-open")) event.stopPropagation();
}
const startInput = ref<number | string>(props.start);
const endInput = ref<number | string>(props.end);
watch(
  () => [props.start, props.end] as const,
  ([start, end]) => {
    startInput.value = start;
    endInput.value = end;
  },
);

const scanPending = computed(() => props.scanProgress != null);
const pending = computed(
  () => scanPending.value || props.status === "preparing" || props.status === "running",
);
const integrationStatus = computed(() => {
  const progress = props.scanProgress;
  if (progress)
    return `Scanning ${props.scanControl?.label ?? "values"} · ${progress.done} of ${progress.total} runs complete`;
  if (props.status === "preparing") return "Preparing model…";
  if (props.status === "running") return "Integrating model…";
  return "";
});
const available = computed(() => !pending.value && !props.unavailable);
const resultSettingsChanged = computed(
  () => !!props.result && (startInput.value !== props.start || endInput.value !== props.end),
);
const synchronized = computed(
  () =>
    !!props.result &&
    props.status === "complete" &&
    !pending.value &&
    !props.dirty &&
    !resultSettingsChanged.value &&
    !props.error &&
    !props.unavailable,
);
const actionLabel = computed(() =>
  pending.value
    ? "Cancel simulation"
    : props.error
      ? "Retry simulation"
      : synchronized.value
        ? "Simulation synchronized"
        : "Synchronize simulation",
);
const actionTitle = computed(() =>
  pending.value
    ? `${integrationStatus.value} Click to cancel.`
    : props.error
      ? "Retry simulation."
      : synchronized.value
        ? "Simulation synchronized. Updates automatically after input changes. Click to rerun."
        : "Synchronize simulation. Press Enter or click to apply time changes.",
);
const formError = computed(() => {
  const start = startInput.value;
  const end = endInput.value;
  if (typeof start !== "number" || !Number.isFinite(start) || start < 0)
    return "Enter a nonnegative start time.";
  if (typeof end !== "number" || !Number.isFinite(end) || end <= start)
    return "Enter an end time after the start.";
  return "";
});
function run(): void {
  if (!available.value || formError.value) return;
  emit("run", {
    start: Number(startInput.value),
    end: Number(endInput.value),
  });
}
function cancelPending(event: MouseEvent): void {
  if (!pending.value) return;
  event.preventDefault();
  emit("cancel");
}

const scale = ref<Scale>("linear");
const timeUnitLabel = computed(() => props.result?.timeUnit || props.timeUnit || "");
const elapsedFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
function timeLabel(value: number | undefined): string {
  return `${numberLabel(value)}${timeUnitLabel.value ? ` ${timeUnitLabel.value}` : ""}`;
}
function exactSampleLabel(value: number | undefined, unit?: string | null): string {
  if (value === undefined || !Number.isFinite(value)) return "n/a";
  return `${value}${unit ? ` ${unit}` : ""}`;
}

function elapsedLabel(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "n/a";
  return ms >= 1000 ? `${elapsedFormat.format(ms / 1000)} s` : `${elapsedFormat.format(ms)} ms`;
}

const scanMetrics = computed(() => {
  const runs = props.scanResults;
  return runs.length
    ? {
        wallMs: runs.reduce((total, run) => total + run.wallMs, 0),
        compileMs: runs.reduce((total, run) => total + run.result.compileMs, 0),
        simulationMs: runs.reduce((total, run) => total + run.result.simulationMs, 0),
      }
    : null;
});

const speeds = [0.25, 0.5, 1, 2, 4];
const sampleTime = computed(() => props.result?.times[props.currentIndex]);
const canPlay = computed(() => (props.result?.times.length ?? 0) > 1);
function seek(index: number): void {
  if (props.playing) emit("update:playing", false);
  emit("seek", index);
}

const VARIABLES_PAGE = 48;
const filter = ref("");
const limit = ref(VARIABLES_PAGE);
watch(filter, () => {
  limit.value = VARIABLES_PAGE;
});
watch(
  () => props.result,
  (result) => {
    limit.value = VARIABLES_PAGE;
    if (!result || result.series.length <= 12) filter.value = "";
  },
);
const filteredSeries = computed(() => {
  const query = filter.value.trim().toLowerCase();
  return (props.result?.series ?? [])
    .map((series, index) => ({ series, index }))
    .filter(
      ({ series }) =>
        !query ||
        series.label.toLowerCase().includes(query) ||
        series.key.toLowerCase().includes(query),
    );
});
const displayedSeries = computed(() =>
  filteredSeries.value.slice(0, limit.value).map(({ series, index }) => ({
    series,
    trace: traceStyle(index, theme.value === "dark"),
  })),
);
const visibleCount = computed(
  () => props.result?.series.filter((series) => props.visibleKeys.has(series.key)).length ?? 0,
);
</script>

<template>
  <div class="simulation-body flex min-h-0 min-w-0 flex-1 flex-col" data-testid="simulation-panel">
    <form
      class="simulation-form flex shrink-0 flex-wrap items-end gap-x-2 gap-y-1.5"
      aria-label="Simulation settings"
      :aria-describedby="formError && available ? issueId : description"
      novalidate
      @submit.prevent="run"
    >
      <div :id="description" class="sr-only">
        Start and end are model times{{ timeUnit ? ` in ${timeUnit}` : "" }}.
      </div>
      <label class="run-field">
        <span>{{ timeUnit ? `Start (${timeUnit})` : "Start" }}</span>
        <input
          v-model.number="startInput"
          class="simulation-control"
          type="number"
          min="0"
          step="any"
          required
          :disabled="!available"
          data-testid="simulation-start"
        />
      </label>
      <label class="run-field">
        <span>{{ timeUnit ? `End (${timeUnit})` : "End" }}</span>
        <input
          v-model.number="endInput"
          class="simulation-control"
          type="number"
          min="0"
          step="any"
          required
          :disabled="!available"
          data-testid="simulation-end"
        />
      </label>
      <button
        class="simulation-control icon-button run-action"
        :class="{ 'simulation-synced': synchronized, 'simulation-pending': pending }"
        :type="pending ? 'button' : 'submit'"
        :aria-label="actionLabel"
        :title="actionTitle"
        :disabled="!pending && (!available || !!formError)"
        :data-testid="pending ? 'simulation-cancel' : 'simulation-run'"
        @click="cancelPending"
      >
        <component
          :is="pending ? LoaderCircleIcon : RefreshCwIcon"
          class="size-3.5"
          :class="{ 'animate-spin': pending }"
          aria-hidden="true"
        />
      </button>
      <button
        v-if="canResetInputs"
        class="simulation-control icon-button"
        type="button"
        aria-label="Reset inputs"
        title="Reset inputs to model defaults"
        data-testid="simulation-reset-inputs"
        @click="emit('reset-inputs')"
      >
        <RotateCcwIcon class="size-3.5" aria-hidden="true" />
      </button>
      <div :style="{ '--simulation-info-anchor': `--${infoId}` }" @keydown.esc="dismissInfo">
        <button
          class="simulation-control icon-button info-trigger"
          type="button"
          :popovertarget="infoId"
          :aria-controls="infoId"
          aria-label="Integration information"
          title="Integration information"
          data-testid="simulation-info"
        >
          <LoaderCircleIcon
            v-if="pending"
            class="size-3.5 motion-safe:animate-spin"
            aria-hidden="true"
          />
          <InfoIcon v-else class="size-3.5" aria-hidden="true" />
        </button>
        <section
          :id="infoId"
          ref="infoPanel"
          popover="auto"
          class="integration-info"
          aria-label="Integration information"
          data-testid="simulation-info-popover"
        >
          <div class="flex items-baseline justify-between gap-2">
            <h3 class="font-semibold">Integration information</h3>
            <span v-if="scanControl" class="text-gray-500">Parameter scan</span>
            <span
              v-else-if="completedRuns"
              class="text-gray-500"
              data-testid="simulation-run-count"
            >
              Run {{ completedRuns }}
            </span>
          </div>
          <p
            v-if="integrationStatus"
            :data-testid="scanProgress ? 'simulation-scan-progress' : undefined"
          >
            {{ integrationStatus }}
          </p>
          <p>Output times follow the solver’s adaptive steps.</p>
          <p v-if="Number(startInput) > 0">
            Integration starts at {{ startInput }} with initialized values.
          </p>
          <dl v-if="scanControl && scanMetrics" class="run-metrics">
            <div>
              <dt>Completed runs</dt>
              <dd class="font-mono tabular-nums">{{ scanResults.length }}</dd>
            </div>
            <div>
              <dt>Wall time</dt>
              <dd class="font-mono tabular-nums">{{ elapsedLabel(scanMetrics.wallMs) }}</dd>
            </div>
            <div>
              <dt>Compile</dt>
              <dd class="font-mono tabular-nums">{{ elapsedLabel(scanMetrics.compileMs) }}</dd>
            </div>
            <div>
              <dt>Integrate</dt>
              <dd class="font-mono tabular-nums">{{ elapsedLabel(scanMetrics.simulationMs) }}</dd>
            </div>
          </dl>
          <dl v-else-if="!scanControl && result" class="run-metrics">
            <div data-testid="simulation-model-time">
              <dt>Simulated time</dt>
              <dd class="font-mono tabular-nums">
                {{ numberLabel(result.simulatedStart ?? result.times[0]) }} to
                {{ timeLabel(result.simulatedEnd ?? result.times[result.times.length - 1]) }}
              </dd>
            </div>
            <div>
              <dt>Output samples</dt>
              <dd class="font-mono tabular-nums">{{ result.times.length.toLocaleString() }}</dd>
            </div>
            <div data-testid="simulation-wall-time">
              <dt>Wall time</dt>
              <dd class="font-mono tabular-nums">{{ elapsedLabel(result.elapsedMs) }}</dd>
            </div>
            <div v-if="result.compileMs !== undefined">
              <dt>Compile</dt>
              <dd class="font-mono tabular-nums">{{ elapsedLabel(result.compileMs) }}</dd>
            </div>
            <div v-if="result.simulationMs !== undefined">
              <dt>Integrate</dt>
              <dd class="font-mono tabular-nums">{{ elapsedLabel(result.simulationMs) }}</dd>
            </div>
          </dl>
        </section>
      </div>
    </form>

    <div class="sr-only" role="status">
      <span v-if="integrationStatus" data-testid="simulation-status">{{ integrationStatus }}</span>
    </div>

    <div
      v-if="
        unavailable ||
        error ||
        scanError ||
        (formError && available) ||
        (result && !pending && !scanControl && (dirty || resultSettingsChanged))
      "
      class="simulation-status-anchor"
    >
      <div class="simulation-messages">
        <p v-if="formError && available" :id="issueId" class="simulation-warning" role="status">
          {{ formError }}
        </p>
        <p v-if="unavailable" class="text-gray-600" role="status">
          {{ unavailable }}
        </p>
        <p v-if="error" class="simulation-warning" role="alert" data-testid="simulation-error">
          {{ error }}
        </p>
        <p
          v-if="scanError"
          class="simulation-warning"
          role="alert"
          data-testid="simulation-scan-error"
        >
          {{ scanError }}
        </p>
        <p
          v-if="result && !pending && !scanControl && (dirty || resultSettingsChanged)"
          class="simulation-warning"
          role="status"
          data-testid="simulation-dirty"
        >
          {{
            dirty
              ? "Showing results from the previous inputs."
              : "Press Enter or sync to apply the time settings."
          }}
        </p>
      </div>
    </div>

    <ParameterScanPlot
      v-if="scanControl"
      :key="scanControl.id"
      v-model:scale="scale"
      :control="scanControl"
      :runs="scanResults"
      :live-result="result"
      :live-visible-keys="visibleKeys"
      :selected-key="selectedKey"
      :time-unit="timeUnitLabel"
      :pending="scanPending"
      @clear="emit('clear-scan')"
    />
    <div v-else-if="result" class="simulation-result min-w-0">
      <div class="simulation-grid">
        <TimecoursePlot
          v-model:scale="scale"
          class="timecourse-chart"
          :result="result"
          :visible-keys="visibleKeys"
          :current-index="currentIndex"
          :selected-key="selectedKey"
          @seek="seek"
        />
        <div
          class="playback flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Playback"
        >
          <button
            type="button"
            class="simulation-control playback-button"
            :disabled="!canPlay"
            :aria-label="playing ? 'Pause playback' : 'Play time course'"
            :title="playing ? 'Pause playback' : 'Play time course'"
            data-testid="simulation-play"
            @click="emit('update:playing', !playing)"
          >
            <PauseIcon v-if="playing" class="size-3.5" aria-hidden="true" />
            <PlayIcon v-else class="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="simulation-control playback-button"
            aria-label="Loop playback"
            title="Loop playback"
            :aria-pressed="loop"
            :disabled="!canPlay"
            data-testid="simulation-loop"
            @click="emit('update:loop', !loop)"
          >
            <RepeatIcon class="size-3.5" aria-hidden="true" />
          </button>
          <select
            class="simulation-control speed-control shrink-0"
            aria-label="Playback speed (1× plays the full time course in 10 seconds)"
            title="Playback speed. 1× plays the full time course in 10 seconds."
            :value="speed"
            :disabled="!canPlay"
            data-testid="simulation-speed"
            @change="emit('update:speed', Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="rate in speeds" :key="rate" :value="rate">{{ rate }}×</option>
          </select>
          <input
            class="time-slider min-w-12 flex-1"
            type="range"
            :min="result.times[0] ?? 0"
            :max="result.times[result.times.length - 1] ?? 0"
            step="any"
            :value="sampleTime ?? result.times[0] ?? 0"
            :disabled="!canPlay"
            aria-label="Simulation time"
            :aria-valuetext="exactSampleLabel(sampleTime, timeUnitLabel)"
            data-testid="simulation-time-slider"
            @input="
              seek(nearestSample(result.times, ($event.target as HTMLInputElement).valueAsNumber))
            "
          />
          <span
            class="time-value shrink-0 font-mono tabular-nums"
            :title="`t = ${exactSampleLabel(sampleTime, timeUnitLabel)}`"
            data-testid="simulation-current-time"
          >
            t = <span class="sample-value">{{ sampleLabel(sampleTime) }}</span>{{
              timeUnitLabel ? ` ${timeUnitLabel}` : ""
            }}
          </span>
        </div>
        <fieldset
          v-if="mapNodeSizes !== undefined || mapEdgeWidths !== undefined"
          class="network-map-options"
        >
          <legend class="sr-only">Network mappings</legend>
          <div class="flex flex-wrap gap-x-3 gap-y-0.5">
            <label v-if="mapNodeSizes !== undefined" class="flex min-h-6 items-center gap-1.5">
              <input
                type="checkbox"
                :checked="mapNodeSizes"
                data-testid="simulation-map-node-sizes"
                @change="emit('update:mapNodeSizes', ($event.target as HTMLInputElement).checked)"
              />
              Map states to node size
            </label>
            <label v-if="mapEdgeWidths !== undefined" class="flex min-h-6 items-center gap-1.5">
              <input
                type="checkbox"
                :checked="mapEdgeWidths"
                data-testid="simulation-map-edge-widths"
                @change="emit('update:mapEdgeWidths', ($event.target as HTMLInputElement).checked)"
              />
              Map reaction rates to edge width
            </label>
          </div>
          <p v-if="mapNodeSizes || mapEdgeWidths" class="text-gray-500">
            Each series scales to its own peak magnitude.
          </p>
        </fieldset>
        <section
          class="variables min-w-0 overflow-hidden rounded-sm"
          aria-label="Simulation variables"
        >
          <header class="legend-heading flex min-w-0 items-center justify-between gap-2">
            <h3 class="font-semibold text-gray-900">Variables</h3>
            <span class="shrink-0 text-gray-500 tabular-nums">
              {{ visibleCount }} of {{ result.series.length }} shown
            </span>
          </header>
          <div class="legend-actions flex flex-wrap gap-x-2 gap-y-0.5">
            <button
              type="button"
              class="text-link enabled:hover:underline disabled:opacity-50"
              aria-label="Select all plot variables"
              :disabled="visibleCount === result.series.length"
              data-testid="simulation-select-all"
              @click="emit('set-all-series-visible', true)"
            >
              Select all
            </button>
            <button
              type="button"
              class="text-link enabled:hover:underline disabled:opacity-50"
              aria-label="Deselect all plot variables"
              :disabled="visibleCount === 0"
              data-testid="simulation-deselect-all"
              @click="emit('set-all-series-visible', false)"
            >
              Deselect all
            </button>
          </div>
          <div v-if="result.series.length > 12" class="legend-filter">
            <input
              v-model="filter"
              class="simulation-control w-full"
              type="search"
              placeholder="Filter variables"
              aria-label="Filter variables"
              data-testid="simulation-series-filter"
            />
          </div>
          <div class="legend-list overflow-auto">
            <ul v-if="displayedSeries.length" class="legend-items">
              <li v-for="{ series, trace } in displayedSeries" :key="series.key">
                <label
                  class="legend-row flex min-w-0 items-center gap-1.5"
                  :class="{ 'selection-row': series.key === selectedKey }"
                  :title="`${series.label} · ${exactSampleLabel(series.values[currentIndex], series.unit)}`"
                >
                  <input
                    type="checkbox"
                    class="shrink-0"
                    :checked="visibleKeys.has(series.key)"
                    :aria-label="`Show ${series.label}`"
                    :data-series-key="series.key"
                    data-testid="simulation-series-toggle"
                    @change="
                      emit('toggle-series', series.key, ($event.target as HTMLInputElement).checked)
                    "
                  />
                  <span
                    class="trace-key shrink-0"
                    aria-hidden="true"
                    :style="{
                      borderColor: trace.color,
                      borderTopStyle: trace.dash.length ? 'dashed' : 'solid',
                    }"
                  />
                  <span class="min-w-0 flex-1 truncate font-mono">{{ series.label }}</span>
                  <span class="legend-value shrink-0 truncate font-mono text-gray-600 tabular-nums">
                    <span class="sample-value">{{
                      sampleLabel(series.values[currentIndex])
                    }}</span>{{ series.unit ? ` ${series.unit}` : "" }}
                  </span>
                </label>
              </li>
            </ul>
            <p v-else class="px-2 py-1.5 text-gray-500">
              {{ result.series.length ? "No variables match the filter." : "No state variables." }}
            </p>
            <button
              v-if="filteredSeries.length > limit"
              type="button"
              class="more-variables w-full text-left text-link hover:bg-gray-100"
              @click="limit += VARIABLES_PAGE"
            >
              Show more variables
            </button>
          </div>
        </section>
      </div>
    </div>
    <div
      v-else-if="!unavailable"
      class="simulation-empty flex flex-1 flex-col items-center justify-center gap-2 text-center"
    >
      <ChartNoAxesCombinedIcon class="size-7 text-gray-400" aria-hidden="true" />
      <p v-if="!pending" class="text-gray-600">Use sync to display state variables.</p>
    </div>
  </div>
</template>

<style scoped>
.simulation-body {
  container: simulation / inline-size;
  overflow: auto;
  font-size: 0.75rem;
  color: var(--color-gray-900);
  background: var(--workspace-panel);
}

.simulation-form {
  padding: 0.5rem 0.625rem;
  border-bottom: 1px solid var(--workspace-divider);
  background: var(--workspace-subheader);
}

.run-field {
  display: grid;
  min-width: 3.25rem;
  width: min(6rem, 19%);
  gap: 0.15rem;
  color: var(--color-gray-600);
}

.run-field span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-field input {
  width: 100%;
  color: var(--color-gray-900);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.simulation-control {
  min-height: 1.625rem;
  border: 1px solid var(--workspace-frame);
  border-radius: 3px;
  background: var(--workspace-panel);
  padding: 0.125rem 0.35rem;
}

.simulation-control:disabled {
  opacity: 0.5;
}

button.simulation-control:not(:disabled):hover {
  background: var(--workspace-raised);
}

button.simulation-synced {
  border-color: #166534;
  background: #15803d;
  color: #ffffff;
}

button.simulation-synced:not(:disabled):hover {
  background: #166534;
}

button.simulation-pending {
  color: var(--selection-accent);
}

.simulation-status-anchor {
  position: relative;
  z-index: 1;
  flex: none;
  height: 0;
  pointer-events: none;
}

.simulation-messages {
  position: absolute;
  inset-block-start: 2.75rem;
  inset-inline: 0.625rem;
  width: fit-content;
  max-width: calc(100% - 1.25rem);
  margin-inline: auto;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--workspace-frame);
  border-radius: 3px;
  background: var(--workspace-panel);
  overflow-wrap: anywhere;
}

.simulation-warning {
  color: light-dark(#8a4304, #f8bd84);
}

.simulation-empty {
  min-height: 6rem;
  padding: 1rem 1.5rem;
}

.simulation-result {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.45rem 0.625rem 0.625rem;
}

.run-action {
  padding: 0;
}

.icon-button {
  display: grid;
  place-items: center;
  width: 1.625rem;
}

.info-trigger {
  anchor-name: var(--simulation-info-anchor);
}

.integration-info {
  inset: 0.75rem 0.75rem auto auto;
  margin: 0;
  width: min(17rem, calc(100vw - 1.5rem));
  padding: 0.625rem;
  border: 1px solid var(--workspace-frame);
  border-radius: 3px;
  background: var(--workspace-panel);
  color: var(--color-gray-900);
  box-shadow: var(--shadow-lg);
}

.integration-info p {
  margin-block-start: 0.25rem;
  color: var(--color-gray-600);
}

.run-metrics {
  display: grid;
  gap: 0.125rem;
  margin-block-start: 0.5rem;
  padding-block-start: 0.375rem;
  border-top: 1px solid var(--workspace-divider);
}

.run-metrics > div {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 0.5rem;
}

.run-metrics dt {
  color: var(--color-gray-600);
}

.run-metrics dd {
  text-align: end;
}

@supports (position-anchor: --simulation-info) {
  .integration-info {
    position-anchor: var(--simulation-info-anchor);
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
}

.simulation-grid {
  display: grid;
  grid-template-areas:
    "plot"
    "playback"
    "mapping"
    "legend";
  grid-template-rows: minmax(11rem, 1fr) auto auto auto;
  flex: 1;
  gap: 0.35rem 0.625rem;
  min-width: 0;
}

.timecourse-chart {
  grid-area: plot;
}

.playback {
  grid-area: playback;
}

.playback-button {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  width: 1.625rem;
}

.playback-button[aria-pressed="true"] {
  border-color: var(--selection-accent);
  color: var(--color-link);
}

.time-slider {
  height: 1.625rem;
  accent-color: var(--selection-accent);
}

.time-value {
  color: var(--color-gray-800);
  white-space: nowrap;
}

.sample-value {
  display: inline-block;
  inline-size: 10ch;
  text-align: end;
}

.network-map-options {
  grid-area: mapping;
  color: var(--color-gray-700);
}

.variables {
  grid-area: legend;
  align-self: stretch;
  border: 1px solid var(--workspace-divider);
  background: var(--workspace-chrome);
}

.legend-heading {
  min-height: 1.625rem;
  padding: 0.125rem 0.45rem;
  background: var(--workspace-subheader);
  border-bottom: 1px solid var(--workspace-divider);
}

.legend-actions {
  padding: 0.25rem 0.45rem;
  border-bottom: 1px solid var(--workspace-divider);
}

.legend-filter {
  padding: 0.25rem 0.375rem;
  border-bottom: 1px solid var(--workspace-divider);
}

.legend-list {
  max-height: 7rem;
}

.legend-items {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12.5rem), 1fr));
}

.legend-row {
  min-height: 1.5rem;
  padding: 0.0625rem 0.375rem;
  border-bottom: 1px solid var(--workspace-divider);
  cursor: pointer;
}

.legend-row:hover {
  background: var(--workspace-raised);
}

.trace-key {
  width: 0.85rem;
  border-top-width: 2px;
}

.legend-value {
  min-width: 10ch;
  max-width: 55%;
}

.more-variables {
  min-height: 1.5rem;
  padding: 0.125rem 0.4rem;
}

@container simulation (min-width: 43rem) {
  .simulation-grid {
    grid-template-areas:
      "plot legend"
      "playback legend"
      "mapping legend";
    grid-template-columns: minmax(0, 1fr) minmax(12rem, 27%);
    grid-template-rows: minmax(11rem, 1fr) auto auto;
  }

  .legend-list {
    max-height: 14rem;
  }

  .legend-items {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
