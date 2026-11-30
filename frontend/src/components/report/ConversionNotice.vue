<script setup lang="ts">
import { computed } from "vue";
import type { ModelConversion } from "@/api/types";
import HelpButton from "@/components/help/HelpButton.vue";
import { conceptEntry, conceptKey } from "@/report/glossary";

const props = defineProps<{ conversion: ModelConversion }>();
const warnings = computed(() => props.conversion.warnings ?? []);
const concept = conceptEntry("cellmlImport");
const help = conceptKey("cellmlImport");
</script>

<template>
  <div
    class="shrink-0 border-b border-gray-200 bg-gray-50 px-3 py-1 text-xs text-gray-600"
    data-testid="conversion-notice"
  >
    <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span class="rounded bg-gray-200 px-1.5 py-0.5 font-medium text-gray-800"
        >{{ conversion.sourceFormat }} {{ conversion.sourceVersion }}</span
      >
      <span
        >Converted with {{ conversion.converter }}. Report, validation and exports use generated
        SBML.</span
      >
      <HelpButton v-if="help" :help-key="help" :label="concept?.label ?? ''" size="sm" />
    </div>
    <details v-if="warnings.length" open class="mt-1" data-testid="conversion-warnings">
      <summary class="cursor-pointer text-amber-700">
        {{ warnings.length }} conversion
        {{ warnings.length === 1 ? "warning" : "warnings" }}
      </summary>
      <ul class="max-h-28 list-disc overflow-y-auto pl-5 text-amber-800">
        <li v-for="(warning, i) in warnings" :key="i">{{ warning }}</li>
      </ul>
    </details>
  </div>
</template>
