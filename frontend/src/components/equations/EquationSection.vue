<script setup lang="ts">
import { ChevronRightIcon } from "@lucide/vue";
import { computed, useId } from "vue";

import HelpButton from "@/components/help/HelpButton.vue";
import { conceptEntry, conceptKey } from "@/report/glossary";

/** A section of the differential equations: its heading with the help of its entry of the
 * glossary and the number of its equations, the summary of the entry, and its rows. */
const props = defineProps<{
  concept: string;
  count: number;
  matched?: number;
  compact?: boolean;
  collapsed?: boolean;
}>();
const emit = defineEmits<{ toggle: [] }>();

const entry = computed(() => conceptEntry(props.concept));
const helpKey = computed(() => conceptKey(props.concept));
const contentId = useId();
</script>

<template>
  <section
    class="shrink-0 border-b border-gray-100"
    :class="{ 'pb-2': !compact }"
    :data-testid="`equations-${concept}`"
  >
    <h3
      class="workspace-section-header flex gap-2 font-medium text-gray-700"
      :class="
        compact
          ? 'sticky top-0 z-10 min-h-6 items-center border-b border-gray-100 bg-gray-50 px-2 text-xs'
          : 'sticky top-0 z-10 items-baseline bg-white px-4 pt-3 pb-1 text-sm'
      "
    >
      <button
        v-if="compact"
        type="button"
        class="flex min-h-6 min-w-0 items-center gap-1 rounded-sm text-left hover:text-link"
        :aria-expanded="!collapsed"
        :aria-controls="contentId"
        :title="entry?.summary"
        data-testid="equation-group-toggle"
        @click="emit('toggle')"
      >
        <ChevronRightIcon
          class="size-3.5 shrink-0 text-gray-500"
          :class="{ 'rotate-90': !collapsed }"
          aria-hidden="true"
        />
        <span class="first-letter:uppercase">{{ entry?.label ?? concept }}</span>
      </button>
      <span v-else class="first-letter:uppercase">{{ entry?.label ?? concept }}</span>
      <HelpButton
        v-if="helpKey"
        :help-key="helpKey"
        :label="entry?.label ?? concept"
        :size="compact ? 'sm' : 'md'"
      />
      <span
        class="font-mono text-xs font-normal text-gray-500"
        :aria-label="matched === undefined ? undefined : `${matched} of ${count} equations match`"
        data-testid="equations-count"
        >{{ matched === undefined ? count : `${matched} / ${count}` }}</span
      >
    </h3>
    <p
      v-if="!compact && entry?.summary"
      class="px-4 pb-1 text-xs text-gray-500 first-letter:uppercase"
    >
      {{ entry.summary }}
    </p>
    <div :id="compact ? contentId : undefined" :hidden="collapsed">
      <slot v-if="!collapsed" />
    </div>
  </section>
</template>
