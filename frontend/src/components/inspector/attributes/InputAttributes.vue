<script setup lang="ts">
import type { Input } from "@/api/types";
import AttributeRow from "@/components/inspector/AttributeRow.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import MissingValue from "@/components/misc/MissingValue.vue";
import QualSignMark from "@/components/misc/QualSignMark.vue";
import ValueText from "@/components/misc/ValueText.vue";
import { useReportIndex } from "@/report/context";

defineProps<{ element: Input }>();
const index = useReportIndex();
</script>

<template>
  <AttributeRow :type="element.sbmlType" field="qualitativeSpecies">
    <ElementLink
      :pk="index?.resolve(element.pk, 'input', element.qualitativeSpecies)"
      :label="element.qualitativeSpecies"
    />
  </AttributeRow>
  <AttributeRow :type="element.sbmlType" field="sign">
    <template v-if="element.sign"
      ><QualSignMark :sign="element.sign" /><span class="ml-1.5">{{ element.sign }}</span></template
    >
    <MissingValue v-else />
  </AttributeRow>
  <AttributeRow :type="element.sbmlType" field="thresholdLevel"
    ><ValueText :value="element.thresholdLevel"
  /></AttributeRow>
  <AttributeRow :type="element.sbmlType" field="transitionEffect"
    ><ValueText :value="element.transitionEffect"
  /></AttributeRow>
</template>
