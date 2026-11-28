<script setup lang="ts">
import { computed, ref, watch } from "vue";

import HelpLabel from "@/components/help/HelpLabel.vue";
import ShowAllButton from "@/components/misc/ShowAllButton.vue";
import { conceptEntry } from "@/report/glossary";

const props = defineProps<{ synonyms: string[]; compact?: boolean }>();
const LIMIT = 5;
const expanded = ref(false);
const shown = computed(() => (expanded.value ? props.synonyms : props.synonyms.slice(0, LIMIT)));
watch(
  () => props.synonyms,
  () => {
    expanded.value = false;
  },
);
</script>

<template>
  <div
    v-if="synonyms.length"
    :class="compact ? 'mt-0.5 text-xs text-gray-600' : 'mt-1'"
    data-testid="annotation-synonyms"
  >
    <HelpLabel
      help-key="concepts/annotationSynonyms"
      :tooltip="conceptEntry('annotationSynonyms')?.summary"
    >
      <span
        class="mr-1 text-xs text-gray-500"
        :class="compact ? 'font-medium' : 'font-semibold tracking-wide uppercase'"
        >{{ conceptEntry("annotationSynonyms")?.label ?? "Synonyms" }}</span
      >
    </HelpLabel>
    <template v-for="(synonym, i) in shown" :key="i">
      <span v-if="i > 0">; </span><span data-testid="annotation-synonym">{{ synonym }}</span>
    </template>
    <ShowAllButton
      v-if="!expanded && synonyms.length > LIMIT"
      :count="synonyms.length - LIMIT"
      class="ml-1"
      @click="expanded = true"
    />
  </div>
</template>
