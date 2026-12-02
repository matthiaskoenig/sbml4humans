<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon, ChartNoAxesCombinedIcon, RotateCcwIcon } from "@lucide/vue";
import { computed, nextTick, ref, useId, useTemplateRef } from "vue";

import { MAX_SCAN_SAMPLES, useSimulation } from "@/report/simulation";
import { interpolate } from "./timecourse";

const props = defineProps<{ pk: string; source?: { field: string; value?: number } }>();
const simulation = useSimulation();
const control = computed(() => simulation?.controlsByPk.value.get(props.pk));
const declaredDefault = computed(() => {
  const declared = control.value?.value;
  return typeof declared === "number" && Number.isFinite(declared) ? declared : null;
});
const baseline = computed(
  () => declaredDefault.value ?? simulation?.defaultValuesByPk.value.get(props.pk) ?? null,
);
const sampled = computed(() => {
  const sample = simulation?.valuesByPk.value.get(props.pk);
  return sample && Number.isFinite(sample.value) && Number.isFinite(sample.time)
    ? sample
    : undefined;
});
const override = computed(() =>
  control.value ? simulation?.overrides.value[control.value.id] : undefined,
);
const value = computed(
  () =>
    override.value ??
    declaredDefault.value ??
    simulation?.initialValuesByPk.value.get(props.pk) ??
    null,
);
const focused = ref(false);

function compact(value: number): string {
  const magnitude = Math.abs(value);
  const display =
    magnitude >= 1e4 || (magnitude > 0 && magnitude < 1e-3)
      ? value.toExponential(3)
      : value.toPrecision(4);
  // A rounded mantissa at the upper limit can overflow when parsed by a number input.
  if (!Number.isFinite(Number(display))) return value < 0 ? "-1.797e308" : "1.797e308";
  const [mantissa = "", exponent] = display.split("e");
  const digits = mantissa.includes(".") ? mantissa.replace(/0+$/, "").replace(/\.$/, "") : mantissa;
  return exponent === undefined ? digits : `${digits}e${Number(exponent)}`;
}

const compactValue = computed(() => (value.value === null ? "" : compact(value.value)));
const exactValue = computed(() => value.value?.toString() ?? "");
const displayValue = computed(() => (focused.value ? exactValue.value : compactValue.value));
const fieldWidth = computed(() => Math.max(5, compactValue.value.length));
const direction = computed(() => {
  if (baseline.value === null || value.value === null) return "unset";
  if (value.value > baseline.value) return "above";
  if (value.value < baseline.value) return "below";
  return "default";
});
const rangeMax = computed(() => {
  const limit = Math.min(2 * Math.abs(baseline.value ?? 0), Number.MAX_VALUE) || 10;
  return Math.max(limit, value.value ?? 0);
});

const id = `simulation-control-${useId()}`;
const descriptionId = `${id}-description`;
const description = computed(() => {
  const unit = control.value?.unit ? ` ${control.value.unit}` : "";
  if (!control.value?.editable) {
    const reason = control.value?.reason ?? "Defined by the model.";
    const sample = sampled.value;
    return sample
      ? `Simulated value ${sample.value}${unit} at t = ${sample.time}. ${reason}`
      : `No simulated value available. ${reason}`;
  }
  const field = props.source ? ` (${props.source.field})` : "";
  if (baseline.value === null) {
    const source = props.source?.value;
    const reason = control.value?.reason ?? "No finite model default.";
    return source === undefined ? reason : `Source value ${source}${unit}${field}. ${reason}`;
  }
  const limit = baseline.value < 0 ? " Experimental values start at 0." : "";
  const defaultField = declaredDefault.value === null ? "" : field;
  const modelDefault = `Model default ${baseline.value}${unit}${defaultField}.${limit}`;
  if (direction.value === "above" || direction.value === "below") {
    const comparison = direction.value === "above" ? "Above" : "Below";
    return `${comparison} model default. Experimental value ${value.value}${unit}. ${modelDefault}`;
  }
  return modelDefault;
});
const exact = useTemplateRef<HTMLInputElement>("exact");

function update(event: Event): void {
  if (!control.value) return;
  const input = event.currentTarget as HTMLInputElement;
  const next = input.valueAsNumber;
  if (
    input.type === "number" &&
    (input.value === displayValue.value || (next >= 0 && next === value.value))
  )
    return;
  if (Number.isFinite(next) && next >= 0) simulation?.setOverride(control.value.id, next);
  if (input.type === "number") input.value = displayValue.value;
}

function focusExact(event: FocusEvent): void {
  focused.value = true;
  (event.currentTarget as HTMLInputElement).value = exactValue.value;
}

function blurExact(event: FocusEvent): void {
  update(event);
  focused.value = false;
  (event.currentTarget as HTMLInputElement).value = compactValue.value;
}

function reset(): void {
  if (control.value) simulation?.clearOverride(control.value.id);
  exact.value?.focus({ preventScroll: true });
}

