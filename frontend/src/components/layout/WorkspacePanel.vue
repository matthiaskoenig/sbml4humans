<script setup lang="ts">
import {
  ArrowDownLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
} from "@lucide/vue";
import { computed, provide, ref } from "vue";

import { PanelNavigationKey } from "@/components/layout/panelNavigation";
import { usePanelWindow } from "@/components/layout/panelWindow";

const props = withDefaults(defineProps<{ name: string; title: string; collapsed?: boolean }>(), {
  collapsed: false,
});
const emit = defineEmits<{ collapse: [] }>();
const navigation = ref<HTMLElement | null>(null);
const detached = usePanelWindow(() => props.title);
provide(PanelNavigationKey, {
  target: navigation,
  document: computed(() => detached.target.value?.ownerDocument ?? document),
  open: () => {
    if (props.collapsed) emit("collapse");
  },
});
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
      >
        <slot />
      </div>
    </section>
  </Teleport>
</template>
