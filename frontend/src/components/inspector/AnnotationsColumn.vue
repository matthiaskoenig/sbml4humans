<script setup lang="ts">
import { computed } from "vue";

import type { SBase } from "@/api/types";
import CvTermList from "@/components/misc/CvTermList.vue";
import HistoryView from "@/components/misc/HistoryView.vue";
import XhtmlView from "@/components/misc/XhtmlView.vue";
import { hasNotes } from "@/report/notes";

const props = defineProps<{ element: SBase; compact?: boolean }>();
const showsNotes = computed(() => hasNotes(props.element.notes));
</script>

<template>
  <div
    class="flex flex-col"
    :class="compact ? 'gap-1.5 text-[0.8125rem] leading-4' : 'gap-4 text-sm'"
    data-testid="annotations-column"
  >
    <CvTermList v-if="element.cvterms?.length" :cvterms="element.cvterms" :compact="compact" />
    <section v-if="showsNotes" data-testid="notes-section">
      <h3 class="mb-1 text-xs font-semibold tracking-wide text-gray-500 uppercase">Notes</h3>
      <XhtmlView :xhtml="element.notes" testid="notes" />
    </section>
    <section v-if="element.history">
      <h3 class="mb-1 text-xs font-semibold tracking-wide text-gray-500 uppercase">History</h3>
      <HistoryView :history="element.history" />
    </section>
  </div>
</template>
