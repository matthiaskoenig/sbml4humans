<script setup lang="ts">
import { CodeXmlIcon, SigmaIcon } from "@lucide/vue";
import { computed } from "vue";

import type { ValidationIssue } from "@/api/types";
import type { ReportIndex } from "@/report/index";
import { useInspectionNavigation } from "@/report/inspection-navigation";
import { validationFormula } from "@/report/validation-evidence";

const props = defineProps<{ index: ReportIndex | null; issue: ValidationIssue }>();
const navigate = useInspectionNavigation();
const formula = computed(() =>
  navigate && props.index ? validationFormula(props.index, props.issue.pk) : null,
);
const source = computed(() => {
  const element = navigate ? props.index?.get(props.issue.pk) : null;
  return element &&
    element.sbmlType !== "Model" &&
    element.sbmlType !== "SBMLDocument" &&
    element.xml
    ? { kind: "source" as const, pk: element.pk, entry: props.index?.location }
    : null;
});
</script>

<template>
  <span v-if="formula || source" class="inline-flex shrink-0 items-center gap-1.5">
    <button
      v-if="formula"
      type="button"
      class="inline-flex min-h-6 items-center gap-1 rounded text-link hover:underline"
      data-testid="validation-view-equation"
      @click.stop="void navigate?.(formula)"
    >
      <SigmaIcon class="size-3" aria-hidden="true" /> Equation
    </button>
    <button
      v-if="source"
      type="button"
      class="inline-flex min-h-6 items-center gap-1 rounded text-link hover:underline"
      title="Open the XML of the object associated with this finding"
      data-testid="validation-view-source"
      @click.stop="void navigate?.(source)"
    >
      <CodeXmlIcon class="size-3" aria-hidden="true" /> XML
    </button>
  </span>
</template>
