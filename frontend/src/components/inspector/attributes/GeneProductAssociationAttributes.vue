<script setup lang="ts">
import type { GeneProductAssociation } from "@/api/types";
import AttributeRow from "@/components/inspector/AttributeRow.vue";
import GeneAssociationView from "@/components/misc/GeneAssociationView.vue";
import MissingValue from "@/components/misc/MissingValue.vue";

defineProps<{ element: GeneProductAssociation }>();
</script>

<template>
  <AttributeRow :type="element.sbmlType" field="association">
    <GeneAssociationView v-if="element.association" :node="element.association" />
    <MissingValue v-else />
  </AttributeRow>
</template>
