<script setup lang="ts">
import { computed } from "vue";

import MissingValue from "@/components/misc/MissingValue.vue";
import { renderLatex } from "@/report/latex";
import { hasUnitsLatex } from "@/report/units";

const props = defineProps<{ latex: string | null | undefined; units?: string | null }>();

/** Null for a missing unit and a units attribute `dimensionless` (the report's "-" placeholder),
 * and for a unit whose latex is too long to render or that KaTeX throws on: the placeholder of
 * an empty cell shows in every one of these cases, never a KaTeX minus or a blank cell. */
const html = computed(() => (hasUnitsLatex(props.latex) ? renderLatex(props.latex!) : null));
</script>

<template>
  <!-- Only KaTeX output with trust disabled reaches this span. -->
  <!-- eslint-disable vue/no-v-html -->
  <span
    v-if="html !== null"
    v-tooltip.bottom.mono="units ?? undefined"
    data-testid="units"
    v-html="html"
  />
  <!-- eslint-enable vue/no-v-html -->
  <span v-else-if="units" class="text-gray-400">{{ units }}</span>
  <MissingValue v-else />
</template>
