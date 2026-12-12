<script setup lang="ts">
import { computed } from "vue";

import type { Model, SBase } from "@/api/types";
import AnnotationsColumn from "@/components/inspector/AnnotationsColumn.vue";
import AttributeRow from "@/components/inspector/AttributeRow.vue";
import InspectorSection from "@/components/inspector/InspectorSection.vue";
import SBMLDocumentAttributes from "@/components/inspector/attributes/SBMLDocumentAttributes.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import { useValidationFailure, useValidationIndex } from "@/report/context";
import { typeEntry } from "@/report/glossary";
import type { ReportIndex } from "@/report/index";
import { modelOverview } from "@/report/model-overview";
import { hasNotes } from "@/report/notes";
import { useSimulation } from "@/report/simulation";
import { skipWords } from "@/report/validationWords";
import type { ValidationState } from "@/stores/report";

const props = defineProps<{
  index: ReportIndex;
  model: Model | null;
  location: string;
  validationState?: ValidationState | null;
}>();
const validation = useValidationIndex();
const failure = useValidationFailure();
const modelLabel = typeEntry("Model")?.label ?? "Model";
const documentLabel = typeEntry("SBMLDocument")?.label ?? "SBMLDocument";
const simulation = useSimulation();
const science = computed(() =>
  props.model ? modelOverview(props.index, props.model, simulation?.drawnPks.value) : null,
);
const quantityCounts = computed(() => {
  const value = science.value;
  if (!value) return [];
  return [
    { label: "ODE states", count: value.states ?? 0 },
    { label: "Rate-controlled", count: value.states === null ? value.rateControlled : 0 },
    { label: "Assignment-controlled", count: value.assigned },
    { label: "Event targets", count: value.eventTargets },
    { label: "Fixed", count: value.fixed },
  ].filter(({ count }) => count > 0);
});

const counts = computed(() => {
  const model = props.model;
  if (!model) return [];
  const byType = [
    ["Compartment", model.listOfCompartments?.length],
    ["Species", model.listOfSpecies?.length],
    ["Reaction", model.listOfReactions?.length],
    ["Submodel", model.listOfSubmodels?.length],
    ["QualitativeSpecies", model.listOfQualitativeSpecies?.length],
    ["Transition", model.listOfTransitions?.length],
  ] as const;
  return byType.flatMap(([type, count]) =>
    count ? [{ label: typeEntry(type)?.label ?? type, count }] : [],
  );
});

const summary = computed(() => {
  if (failure.value) return { text: "Validation failed", hint: failure.value.message };
  const result = validation.value;
  if (!result)
    return { text: props.validationState === "not-requested" ? "Not validated" : "Checking…" };
  const issues = Object.entries(result.issueCounts).flatMap(([severity, count]) => {
    if (!count) return [];
    const label = severity === "info" ? "info" : count === 1 ? severity : `${severity}s`;
    return [`${count} ${label}`];
  });
  if (result.skipped) {
    return {
      text: ["Not validated", ...issues].join(" · "),
      hint: skipWords(result.skipped).short,
    };
  }
  return { text: issues.join(" · ") || "No validation issues" };
});

const NOTE_PREVIEW_LIMIT = 16_384;

function hasMetadata(element: SBase): boolean {
  return !!(
    element.cvterms?.length ||
    element.history ||
    (element.notes && (element.notes.length > NOTE_PREVIEW_LIMIT || hasNotes(element.notes)))
  );
}
</script>

<template>
  <div class="min-h-0 flex-1 divide-y divide-gray-200 overflow-auto" data-testid="report-overview">
    <InspectorSection section="overview-document" :label="documentLabel" initially-open>
      <template #tools>
        <ElementLink
          :pk="index.document.pk"
          label="Inspect document"
          class="mr-2.5 shrink-0 font-sans text-xs"
          data-testid="overview-document-link"
        />
      </template>
      <dl
        class="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-2 [&>[data-testid=attribute-row]]:gap-x-2 [&>[data-testid=attribute-row]]:py-0.5 [&>[data-testid=attribute-row]]:text-xs"
        data-testid="overview-document"
      >
        <SBMLDocumentAttributes :element="index.document" />
        <AttributeRow label="Entry">
          <span class="font-mono wrap-anywhere" data-testid="overview-entry">{{ location }}</span>
        </AttributeRow>
        <AttributeRow label="Validation">
          <span :title="summary.hint" data-testid="overview-validation">{{ summary.text }}</span>
        </AttributeRow>
      </dl>
      <AnnotationsColumn
        v-if="hasMetadata(index.document)"
        :element="index.document"
        class="pt-1"
        compact
      />
    </InspectorSection>

    <InspectorSection v-if="model" section="overview-model" :label="modelLabel" initially-open>
      <div class="space-y-1" data-testid="overview-model">
        <ElementLink
          :pk="model.pk"
          mark
          class="max-w-full text-sm break-all"
          data-testid="overview-model-link"
        />
        <p
          v-if="model.name && model.name !== model.id"
          class="text-xs leading-4 break-words text-gray-600"
        >
          {{ model.name }}
        </p>
        <p
          v-if="science"
          class="text-xs font-medium text-gray-700"
          data-testid="overview-model-kind"
        >
          {{ science.kind }}
        </p>
        <ul
          v-if="counts.length"
          class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600"
          aria-label="Model element counts"
        >
          <li v-for="{ label, count } in counts" :key="label">
            {{ label }} <span class="tabular-nums text-gray-900">{{ count }}</span>
          </li>
        </ul>
        <dl
          v-if="science"
          class="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-2 [&>[data-testid=attribute-row]]:gap-x-2 [&>[data-testid=attribute-row]]:py-0.5 [&>[data-testid=attribute-row]]:text-xs"
        >
          <AttributeRow
            v-if="quantityCounts.length || science.statesUnavailable"
            label="Quantities"
          >
            <ul
              class="flex flex-wrap gap-x-2"
              data-testid="overview-quantities"
              aria-label="Declared quantities"
            >
              <li v-for="{ label, count } in quantityCounts" :key="label">
                {{ label }} {{ count }}
              </li>
              <li v-if="science.statesUnavailable" class="text-gray-500">
                ODE state count unavailable
              </li>
            </ul>
          </AttributeRow>
          <AttributeRow v-if="science.rules || science.events" label="Rules and events">
            <span data-testid="overview-controls"
              >{{ science.rules }} {{ science.rules === 1 ? "rule" : "rules" }} ·
              {{ science.events }} {{ science.events === 1 ? "event" : "events" }}</span
            >
          </AttributeRow>
          <AttributeRow v-if="science.missingKineticLaws" label="Kinetics">
            <span data-testid="overview-missing-kinetics"
              >{{ science.missingKineticLaws }}
              {{ science.missingKineticLaws === 1 ? "reaction" : "reactions" }} without a kinetic
              law</span
            >
          </AttributeRow>
          <AttributeRow v-if="science.unsupported.length" label="Unsupported">
            <span data-testid="overview-unsupported">{{ science.unsupported.join(", ") }}</span>
          </AttributeRow>
          <AttributeRow v-if="science.equationError" label="Equations">
            <span
              :title="science.equationError"
              class="line-clamp-2"
              data-testid="overview-equation-error"
              >{{ science.equationError }}</span
            >
          </AttributeRow>
        </dl>
        <AnnotationsColumn v-if="hasMetadata(model)" :element="model" class="pt-1" compact />
      </div>
    </InspectorSection>
  </div>
</template>
