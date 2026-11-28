<script setup lang="ts">
import { ChevronDownIcon, ChevronRightIcon, Maximize2Icon, Minimize2Icon } from "@lucide/vue";
import { nextTick, provide, ref, watch } from "vue";

import { PanelNavigationKey } from "@/components/layout/panelNavigation";

const props = withDefaults(
  defineProps<{
    name: string;
    title: string;
    collapsed?: boolean;
    maximized?: boolean;
    inactive?: boolean;
    target?: HTMLElement | null;
  }>(),
  { collapsed: false, maximized: false, inactive: false, target: null },
);
const emit = defineEmits<{ collapse: []; maximize: [] }>();
const navigation = ref<HTMLElement | null>(null);
provide(PanelNavigationKey, {
  target: navigation,
  open: () => {
    if (props.collapsed) emit("collapse");
  },
});
let returnFocus: HTMLElement | null = null;

function act(action: "collapse" | "maximize", event: MouseEvent): void {
  returnFocus = event.currentTarget as HTMLElement;
  if (action === "collapse") emit("collapse");
  else emit("maximize");
}

function rememberFocus(): void {
  if (props.maximized && document.activeElement instanceof HTMLElement)
    returnFocus = document.activeElement;
}

// Moving a maximized panel must not lose the keyboard focus inside its controls.
watch([() => props.maximized, () => props.collapsed], async () => {
  const focused = returnFocus;
  returnFocus = null;
  if (!focused) return;
  await nextTick();
  if (focused.isConnected) focused.focus({ preventScroll: true });
});
</script>

<template>
  <Teleport :to="target ?? 'body'" :disabled="!maximized">
    <section
      class="workspace-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      :class="{ 'workspace-panel-maximized': maximized }"
      :inert="inactive || undefined"
      :aria-label="`${title} panel`"
      :data-testid="`workspace-panel-${name}`"
      @keydown.esc="rememberFocus"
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
          @click="act('collapse', $event)"
        >
          <ChevronRightIcon v-if="collapsed" class="size-3.5" />
          <ChevronDownIcon v-else class="size-3.5" />
        </button>
        <h2 class="workspace-panel-title min-w-0 shrink-0 truncate font-semibold">{{ title }}</h2>
        <div
          ref="navigation"
          class="workspace-panel-navigation flex min-w-0 flex-1 items-center gap-1"
          :data-testid="`workspace-navigation-${name}`"
        >
          <slot name="tools" />
        </div>
        <button
          v-tooltip.bottom="
            `${maximized ? 'Restore' : 'Maximize'} ${title}${maximized ? ' · Esc' : ''}`
          "
          type="button"
          class="workspace-icon-button"
          :aria-label="`${maximized ? 'Restore' : 'Maximize'} ${title}`"
          :aria-pressed="maximized"
          :data-testid="`workspace-maximize-${name}`"
          @click="act('maximize', $event)"
        >
          <Minimize2Icon v-if="maximized" class="size-3.5" />
          <Maximize2Icon v-else class="size-3.5" />
        </button>
      </header>
      <div
        v-show="!collapsed"
        :id="`workspace-panel-${name}-body`"
        class="workspace-panel-body flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <slot />
      </div>
    </section>
  </Teleport>
</template>