const scanId = `${id}-scan`;
const scanMenu = useTemplateRef<HTMLElement>("scanMenu");
const minField = useTemplateRef<HTMLInputElement>("minField");
const scanOpen = ref(false);
const scanMin = ref<number | string>("");
const scanMax = ref<number | string>("");
const scanCount = ref<number | string>(5);
const scanError = ref("");
const scanUnavailable = computed(() => {
  if (baseline.value === null) return "A range scan needs a finite model default.";
  if (simulation?.scanProgress.value) return "A range scan is running.";
  return "";
});

function toggleScan(event: ToggleEvent): void {
  scanOpen.value = event.newState === "open";
  if (!scanOpen.value || baseline.value === null) return;
  const center = baseline.value;
  const radius = Math.max(Number.MIN_VALUE, Math.abs(center) / 2);
  scanMin.value = center <= 0 ? 0 : Number((center - radius).toPrecision(15));
  scanMax.value =
    center <= 0 ? 1 : Math.min(Number.MAX_VALUE, Number((center + radius).toPrecision(15)));
  scanCount.value = 5;
  scanError.value = "";
  void nextTick(() => minField.value?.focus({ preventScroll: true }));
}

function submitScan(): void {
  const [min, max, count] = [scanMin.value, scanMax.value, scanCount.value];
  if (!control.value?.editable || scanUnavailable.value) return;
  if (
    typeof min !== "number" ||
    typeof max !== "number" ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min < 0 ||
    max <= min
  ) {
    scanError.value = "Enter nonnegative finite bounds with the maximum above the minimum.";
    return;
  }
  if (
    typeof count !== "number" ||
    !Number.isInteger(count) ||
    count < 3 ||
    count > MAX_SCAN_SAMPLES
  ) {
    scanError.value = `Enter 3 to ${MAX_SCAN_SAMPLES} samples.`;
    return;
  }
  const values = Array.from({ length: count }, (_, i) => interpolate([min, max], i / (count - 1)));
  const declared = baseline.value;
  if (declared !== null) {
    // Keep an interior sample at the exact authored value when spacing differs only by rounding.
    const match = values.findIndex(
      (sample, i) =>
        i > 0 &&
        i < values.length - 1 &&
        declared > values[i - 1]! &&
        declared < values[i + 1]! &&
        Math.abs(sample - declared) <= Math.abs(declared) * Number.EPSILON * 2,
    );
    if (match >= 0) values[match] = declared;
  }
  if (values.some((value, i) => !Number.isFinite(value) || (i > 0 && value <= values[i - 1]!))) {
    scanError.value = "Choose a wider range or fewer samples.";
    return;
  }
  scanMenu.value?.hidePopover?.();
  void simulation?.scanParameter(control.value.id, values);
}
</script>

