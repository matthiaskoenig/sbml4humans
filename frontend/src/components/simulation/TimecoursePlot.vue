<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch, watchPostEffect } from "vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";

import {
  type Domain,
  fraction,
  interpolate,
  linearTicks,
  logTicks,
  nearestSample,
  numberLabel,
  plotBounds,
  type Scale,
  type SimulationResult,
  type TraceStyle,
  tickLabels,
  traceStyle,
  visitTraceSamples,
} from "@/components/simulation/timecourse";
import { useTheme } from "@/theme";

const props = defineProps<{
  result: SimulationResult;
  visibleKeys: ReadonlySet<string>;
  currentIndex?: number;
  selectedKey?: string | null;
  scanOutput?: string;
  traceStyles?: ReadonlyMap<string, TraceStyle>;
  scale: Scale;
}>();
const emit = defineEmits<{ seek: [index: number]; "update:scale": [scale: Scale] }>();

const MAX_TRACE_SAMPLES = 90_000;
const { theme } = useTheme();
const canvas = shallowRef<HTMLCanvasElement>();
const size = shallowRef({ width: 0, height: 0 });
const frame = shallowRef<{ left: number; top: number; width: number; height: number }>();
const series = computed(() =>
  props.result.series
    .map((series, index) => ({ series, index }))
    .filter(({ series }) => props.visibleKeys.has(series.key)),
);
const xDomain = computed<Domain>(() => {
  const { times } = props.result;
  let start = times[0] ?? Infinity;
  let end = times[times.length - 1] ?? -Infinity;
  for (const { times } of props.result.series) {
    if (!times?.length) continue;
    start = Math.min(start, times[0]!);
    end = Math.max(end, times[times.length - 1]!);
  }
  return start <= end ? [start, end] : [0, 1];
});
const bounds = computed(() => plotBounds(series.value, props.scale));
const hasData = computed(
  () =>
    bounds.value.finite - (props.scale === "log" ? bounds.value.nonPositive : 0) > 0 &&
    series.value.some(({ series }) => (series.times ?? props.result.times).length > 0),
);
const yLabel = computed(() => {
  const units = new Set(series.value.map(({ series }) => series.unit ?? ""));
  if (units.size > 1) return "Value (mixed units)";
  const unit = units.values().next().value;
  return unit ? `Value (${unit})` : "Value";
});
const xLabel = computed(() => (props.result.timeUnit ? `Time (${props.result.timeUnit})` : "Time"));
const missingValueUnit = computed(() => series.value.some(({ series }) => !series.unit));
const plotLabel = computed(() =>
  props.scanOutput ? `Parameter scan for ${props.scanOutput}` : "Time course",
);
const canvasLabel = computed(() => {
  const [start, end] = xDomain.value;
  const unit = props.result.timeUnit ? ` ${props.result.timeUnit}` : "";
  const scale = props.scale === "log" ? "base-10 logarithmic" : "linear";
  const description = `${plotLabel.value} from ${numberLabel(start)} to ${numberLabel(end)}${unit} with a ${scale} vertical scale.`;
  return props.currentIndex === undefined
    ? description
    : `${description} Use the time slider to inspect sample values.`;
});
const cursor = computed(() => {
  if (props.currentIndex === undefined) return null;
  const current = props.result.times[props.currentIndex];
  const geometry = frame.value;
  if (current === undefined || !geometry) return null;
  return {
    left: `${geometry.left + fraction(current, xDomain.value) * geometry.width}px`,
    top: `${geometry.top}px`,
    height: `${geometry.height}px`,
  };
});

let observer: ResizeObserver | undefined;
const navigation = usePanelNavigation();
const zoom = computed(() => navigation?.zoom?.value ?? 1);
function observeSize(): void {
  observer?.disconnect();
  if (!canvas.value) return;
  const element = canvas.value;
  function measure() {
    const { clientWidth: width, clientHeight: height } = element;
    if (width !== size.value.width || height !== size.value.height) size.value = { width, height };
  }
  size.value = { width: element.clientWidth, height: element.clientHeight };
  const Observer = element.ownerDocument.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
  if (Observer) {
    observer = new Observer(measure);
    observer.observe(element);
  }
}
onMounted(observeSize);
watch([() => navigation?.document?.value, zoom], observeSize, { flush: "post" });
onUnmounted(() => observer?.disconnect());

