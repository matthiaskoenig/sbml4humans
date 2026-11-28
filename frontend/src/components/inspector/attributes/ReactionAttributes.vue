<script setup lang="ts">
import type { Reaction } from "@/api/types";
import AttributeRow from "@/components/inspector/AttributeRow.vue";
import BooleanMark from "@/components/misc/BooleanMark.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import GeneAssociationView from "@/components/misc/GeneAssociationView.vue";
import MissingValue from "@/components/misc/MissingValue.vue";
import { useReportIndex } from "@/report/context";

defineProps<{ element: Reaction }>();
const index = useReportIndex();
</script>

<template>
  <AttributeRow :type="element.sbmlType" field="equation"
    ><span class="font-mono">{{ element.equation }}</span></AttributeRow
  >
  <AttributeRow :type="element.sbmlType" field="reversible"
    ><BooleanMark :value="element.reversible"
  /></AttributeRow>
  <AttributeRow :type="element.sbmlType" field="fast"
    ><BooleanMark :value="element.fast"
  /></AttributeRow>
  <AttributeRow :type="element.sbmlType" field="compartment">
    <ElementLink
      :pk="index?.resolve(element.pk, 'compartment', element.compartment)"
      :label="element.compartment"
    />
  </AttributeRow>
  <template v-if="element.fbc">
    <AttributeRow :type="element.sbmlType" field="fbc.lowerFluxBound">
      <ElementLink
        :pk="index?.resolve(element.pk, 'lowerFluxBound', element.fbc.lowerFluxBound)"
        :label="element.fbc.lowerFluxBound"
      />
    </AttributeRow>
    <AttributeRow :type="element.sbmlType" field="fbc.upperFluxBound">
      <ElementLink
        :pk="index?.resolve(element.pk, 'upperFluxBound', element.fbc.upperFluxBound)"
        :label="element.fbc.upperFluxBound"
      />
    </AttributeRow>
    <AttributeRow :type="element.sbmlType" field="fbc.geneProductAssociation">
      <template v-if="element.fbc.geneProductAssociation">
        <!-- The association is named on a line of its own above its expression. -->
        <p><ElementLink :pk="element.fbc.geneProductAssociation.pk" /></p>
        <p v-if="element.fbc.geneProductAssociation.association" data-testid="gene-association">
          <GeneAssociationView :node="element.fbc.geneProductAssociation.association" />
        </p>
      </template>
      <MissingValue v-else />
    </AttributeRow>
  </template>
</template>
