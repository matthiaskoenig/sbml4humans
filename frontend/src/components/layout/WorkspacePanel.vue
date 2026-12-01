<script setup lang="ts">
import {
  ArrowDownLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  MinusIcon,
  PlusIcon,
  ZoomInIcon,
} from "@lucide/vue";
import { computed, provide, ref, useId, useTemplateRef } from "vue";

import { PanelNavigationKey } from "@/components/layout/panelNavigation";
import { usePanelWindow } from "@/components/layout/panelWindow";
import { readStorage, writeStorage } from "@/storage";

const props = withDefaults(defineProps<{ name: string; title: string; collapsed?: boolean }>(), {
  collapsed: false,
});
const emit = defineEmits<{ collapse: [] }>();
const navigation = ref<HTMLElement | null>(null);
const detached = usePanelWindow(() => props.title);
const zoomable = props.name !== "network";
const zoomId = `workspace-zoom-${useId()}`;
const zoomMenu = useTemplateRef<HTMLElement>("zoomMenu");
const minZoom = 50;
const maxZoom = 200;
const defaultZoom = 100;
const zoomStep = 10;
const zoomKey = `sbml4humans.panel-zoom.${props.name}`;
const savedZoom = zoomable ? Number(readStorage(zoomKey)) : defaultZoom;
const zoomPercent = ref(
  savedZoom >= minZoom && savedZoom <= maxZoom && savedZoom % zoomStep === 0
    ? savedZoom
    : defaultZoom,
);
const zoom = computed(() => zoomPercent.value / 100);
let lastWheelTime = -Infinity;

provide(PanelNavigationKey, {
  target: navigation,
  document: computed(() => detached.target.value?.ownerDocument ?? document),
  zoom: zoomable ? zoom : undefined,
  open: () => {
    if (props.collapsed) emit("collapse");
  },
});

function setZoom(value: number): void {
  const clamped = Math.max(minZoom, Math.min(maxZoom, value));
  if (clamped === zoomPercent.value) return;
  zoomPercent.value = clamped;
  writeStorage(zoomKey, String(clamped));
}

function zoomWheel(event: WheelEvent): void {
  if (!zoomable || event.defaultPrevented || (!event.ctrlKey && !event.metaKey) || !event.deltaY)
    return;
  event.preventDefault();
  // Wheel and pinch gestures can emit many events per frame.
  const now = performance.now();
  if (now - lastWheelTime < 100) return;
  lastWheelTime = now;
  setZoom(zoomPercent.value - Math.sign(event.deltaY) * zoomStep);
}