watchPostEffect(() => {
  const { width, height } = size.value;
  const element = canvas.value;
  const dark = theme.value === "dark";
  if (!element || width <= 0 || height <= 0) return;
  const context = element.getContext("2d");
  if (!context) return;
  const ratio = Math.min(element.ownerDocument.defaultView?.devicePixelRatio || 1, 2) * zoom.value;
  element.width = Math.round(width * ratio);
  element.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const styles = getComputedStyle(element);
  const grid = styles.getPropertyValue("--workspace-divider");
  const axis = styles.getPropertyValue("--workspace-frame");
  const text = styles.getPropertyValue("--color-gray-500");
  const mono = styles.getPropertyValue("--font-mono");
  context.font = `10px ${mono.trim() || "monospace"}`;
  context.lineWidth = 1;

  const verticalTickCount = Math.max(2, Math.floor((height - 43) / 27));
  const vertical = hasData.value
    ? (props.scale === "log" ? logTicks : linearTicks)(bounds.value.y, verticalTickCount)
    : [];
  const verticalLabels = tickLabels(vertical, props.scale);
  const left = Math.min(
    width * 0.42,
    Math.max(44, ...verticalLabels.map((label) => context.measureText(label).width + 11)),
  );
  const top = 10;
  const plotWidth = Math.max(1, width - left - 12);
  const plotHeight = Math.max(1, height - top - 41);
  frame.value = { left, top, width: plotWidth, height: plotHeight };
  const x = (time: number) => left + fraction(time, xDomain.value) * plotWidth;
  const y = (value: number) => top + (1 - fraction(value, bounds.value.y)) * plotHeight;
  const bottom = top + plotHeight;

  context.strokeStyle = grid;
  context.fillStyle = text;
  context.textAlign = "right";
  context.textBaseline = "middle";
  vertical.forEach((value, index) => {
    const position = y(value);
    context.beginPath();
    context.moveTo(left, position);
    context.lineTo(left + plotWidth, position);
    context.strokeStyle = props.scale === "linear" && value === 0 ? axis : grid;
    context.stroke();
    context.fillText(verticalLabels[index]!, left - 7, position, Math.max(1, left - 9));
  });

  const horizontal = linearTicks(xDomain.value, Math.max(2, Math.floor(plotWidth / 69)));
  const horizontalLabels = tickLabels(horizontal, "linear");
  context.textAlign = "center";
  context.textBaseline = "top";
  context.strokeStyle = grid;
  horizontal.forEach((value, index) => {
    const position = x(value);
    const label = horizontalLabels[index]!;
    context.beginPath();
    context.moveTo(position, top);
    context.lineTo(position, bottom);
    context.stroke();
    const half = Math.min(plotWidth / 5, context.measureText(label).width / 2);
    context.fillText(
      label,
      Math.max(half + 1, Math.min(width - half - 1, position)),
      bottom + 6,
      Math.max(1, plotWidth * 0.4),
    );
  });

  context.strokeStyle = axis;
  context.beginPath();
  context.moveTo(left, top);
  context.lineTo(left, bottom);
  context.lineTo(left + plotWidth, bottom);
  context.stroke();
  context.font = `11px ${styles.getPropertyValue("--font-sans").trim() || "sans-serif"}`;
  context.fillText(xLabel.value, left + plotWidth / 2, bottom + 22, plotWidth);

  if (!hasData.value) return;
  context.save();
  context.beginPath();
  context.rect(left - 1, top - 1, plotWidth + 2, plotHeight + 2);
  context.clip();
  context.lineJoin = "round";
  context.lineCap = "round";
  const sampleBudget = Math.max(
    4,
    Math.min(
      Math.floor(plotWidth * zoom.value * 2),
      Math.floor(MAX_TRACE_SAMPLES / Math.max(1, series.value.length)),
    ),
  );
  const active = series.value.find(({ series }) => series.key === props.selectedKey);
  const drawOrder = active
    ? [...series.value.filter((entry) => entry !== active), active]
    : series.value;
  for (const { series: trace, index } of drawOrder) {
    const times = trace.times ?? props.result.times;
    const style = props.traceStyles?.get(trace.key) ?? traceStyle(index, dark);
    context.strokeStyle = style.color;
    context.setLineDash(style.dash);
    context.lineWidth = trace.key === props.selectedKey ? 2.4 : 1.4;
    context.beginPath();
    let lastX = 0;
    let lastY = 0;
    let isolated = false;
    function drawIsolated() {
      if (!isolated) return;
      context!.moveTo(lastX - 0.6, lastY);
      context!.lineTo(lastX + 0.6, lastY);
    }
    visitTraceSamples(
      trace.values,
      Math.min(trace.values.length, times.length),
      sampleBudget,
      props.scale,
      (sample, start) => {
        if (start) drawIsolated();
        const value = trace.values[sample]!;
        lastX = x(times[sample]!);
        lastY = y(props.scale === "log" ? Math.log10(value) : value);
        if (start) context.moveTo(lastX, lastY);
        else context.lineTo(lastX, lastY);
        isolated = start;
      },
    );
    drawIsolated();
    context.stroke();
  }
  context.restore();
});

