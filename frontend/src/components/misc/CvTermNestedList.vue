<script setup lang="ts">
import type { CVTerm } from "@/api/types";
import CvTermResourceList from "@/components/misc/CvTermResourceList.vue";

/** The terms which qualify a CV term, indented under it and recursive: a nested term can carry
 * terms of its own (core §6). `autoResolveLimit` is 0 while the element's automatic resolve
 * budget is spent on the terms of the element itself, so a nested resource is shown as the link
 * it is until a "show all" or "resolve all" click resolves it. */
defineProps<{ terms: CVTerm[]; autoResolveLimit: number; compact?: boolean }>();
</script>

<template>
  <ul
    class="mt-1 ml-2 flex flex-col border-l border-gray-200 pl-2"
    :class="compact ? 'gap-px' : 'gap-1'"
  >
    <li v-for="(term, i) in terms" :key="i" data-testid="cvterm-nested">
      <CvTermResourceList
        :resources="term.resources"
        :qualifier="term.qualifier"
        :auto-resolve-limit="autoResolveLimit"
        :compact="compact"
      />
      <CvTermNestedList
        v-if="term.nested?.length"
        :terms="term.nested"
        :auto-resolve-limit="autoResolveLimit"
        :compact="compact"
      />
    </li>
  </ul>
</template>