function zoomKeydown(event: KeyboardEvent): void {
  if (
    !zoomable ||
    props.collapsed ||
    event.defaultPrevented ||
    (!event.ctrlKey && !event.metaKey) ||
    event.altKey ||
    (event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")
  )
    return;
  if (event.key === "+" || event.key === "=") setZoom(zoomPercent.value + zoomStep);
  else if (event.key === "-") setZoom(zoomPercent.value - zoomStep);
  else if (event.key === "0") setZoom(defaultZoom);
  else return;
  event.preventDefault();
}

function dismissZoom(event: KeyboardEvent): void {
  if (zoomMenu.value?.matches(":popover-open")) event.stopPropagation();
}

function popout(event: MouseEvent): void {
  if (detached.target.value) void detached.restore();
  else {
    if (props.collapsed) emit("collapse");
    detached.open(event.currentTarget as HTMLElement);
  }
}
</script>

<template>
  <div
    v-if="detached.target.value"
    class="workspace-panel flex min-h-0 min-w-0 flex-1 items-center justify-center bg-white p-3 text-xs text-gray-600"
    :data-testid="`workspace-detached-${name}`"
  >
    <button
      class="inline-flex items-center gap-1 text-link hover:underline"
      type="button"
      @click="detached.restore()"
    >
      <ArrowDownLeftIcon class="size-3.5" aria-hidden="true" />
      Return {{ title }} to dashboard
    </button>
  </div>
  <Teleport :to="detached.target.value ?? 'body'" :disabled="!detached.target.value">
    <section
      class="workspace-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      :aria-label="`${title} panel`"
      :data-testid="`workspace-panel-${name}`"
      @keydown="zoomKeydown"
    >
      <header class="workspace-panel-header flex h-7 min-w-0 shrink-0 items-center gap-1 px-2">
        <button
          v-tooltip.bottom="`${collapsed ? 'Expand' : 'Collapse'} ${title}`"
          type="button"
          class="workspace-icon-button"
          :aria-label="`${collapsed ? 'Expand' : 'Collapse'} ${title}`"
          :aria-expanded="!collapsed"
          :aria-controls="`workspace-panel-${name}-body`"
          :data-testid="`workspace-collapse-${name}`"
          @click="emit('collapse')"
        >
          <ChevronRightIcon v-if="collapsed" class="size-3.5" />
          <ChevronDownIcon v-else class="size-3.5" />
        </button>
        <h2 class="workspace-panel-title min-w-0 shrink-0 truncate font-bold">{{ title }}</h2>
        <div
          ref="navigation"
          class="workspace-panel-navigation flex min-w-0 flex-1 items-center gap-1"
          :data-testid="`workspace-navigation-${name}`"
        >
          <slot name="tools" />
        </div>
        <div
          v-if="zoomable && !collapsed"
          class="inline-flex shrink-0 items-center"
          :style="{ '--workspace-zoom-anchor': `--${zoomId}` }"
          @keydown.esc="dismissZoom"
        >
          <button
            v-tooltip.bottom="`${title} zoom · ${zoomPercent}%`"
            type="button"
            class="workspace-icon-button workspace-zoom-trigger"
            :popovertarget="zoomId"
            :aria-controls="zoomId"
            :aria-label="`${title} zoom, ${zoomPercent}%`"
            :data-testid="`workspace-zoom-${name}`"
          >
            <ZoomInIcon class="size-3.5" aria-hidden="true" />
          </button>
          <div
            :id="zoomId"
            ref="zoomMenu"
            popover="auto"
            role="group"
            :aria-label="`${title} zoom controls`"
            class="workspace-zoom-menu rounded border border-gray-300 p-1 text-xs text-gray-900 shadow-lg"
          >
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="workspace-icon-button disabled:opacity-40"
                :aria-label="`Zoom out ${title}`"
                :disabled="zoomPercent === minZoom"
                @click="setZoom(zoomPercent - zoomStep)"
              >
                <MinusIcon class="size-3.5" aria-hidden="true" />
              </button>
              <output class="w-10 text-center tabular-nums">{{ zoomPercent }}%</output>
              <button
                type="button"
                class="workspace-icon-button disabled:opacity-40"
                :aria-label="`Zoom in ${title}`"
                :disabled="zoomPercent === maxZoom"
                @click="setZoom(zoomPercent + zoomStep)"
              >
                <PlusIcon class="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="rounded px-1.5 py-0.5 hover:bg-gray-100 disabled:opacity-40"
                :aria-label="`Reset ${title} zoom`"
                :disabled="zoomPercent === defaultZoom"
                @click="setZoom(defaultZoom)"
              >
                Reset
              </button>
            </div>
          </div>
        </div>
        <button
          v-tooltip.bottom="
            detached.target.value
              ? `Return ${title} to dashboard · Esc`
              : `Open ${title} in another window`
          "
          type="button"
          class="workspace-icon-button"
          :aria-label="
            detached.target.value
              ? `Return ${title} to dashboard`
              : `Open ${title} in another window`
          "
          :aria-pressed="!!detached.target.value"
          :data-testid="`workspace-popout-${name}`"
          @click="popout"
        >
          <ArrowDownLeftIcon v-if="detached.target.value" class="size-3.5" />
          <ExternalLinkIcon v-else class="size-3.5" />
        </button>
      </header>
      <p v-if="detached.error.value" class="px-2 py-1 text-xs text-gray-700" role="alert">
        {{ detached.error.value }}
      </p>
      <div
        v-show="!collapsed"
        :id="`workspace-panel-${name}-body`"
        class="workspace-panel-body flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        :tabindex="zoomable ? 0 : undefined"
        @wheel="zoomWheel"
      >
        <div
          v-if="zoomable"
          class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          :style="{ zoom }"
        >
          <slot />
        </div>
        <slot v-else />
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.workspace-zoom-trigger {
  anchor-name: var(--workspace-zoom-anchor);
}

.workspace-zoom-menu {
  inset: 0.75rem 0.75rem auto auto;
  margin: 0;
  background: var(--workspace-panel, var(--color-white));
}

@supports (position-anchor: --workspace-zoom) {
  .workspace-zoom-menu {
    position-anchor: var(--workspace-zoom-anchor);
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
}
</style>