<template>
  <div
    v-if="simulation && control"
    class="simulation-value relative -my-px flex w-max items-center gap-1"
    :data-direction="direction"
    :style="{ '--parameter-scan-anchor': `--${scanId}` }"
    :title="description"
    @click.stop
  >
    <!-- the fields are 22 px high, a line of the table 20 px: the margin keeps the row as high
    as before the simulation arrived, so the rows below do not move when the inputs appear -->
    <span :id="descriptionId" class="sr-only">{{ description }}</span>
    <template v-if="control.editable">
      <input
        type="range"
        class="simulation-slider h-4 w-[3.5rem] shrink-0"
        :aria-label="`Adjust ${control.label}`"
        :aria-describedby="descriptionId"
        :aria-valuetext="value === null ? 'No experimental value set' : undefined"
        min="0"
        :max="rangeMax"
        step="any"
        :value="Math.max(0, value ?? 0)"
        data-testid="simulation-slider"
        @input="update"
      />
      <div class="relative">
        <input
          ref="exact"
          type="number"
          min="0"
          step="any"
          class="simulation-exact h-[1.375rem] rounded border border-gray-300 bg-white px-1 font-mono text-[11px] text-gray-900"
          :class="{ 'pr-3.5': direction === 'above' || direction === 'below' }"
          :style="{ '--simulation-digits': `${fieldWidth}ch` }"
          :aria-label="`Simulation ${control.label}`"
          :aria-describedby="descriptionId"
          :value="displayValue"
          placeholder="unset"
          data-testid="simulation-input"
          @focus="focusExact"
          @blur="blurExact"
          @change="update"
          @keydown.enter.prevent="update"
        />
        <component
          :is="direction === 'above' ? ArrowUpIcon : ArrowDownIcon"
          v-if="direction === 'above' || direction === 'below'"
          class="simulation-direction pointer-events-none absolute top-1/2 right-0.5 size-3 -translate-y-1/2"
          aria-hidden="true"
          :stroke-width="2.5"
        />
      </div>
    </template>
    <span
      v-else
      class="font-mono text-[11px] tabular-nums"
      data-testid="simulation-computed-value"
      >{{ sampled ? compact(sampled.value) : "–" }}</span
    >
    <button
      v-if="control.editable"
      type="button"
      class="simulation-scan-trigger flex size-[1.375rem] shrink-0 items-center justify-center rounded text-gray-600 hover:bg-gray-100 aria-disabled:cursor-not-allowed aria-disabled:text-gray-500"
      :popovertarget="scanUnavailable ? undefined : scanId"
      :aria-controls="scanId"
      :aria-label="`Run range scan for ${control.label}`"
      :aria-disabled="scanUnavailable ? true : undefined"
      :aria-describedby="scanUnavailable ? `${scanId}-unavailable` : undefined"
      :title="scanUnavailable || 'Run range scan'"
      data-testid="simulation-scan-open"
    >
      <ChartNoAxesCombinedIcon class="size-3.5" aria-hidden="true" />
    </button>
    <span
      v-if="control.editable && scanUnavailable"
      :id="`${scanId}-unavailable`"
      class="sr-only"
      >{{ scanUnavailable }}</span
    >
    <button
      v-if="control.editable"
      type="button"
      class="flex size-[1.375rem] shrink-0 items-center justify-center rounded text-gray-600 hover:bg-gray-100"
      :class="{ invisible: override === undefined }"
      :aria-label="`Reset ${control.label} to model default`"
      title="Reset to model default"
      data-testid="simulation-input-reset"
      @click="reset"
    >
      <RotateCcwIcon class="size-3.5" aria-hidden="true" />
    </button>
    <div
      v-if="control.editable"
      :id="scanId"
      ref="scanMenu"
      popover="auto"
      class="simulation-scan-menu w-60 max-w-[calc(100vw-1rem)] rounded border border-gray-300 p-2.5 text-xs whitespace-normal text-gray-900 shadow-lg"
      title=""
      data-testid="simulation-scan-popover"
      @beforetoggle="toggleScan"
      @keydown.esc.stop
    >
      <form
        v-if="scanOpen"
        class="grid grid-cols-2 gap-2"
        :aria-label="`Range scan for ${control.label}`"
        novalidate
        @submit.prevent="submitScan"
      >
        <p class="col-span-2 break-words font-medium">Scan {{ control.label }}</p>
        <label class="grid gap-1 text-gray-600">
          Minimum
          <input
            ref="minField"
            v-model="scanMin"
            type="number"
            min="0"
            step="any"
            class="min-w-0 rounded border border-gray-300 bg-white px-1 py-0.5 font-mono text-gray-900"
            data-testid="simulation-scan-min"
          />
        </label>
        <label class="grid gap-1 text-gray-600">
          Maximum
          <input
            v-model="scanMax"
            type="number"
            min="0"
            step="any"
            class="min-w-0 rounded border border-gray-300 bg-white px-1 py-0.5 font-mono text-gray-900"
            data-testid="simulation-scan-max"
          />
        </label>
        <label class="grid gap-1 text-gray-600">
          Samples
          <input
            v-model="scanCount"
            type="number"
            :min="3"
            :max="MAX_SCAN_SAMPLES"
            class="min-w-0 rounded border border-gray-300 bg-white px-1 py-0.5 font-mono text-gray-900"
            data-testid="simulation-scan-count"
          />
        </label>
        <button
          type="submit"
          class="simulation-scan-run self-end rounded bg-link px-2 py-1 font-medium disabled:opacity-60"
          :disabled="!!scanUnavailable"
          data-testid="simulation-scan-run"
        >
          Run scan
        </button>
        <p v-if="scanError" class="col-span-2 text-gray-700" role="alert">{{ scanError }}</p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.simulation-value {
  --value-accent: #626973;
}

.simulation-value[data-direction="above"] {
  --value-accent: #a34c02;
}

.simulation-value[data-direction="below"] {
  --value-accent: #0067a7;
}

:global([data-theme="dark"] .simulation-value) {
  --value-accent: #a8b0bc;
}

:global([data-theme="dark"] .simulation-value[data-direction="above"]) {
  --value-accent: #f7b76b;
}

:global([data-theme="dark"] .simulation-value[data-direction="below"]) {
  --value-accent: #68c5fc;
}

.simulation-slider {
  accent-color: var(--value-accent);
}

.simulation-exact {
  appearance: textfield;
  width: calc(var(--simulation-digits) + 0.5rem + 2px);
}

.simulation-value:is([data-direction="above"], [data-direction="below"]) .simulation-exact {
  width: calc(var(--simulation-digits) + 1.125rem + 2px);
  border-color: var(--value-accent);
}

.simulation-exact::-webkit-inner-spin-button,
.simulation-exact::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}

.simulation-direction {
  color: var(--value-accent);
}

.simulation-scan-trigger {
  anchor-name: var(--parameter-scan-anchor);
}

.simulation-scan-menu {
  inset: 0.75rem 0.75rem auto auto;
  margin: 0;
  background: var(--workspace-panel, var(--color-white));
}

.simulation-scan-run {
  color: var(--workspace-panel, white);
}

@supports (position-anchor: --simulation-scan) {
  .simulation-scan-menu {
    position-anchor: var(--parameter-scan-anchor);
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
}
</style>
