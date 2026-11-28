<script setup lang="ts">
import { ChevronRightIcon } from "@lucide/vue";
import { nextTick, ref, useId, useTemplateRef } from "vue";

import HelpButton from "@/components/help/HelpButton.vue";

const props = defineProps<{
  section: string;
  label: string;
  initiallyOpen?: boolean;
  helpKey?: string;
  count?: number;
}>();
const id = useId();
const container = useTemplateRef("container");
const open = ref(props.initiallyOpen);
// Opening a section can resolve annotations or render math. Keep that content and its state
// once the reader has chosen to see it.
const visited = ref(open.value);

function toggle(): void {
  open.value = !open.value;
  if (open.value) visited.value = true;
}

async function reveal(): Promise<void> {
  open.value = true;
  visited.value = true;
  await nextTick();
  container.value?.scrollIntoView?.({ block: "start", inline: "nearest" });
}

defineExpose({ reveal });
</script>

<template>
  <section ref="container" :data-testid="`inspector-section-${section}`">
    <div class="workspace-section-header flex min-h-7 items-center gap-1">
      <h3 class="min-w-0 flex-1">
        <button
          type="button"
          class="flex min-h-7 w-full items-center gap-1.5 px-2.5 text-left text-xs font-semibold text-gray-800 hover:bg-gray-50 focus-visible:-outline-offset-2"
          :aria-expanded="open"
          :aria-controls="id"
          :data-testid="`inspector-toggle-${section}`"
          @click="toggle"
        >
          <ChevronRightIcon
            class="size-3.5 shrink-0 text-gray-500"
            :class="{ 'rotate-90': open }"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate first-letter:uppercase">{{ label }}</span>
          <span
            v-if="count !== undefined"
            class="font-mono font-normal text-gray-500 tabular-nums"
            >{{ count }}</span
          >
        </button>
      </h3>
      <slot name="tools" :open="!!open" />
      <HelpButton v-if="helpKey" :help-key="helpKey" :label="label" size="sm" class="mr-2.5" />
    </div>
    <div :id="id" :hidden="!open" class="px-2.5 pt-0.5 pb-2">
      <slot v-if="visited" :open="!!open" />
    </div>
  </section>
</template>