let dragPointer: number | null = null;
function seek(event: PointerEvent, initial: boolean): void {
  if (
    props.currentIndex === undefined ||
    !canvas.value ||
    !frame.value ||
    !props.result.times.length
  )
    return;
  const { left, top, width, height } = frame.value;
  const rect = canvas.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = ((event.clientX - rect.left) * size.value.width) / rect.width - left;
  const y = ((event.clientY - rect.top) * size.value.height) / rect.height - top;
  if (initial) {
    if (event.button !== 0 || x < 0 || x > width || y < 0 || y > height) return;
    dragPointer = event.pointerId;
    canvas.value.setPointerCapture?.(event.pointerId);
  }
  if (dragPointer !== event.pointerId) return;
  const offset = Math.min(1, Math.max(0, x / width));
  emit("seek", nearestSample(props.result.times, interpolate(xDomain.value, offset)));
}

function endSeek(event: PointerEvent): void {
  if (dragPointer === event.pointerId) dragPointer = null;
}

const excluded = computed(() => (props.scale === "log" ? bounds.value.nonPositive : 0));
</script>

<template>
  <figure
    class="simulation-plot flex min-w-0 flex-col overflow-hidden"
    data-testid="simulation-plot"
    :aria-label="plotLabel"
  >
    <div class="plot-toolbar flex min-w-0 items-center justify-between gap-2">
      <span class="min-w-0 truncate text-gray-600" :title="yLabel">{{ yLabel }}</span>
      <div class="scale-control flex shrink-0" role="group" aria-label="Vertical scale">
        <button
          type="button"
          :aria-pressed="scale === 'linear'"
          data-testid="simulation-scale-linear"
          @click="emit('update:scale', 'linear')"
        >
          Linear
        </button>
        <button
          type="button"
          :aria-pressed="scale === 'log'"
          data-testid="simulation-scale-log"
          @click="emit('update:scale', 'log')"
        >
          Log₁₀
        </button>
      </div>
    </div>
    <div class="plot-surface relative min-h-0 flex-1">
      <canvas
        ref="canvas"
        class="absolute inset-0 h-full w-full"
        :class="{ 'cursor-crosshair touch-pan-y': currentIndex !== undefined }"
        role="img"
        :aria-label="canvasLabel"
        @pointerdown="seek($event, true)"
        @pointermove="seek($event, false)"
        @pointerup="endSeek"
        @pointercancel="endSeek"
        @lostpointercapture="endSeek"
      />
      <div
        v-if="cursor"
        aria-hidden="true"
        class="plot-cursor pointer-events-none absolute"
        :style="cursor"
      />
      <p
        v-if="!hasData"
        class="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-gray-500"
      >
        {{
          !series.length
            ? scanOutput
              ? "Select values to display their scan curves."
              : "Select variables to display their time courses."
            : scale === "log" && bounds.nonPositive
              ? "The selected variables have no positive values."
              : "The selected variables have no finite values."
        }}
      </p>
    </div>
    <figcaption
      v-if="excluded || bounds.missing || !result.timeUnit || missingValueUnit"
      class="plot-note flex flex-wrap gap-x-1.5 text-gray-600"
      data-testid="simulation-scale-note"
    >
      <span v-if="excluded">
        {{ excluded.toLocaleString() }} non-positive
        {{ excluded === 1 ? "sample" : "samples" }} omitted on the log scale.
      </span>
      <span v-if="bounds.missing">
        {{ bounds.missing.toLocaleString() }} non-finite
        {{ bounds.missing === 1 ? "sample" : "samples" }} omitted.
      </span>
      <span v-if="!result.timeUnit">Time unit unspecified.</span>
      <span v-if="missingValueUnit">Units unspecified for some curves.</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.simulation-plot {
  min-height: 11rem;
  background: var(--workspace-chrome);
  border: 1px solid var(--workspace-divider);
  border-radius: 3px;
  font-size: 0.75rem;
}

.plot-toolbar {
  min-height: 2rem;
  padding: 0.25rem 0.45rem 0.125rem 0.65rem;
}

.scale-control {
  overflow: hidden;
  border: 1px solid var(--workspace-frame);
  border-radius: 3px;
  background: var(--workspace-panel);
}

.scale-control button {
  min-height: 1.5rem;
  padding: 0.0625rem 0.45rem;
  color: var(--color-gray-500);
}

.scale-control button + button {
  border-inline-start: 1px solid var(--workspace-frame);
}

.scale-control button:hover {
  background: var(--workspace-raised);
}

.scale-control button[aria-pressed="true"] {
  background: var(--workspace-header);
  color: var(--color-gray-950);
}

.scale-control button:focus-visible {
  outline-offset: -2px;
}

.plot-cursor {
  border-inline-start: 2px solid var(--color-gray-950);
  box-shadow: 0 0 0 1px var(--workspace-chrome);
  transform: translateX(-1px);
}

.plot-cursor::before {
  position: absolute;
  top: -3px;
  left: -4px;
  width: 6px;
  height: 6px;
  border: 1px solid var(--workspace-chrome);
  border-radius: 50%;
  background: var(--color-gray-950);
  content: "";
}

.plot-note {
  padding: 0.25rem 0.65rem;
  border-top: 1px solid var(--workspace-divider);
}
</style>
