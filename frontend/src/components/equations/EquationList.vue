<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import type { OdeEquation, OdeEvent } from "@/api/types";
import { usePanelNavigation } from "@/components/layout/panelNavigation";

/** Keep a continuous scroll range without retaining thousands of KaTeX trees. Measurements
 * replace row estimates in batches; the browser keeps its scroll anchor as formulas settle. */
const props = defineProps<{
  rows: (OdeEquation | OdeEvent)[];
  positions?: readonly number[] | null;
  scroller: HTMLElement | null;
  compact?: boolean;
}>();
const emit = defineEmits<{ range: [range: { start: number; end: number }] }>();
const root = ref<HTMLElement | null>(null);
const navigation = usePanelNavigation();
const zoom = computed(() => navigation?.zoom?.value ?? 1);
function initialRange() {
  const length = props.rows.length;
  return { start: 0, end: length > 80 ? 24 : length };
}
const range = ref(initialRange());
const virtual = computed(() => props.rows.length > 80);
const measurements = new Map<number, number>();
const elements = new Map<Element, number>();
const rowElements = new Map<number, Element>();
const revision = ref(0);
let observer: ResizeObserver | undefined;
let observedViewport: HTMLElement | null = null;
let observedContent: Element | null = null;
let frame = 0;
let measurementFrame = 0;
let destroyed = false;
let frameView = window;
let measurementView = window;

function estimate(row: OdeEquation | OdeEvent): number {
  const lineHeight = props.compact ? 24 : 38;
  if ("trigger" in row) return 70 + (row.assignments?.length ?? 0) * lineHeight;
  const derivative = row.lhs.includes("\\frac") || row.lhs.includes("\\dfrac");
  return Math.max(lineHeight, derivative ? 34 : 0) + Math.max(0, row.lines.length - 1) * 18;
}
const offsets = computed(() => {
  void revision.value;
  const values = new Float64Array(props.rows.length + 1);
  props.rows.forEach((row, index) => {
    values[index + 1] = values[index]! + (measurements.get(index) ?? estimate(row));
  });
  return values;
});
const total = computed(() => offsets.value[props.rows.length] ?? 0);
const visibleRange = computed(() =>
  virtual.value ? range.value : { start: 0, end: props.rows.length },
);
const visible = computed(() =>
  props.rows.slice(visibleRange.value.start, visibleRange.value.end).map((row, offset) => {
    const position = visibleRange.value.start + offset;
    return { row, position, sourcePosition: props.positions?.[position] ?? position };
  }),
);
watch(range, (value) => emit("range", value), { immediate: true });

function positionAt(height: number): number {
  const values = offsets.value;
  let low = 0;
  let high = props.rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle + 1]! <= height) low = middle + 1;
    else high = middle;
  }
  return low;
}

function updateWindow(): void {
  if (!props.scroller?.clientHeight || !root.value) return;
  const viewport = props.scroller.getBoundingClientRect();
  const bounds = root.value.getBoundingClientRect();
  // Rectangles include CSS zoom, while row offsets are measured in layout pixels.
  const visibleTop = (viewport.top - bounds.top) / zoom.value;
  const visibleBottom = (viewport.bottom - bounds.top) / zoom.value;
  const listBottom = (bounds.bottom - bounds.top) / zoom.value;
  if (visibleBottom < -400 || listBottom < visibleTop - 400) {
    if (range.value.start !== 0 || range.value.end !== 0) range.value = { start: 0, end: 0 };
    return;
  }
  const start = positionAt(Math.max(0, visibleTop - 400));
  const end = Math.min(props.rows.length, positionAt(visibleBottom + 400) + 1);
  const next = end <= start ? { start: 0, end: 0 } : { start, end };
  if (next.start !== range.value.start || next.end !== range.value.end) range.value = next;
}
function scheduleWindow(): void {
  if (frame || destroyed) return;
  frameView = root.value?.ownerDocument.defaultView ?? window;
  frame = frameView.requestAnimationFrame(() => {
    frame = 0;
    updateWindow();
  });
}
function measure(element: Element | null, position: number): void {
  const previous = rowElements.get(position);
  if (previous === element) return;
  if (previous) {
    observer?.unobserve(previous);
    elements.delete(previous);
    rowElements.delete(position);
  }
  if (!element) return;
  rowElements.set(position, element);
  elements.set(element, position);
  observer?.observe(element);
}

