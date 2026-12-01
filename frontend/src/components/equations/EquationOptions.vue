<script setup lang="ts">
import { Settings2Icon } from "@lucide/vue";
import { computed, useId, useTemplateRef } from "vue";

import {
  type ExpandableSection,
  type ExpansionPosition,
  useEquationExpansion,
} from "@/report/equation-expansion";
import type { OdeSection, ReportIndex } from "@/report/index";

const props = withDefaults(
  defineProps<{
    index: ReportIndex | null;
    sections: readonly OdeSection[];
    iconOnly?: boolean;
    row?: ExpansionPosition;
    showValues?: boolean;
  }>(),
  { showValues: undefined, row: undefined },
);
const emit = defineEmits<{ "update:showValues": [value: boolean] }>();
const id = `equation-options-${useId()}`;
const menu = useTemplateRef<HTMLElement>("menu");
const { choices, plan, available, set, override, reset } = useEquationExpansion(() => props.index);
const rowOverride = computed(() => override(props.row));
const effective = computed(() => ({ ...choices.value, ...rowOverride.value }));
const testId = computed(() => (props.row ? "equation-row" : "equation"));
const label = computed(() => (props.row ? "Equation row options" : "Equation options"));
const labels = {
  odes: "Expand reaction rates",
  reactions: "Expand assignment rules",
} satisfies Record<ExpandableSection, string>;
const fields = computed<ExpandableSection[]>(() => {
  const odes = props.sections.includes("odes");
  const reactions = props.sections.includes("reactions");
  return [
    ...(odes && available.value.odes ? (["odes"] as const) : []),
    ...((odes || reactions) && available.value.reactions ? (["reactions"] as const) : []),
  ];
});

function change(section: ExpandableSection, event: Event): void {
  set(section, (event.currentTarget as HTMLInputElement).checked, props.row);
}

function dismiss(event: KeyboardEvent): void {
  // Native Escape closes the popover before Escape affects the workspace layout.
  if (menu.value?.matches(":popover-open")) event.stopPropagation();
}
</script>

<template>
  <div
    v-if="(plan !== undefined && fields.length) || showValues !== undefined"
    class="inline-flex shrink-0 items-center"
    :style="{ '--equation-options-anchor': `--${id}` }"
    @keydown.esc="dismiss"
  >
    <button
      type="button"
      :popovertarget="id"
      :aria-controls="id"
      :aria-label="label"
      :title="label"
      class="equation-options-trigger inline-flex items-center gap-1 rounded text-xs hover:bg-gray-100"
      :class="
        row
          ? 'min-h-6 min-w-6 justify-center text-gray-500'
          : 'min-h-5 border border-gray-300 bg-white px-1.5'
      "
      :data-testid="`${testId}-options`"
    >
      <Settings2Icon class="size-3.5" aria-hidden="true" />
      <span v-if="!iconOnly">Options</span>
    </button>
    <div
      :id="id"
      ref="menu"
      popover="auto"
      role="group"
      :aria-label="label"
      class="equation-options-menu max-w-[calc(100vw-1rem)] rounded border border-gray-300 p-2 text-xs text-gray-900 shadow-lg"
      :data-testid="`${testId}-options-popover`"
    >
      <label
        v-if="showValues !== undefined"
        class="flex min-h-6 items-center gap-2 px-1 whitespace-nowrap"
      >
        <input
          type="checkbox"
          :checked="showValues"
          aria-label="Show values"
          data-testid="equation-show-values"
          @change="emit('update:showValues', ($event.currentTarget as HTMLInputElement).checked)"
        />
        Show values
      </label>
      <p v-if="plan === null && fields.length" class="px-1 py-0.5">
        This model exceeds the expansion limit.
      </p>
      <label
        v-for="field in plan === null ? [] : fields"
        :key="field"
        class="flex min-h-6 items-center gap-2 px-1 whitespace-nowrap"
      >
        <input
          type="checkbox"
          :checked="effective[field]"
          :aria-label="labels[field]"
          :disabled="row?.section === 'odes' && field === 'reactions' && !effective.odes"
          :data-testid="`${testId}-expand-${field}`"
          @change="change(field, $event)"
        />
        {{ labels[field] }}
      </label>
      <button
        v-if="row && rowOverride"
        type="button"
        class="mt-1 min-h-6 px-1 text-link hover:underline"
        data-testid="equation-row-expansion-reset"
        @click="reset(row)"
      >
        Use global options
      </button>
    </div>
  </div>
</template>

<style scoped>
.equation-options-trigger {
  anchor-name: var(--equation-options-anchor);
}

.equation-options-menu {
  inset: 0.75rem 0.75rem auto auto;
  margin: 0;
  background: var(--workspace-panel, var(--color-white));
}

@supports (position-anchor: --equation-options) {
  .equation-options-menu {
    position-anchor: var(--equation-options-anchor);
    inset: anchor(bottom) anchor(right) auto auto;
    margin-top: 0.25rem;
    position-try-fallbacks: flip-inline, flip-block;
  }
}
</style>
