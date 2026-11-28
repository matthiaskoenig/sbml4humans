<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";

import { annotationRevision, MAX_AUTO_RESOLVES, peekAnnotation } from "@/api/annotations";
import type { CVTerm } from "@/api/types";
import CvTermNestedList from "@/components/misc/CvTermNestedList.vue";
import CvTermResourceList from "@/components/misc/CvTermResourceList.vue";
import ShowAllButton from "@/components/misc/ShowAllButton.vue";
import { annotationDescription } from "@/report/annotations";
import { LIST_LIMIT, useLimitedList } from "@/report/limitedList";

const props = defineProps<{ cvterms: CVTerm[]; compact?: boolean }>();

const {
  shown: shownTerms,
  hiddenCount: hiddenTermsCount,
  showAll: showAllTerms,
} = useLimitedList(() => props.cvterms);

// Preserve qualifier groups and their nested provenance, prioritizing groups with descriptions.
// Original indexes keep resolution and expansion budgets independent of display order.
const orderedTerms = computed(() => {
  void annotationRevision.value;
  return shownTerms.value
    .map((term, index) => ({ term, index }))
    .sort(
      (a, b) =>
        Number(
          b.term.resources.some((uri) => Boolean(annotationDescription(peekAnnotation(uri)))),
        ) -
        Number(a.term.resources.some((uri) => Boolean(annotationDescription(peekAnnotation(uri))))),
    );
});

/** How many of the resources of each of the first LIST_LIMIT terms (the terms shown before any
 * "show all" click) resolve automatically, in term order, until MAX_AUTO_RESOLVES is spent. A
 * term revealed only by the terms "show all" is a user action and is not part of this budget,
 * so it always gets Infinity (every resource it shows by default resolves). */
const autoResolveLimits = computed<number[]>(() => {
  let budget = MAX_AUTO_RESOLVES;
  return props.cvterms.slice(0, LIST_LIMIT).map((term) => {
    const shownResourceCount = Math.min(LIST_LIMIT, term.resources.length);
    const granted = Math.max(0, Math.min(shownResourceCount, budget));
    budget -= granted;
    return granted;
  });
});

/** Set by a click on "resolve all": every shown resource resolves. */
const resolveAll = ref(false);
/** The indexes of the terms whose own "show all" was clicked: such a term resolves every
 * resource it shows. */
const expandedTerms = reactive(new Set<number>());
// both clicks are user actions for the terms of one element, so the budget applies again to the
// terms of another element
watch(
  () => props.cvterms,
  () => {
    resolveAll.value = false;
    expandedTerms.clear();
  },
);

function autoResolveLimit(index: number): number {
  if (resolveAll.value || expandedTerms.has(index)) return Infinity;
  return autoResolveLimits.value[index] ?? Infinity;
}

/** The resources of the terms below a term, however deep they nest. */
function nestedResourceCount(terms: CVTerm[]): number {
  return terms.reduce(
    (count, term) => count + term.resources.length + nestedResourceCount(term.nested ?? []),
    0,
  );
}

/** The automatic resolve budget is spent on the terms of the element itself, so the terms below
 * a term resolve once that term or the element is expanded by a click. */
function nestedAutoResolveLimit(index: number): number {
  return autoResolveLimit(index) === Infinity ? Infinity : 0;
}

/** The number of shown resources the budget leaves unresolved, the nested ones included. */
const unresolvedCount = computed(() =>
  shownTerms.value.reduce((count, term, index) => {
    const own = Math.max(0, Math.min(LIST_LIMIT, term.resources.length) - autoResolveLimit(index));
    const nested =
      nestedAutoResolveLimit(index) === Infinity ? 0 : nestedResourceCount(term.nested ?? []);
    return count + own + nested;
  }, 0),
);
</script>

<template>
  <p v-if="cvterms.length === 0" class="text-gray-400">-</p>
  <template v-else>
    <ul class="flex flex-col" :class="compact ? 'gap-1' : 'gap-2'">
      <li v-for="{ term, index: i } in orderedTerms" :key="i" data-testid="cvterm">
        <CvTermResourceList
          :resources="term.resources"
          :qualifier="term.qualifier"
          :auto-resolve-limit="autoResolveLimit(i)"
          :compact="compact"
          @show-all="expandedTerms.add(i)"
        />
        <CvTermNestedList
          v-if="term.nested?.length"
          :terms="term.nested"
          :auto-resolve-limit="nestedAutoResolveLimit(i)"
          :compact="compact"
        />
      </li>
    </ul>
    <div v-if="hiddenTermsCount > 0 || unresolvedCount > 0" class="mt-1 flex gap-3">
      <ShowAllButton v-if="hiddenTermsCount > 0" :count="hiddenTermsCount" @click="showAllTerms" />
      <ShowAllButton
        v-if="unresolvedCount > 0"
        label="resolve all"
        :count="unresolvedCount"
        @click="resolveAll = true"
      />
    </div>
  </template>
</template>