function observeViewport(element: HTMLElement | null): void {
  if (!observer) return;
  if (observedViewport) observer.unobserve(observedViewport);
  if (observedContent) observer.unobserve(observedContent);
  observedViewport = element;
  observedContent = element?.querySelector("[data-equation-sections]") ?? null;
  if (observedViewport) observer.observe(observedViewport);
  if (observedContent) observer.observe(observedContent);
}

watch(
  () => props.rows,
  () => {
    for (const element of elements.keys()) observer?.unobserve(element);
    elements.clear();
    rowElements.clear();
    measurements.clear();
    revision.value += 1;
    range.value = initialRange();
    scheduleWindow();
  },
);
watch(
  () => props.scroller,
  (element, _, onCleanup) => {
    element?.addEventListener("scroll", scheduleWindow, { passive: true });
    observeViewport(element);
    onCleanup(() => element?.removeEventListener("scroll", scheduleWindow));
    scheduleWindow();
  },
  { immediate: true },
);

function observeSize(): void {
  observer?.disconnect();
  const Observer =
    root.value?.ownerDocument.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
  if (Observer) {
    observer = new Observer((entries) => {
      let changed = false;
      for (const entry of entries) {
        const position = elements.get(entry.target);
        if (position === undefined) continue;
        if (!entry.target.isConnected) {
          observer?.unobserve(entry.target);
          elements.delete(entry.target);
          continue;
        }
        const height =
          entry.borderBoxSize?.[0]?.blockSize ??
          entry.target.getBoundingClientRect().height / zoom.value;
        if (
          height > 0 &&
          Math.abs((measurements.get(position) ?? estimate(props.rows[position]!)) - height) > 0.25
        ) {
          measurements.set(position, height);
          changed = true;
        }
      }
      if (changed && !measurementFrame) {
        measurementView = root.value?.ownerDocument.defaultView ?? window;
        measurementFrame = measurementView.requestAnimationFrame(() => {
          measurementFrame = 0;
          revision.value += 1;
          scheduleWindow();
        });
      }
      scheduleWindow();
    });
    for (const element of elements.keys()) observer.observe(element);
    observeViewport(props.scroller);
  }
  scheduleWindow();
}
onMounted(observeSize);
watch(
  [() => navigation?.document?.value, zoom],
  () => {
    frameView.cancelAnimationFrame(frame);
    frame = 0;
    if (measurementFrame) {
      measurementView.cancelAnimationFrame(measurementFrame);
      measurementFrame = 0;
      revision.value += 1;
    }
    observeSize();
  },
  { flush: "post" },
);
onBeforeUnmount(() => {
  destroyed = true;
  observer?.disconnect();
  frameView.cancelAnimationFrame(frame);
  measurementView.cancelAnimationFrame(measurementFrame);
});

async function reveal(position: number): Promise<void> {
  if (position < 0 || position >= props.rows.length) return;
  if (virtual.value) {
    // Also makes a target available before the panel has a measured viewport.
    range.value = {
      start: Math.max(0, position - 12),
      end: Math.min(props.rows.length, position + 13),
    };
    const scroller = props.scroller;
    if (scroller && root.value && scroller.clientHeight) {
      const top =
        (root.value.getBoundingClientRect().top - scroller.getBoundingClientRect().top) /
          zoom.value +
        scroller.scrollTop;
      scroller.scrollTop = Math.max(0, top + offsets.value[position]! - scroller.clientHeight / 2);
      updateWindow();
    }
  }
  await nextTick();
}
defineExpose({ reveal });
</script>

<template>
  <div ref="root" data-testid="equation-list">
    <div
      v-if="virtual"
      :style="{ height: `${offsets[visibleRange.start]}px` }"
      aria-hidden="true"
    />
    <div
      v-for="{ row, position, sourcePosition } in visible"
      :key="sourcePosition"
      :ref="(element) => measure(element as Element | null, position)"
    >
      <slot :row="row" :position="sourcePosition" />
    </div>
    <div
      v-if="virtual"
      :style="{ height: `${total - offsets[visibleRange.end]!}px` }"
      aria-hidden="true"
    />
  </div>
</template>
