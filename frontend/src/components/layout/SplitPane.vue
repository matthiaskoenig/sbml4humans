<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { readStorage, writeStorage } from "@/storage";

const props = withDefaults(
  defineProps<{
    direction: "horizontal" | "vertical";
    storageKey: string;
    initial: number;
    modelValue?: number;
    min?: number;
    collapsed?: boolean;
    /** Keep a collapsed pane mounted as a compact header instead of removing it. */
    collapsedSize?: number;
    sizedPane?: "first" | "second";
    handleName?: string;
    handleLabel?: string;
  }>(),
  {
    modelValue: undefined,
    min: 120,
    collapsed: false,
    collapsedSize: 0,
    sizedPane: "first",
    handleName: undefined,
    handleLabel: "resize the panes",
  },
);
const emit = defineEmits<{ "update:modelValue": [size: number] }>();

const key = computed(() => `sbml4humans.split.${props.storageKey}`);
/** The size the reader asked for, which is the one remembered. */
const localPreferred = ref(Number(readStorage(key.value)) || props.initial);
const preferred = computed({
  get: () => props.modelValue ?? localPreferred.value,
  set: (value: number) => {
    localPreferred.value = value;
    emit("update:modelValue", value);
  },
});
/** The size of the container along the split, zero until the first layout is measured. */
const available = ref(0);
const container = ref<HTMLElement | null>(null);
const horizontal = computed(() => props.direction === "horizontal");
let observer: ResizeObserver | null = null;
let resizeFrame = 0;

/** The pane shows as much of the size the reader asked for as this window allows: a size dragged
 * on a wide screen would otherwise squeeze the other pane away on a narrow one, and the reader
 * gets it back as soon as the window is wide enough again. */
const size = computed(() => {
  if (available.value <= 0) return preferred.value;
  return Math.min(
    Math.max(preferred.value, props.min),
    Math.max(available.value - props.min, props.min),
  );
});

function measure(): void {
  const rect = container.value?.getBoundingClientRect();
  available.value = (horizontal.value ? rect?.width : rect?.height) ?? 0;
}

onMounted(() => {
  measure();
  window.addEventListener("resize", measure);
  if (typeof ResizeObserver !== "undefined" && container.value) {
    observer = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(measure);
    });
    observer.observe(container.value);
  }
});

let drag: {
  pointer: number;
  coordinate: number;
  value: number;
  preferred: number;
  cursor: string;
  userSelect: string;
} | null = null;

/** One arrow key press, in px. */
const STEP = 16;

function onPointerDown(event: PointerEvent): void {
  if (drag || event.button !== 0 || event.isPrimary === false) return;
  event.preventDefault();
  drag = {
    pointer: event.pointerId,
    coordinate: horizontal.value ? event.clientX : event.clientY,
    value: size.value,
    preferred: preferred.value,
    cursor: document.body.style.cursor,
    userSelect: document.body.style.userSelect,
  };
  const handle = event.currentTarget as HTMLElement;
  handle.focus({ preventScroll: true });
  handle.setPointerCapture(event.pointerId);
  document.body.style.cursor = horizontal.value ? "col-resize" : "row-resize";
  document.body.style.userSelect = "none";
}

function onPointerMove(event: PointerEvent): void {
  if (!drag || drag.pointer !== event.pointerId || !container.value) return;
  const rect = container.value.getBoundingClientRect();
  const total = horizontal.value ? rect.width : rect.height;
  available.value = total;
  const coordinate = horizontal.value ? event.clientX : event.clientY;
  const delta = (coordinate - drag.coordinate) * (props.sizedPane === "first" ? 1 : -1);
  preferred.value = Math.min(
    Math.max(drag.value + delta, props.min),
    Math.max(total - props.min, props.min),
  );
}

function onPointerUp(cancel = false): void {
  if (!drag) return;
  preferred.value = cancel ? drag.preferred : Math.round(preferred.value);
  document.body.style.cursor = drag.cursor;
  document.body.style.userSelect = drag.userSelect;
  if (!cancel) writeStorage(key.value, String(preferred.value));
  drag = null;
}

onBeforeUnmount(() => {
  window.removeEventListener("resize", measure);
  observer?.disconnect();
  cancelAnimationFrame(resizeFrame);
  onPointerUp(true);
});

/** The keyboard path of the separator: the arrow keys along the split move it by `STEP`, within
 * the same bounds as the drag, and remember the size like the end of a drag does. */
function onKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape" && drag) {
    event.preventDefault();
    onPointerUp(true);
    return;
  }
  const keys = horizontal.value ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  const index = keys.indexOf(event.key);
  if (index < 0) return;
  event.preventDefault();
  // right and down move the separator towards the end, which grows the first pane
  const towardsEnd = index === 1;
  const delta = (towardsEnd ? STEP : -STEP) * (props.sizedPane === "first" ? 1 : -1);
  measure();
  // an unmeasured container (no layout yet) only keeps the lower bound
  const max =
    available.value > 0
      ? Math.max(available.value - props.min, props.min)
      : Number.POSITIVE_INFINITY;
  preferred.value = Math.min(Math.max(size.value + delta, props.min), max);
  writeStorage(key.value, String(Math.round(preferred.value)));
}

const valueNow = computed(() => Math.round(size.value));
const renderedSize = computed(() =>
  props.collapsed && props.collapsedSize > 0 ? props.collapsedSize : size.value,
);

const sizedStyle = computed(() => ({
  flex: `0 0 ${renderedSize.value}px`,
  [horizontal.value ? "width" : "height"]: `${renderedSize.value}px`,
}));
</script>

<template>
  <!-- the sized pane is the one which opens and closes: collapsed, it and the separator are left
  out and the other pane has the whole container -->
  <div
    ref="container"
    class="flex min-h-0 min-w-0 flex-1"
    :class="horizontal ? 'flex-row' : 'flex-col'"
  >
    <div
      v-if="!(collapsed && sizedPane === 'first') || collapsedSize > 0"
      class="flex min-h-0 min-w-0 flex-col overflow-hidden"
      :class="sizedPane === 'first' ? '' : 'flex-1'"
      :style="sizedPane === 'first' ? sizedStyle : undefined"
    >
      <slot name="first" />
    </div>
    <div
      v-if="!collapsed"
      class="relative shrink-0 touch-none bg-gray-200 hover:bg-gray-400"
      :class="horizontal ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'"
      role="separator"
      tabindex="0"
      :aria-label="handleLabel"
      :aria-orientation="horizontal ? 'vertical' : 'horizontal'"
      :aria-valuenow="valueNow"
      :aria-valuemin="min"
      :aria-valuemax="Math.max(min, Math.round(available - min))"
      data-testid="split-handle"
      :data-workspace-resize="handleName"
      @keydown="onKeyDown"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp()"
      @pointercancel="onPointerUp(true)"
      @lostpointercapture="onPointerUp()"
    />
    <div
      v-if="!(collapsed && sizedPane === 'second') || collapsedSize > 0"
      class="flex min-h-0 min-w-0 flex-col overflow-hidden"
      :class="sizedPane === 'second' ? '' : 'flex-1'"
      :style="sizedPane === 'second' ? sizedStyle : undefined"
    >
      <slot name="second" />
    </div>
  </div>
</template>
