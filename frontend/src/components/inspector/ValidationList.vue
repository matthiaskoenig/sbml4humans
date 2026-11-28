<script setup lang="ts">
import { computed, ref } from "vue";

import HelpLabel from "@/components/help/HelpLabel.vue";
import SelectInput from "@/components/input/SelectInput.vue";
import ValidationActions from "@/components/inspector/ValidationActions.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import SeverityIcon from "@/components/misc/SeverityIcon.vue";
import { conceptEntry, ruleKey } from "@/report/glossary";
import { validationGuidance } from "@/report/validation-evidence";
import ShowAllButton from "@/components/misc/ShowAllButton.vue";
import {
  groupByRule,
  SEVERITY_ORDER,
  VALIDATION_LINK_LIMIT,
  type Severity,
} from "@/report/validation";
import type { ValidationIndex } from "@/report/validationIndex";
import { skipWords } from "@/report/validationWords";

/** Every issue of the document in the inspector of the document, a rule once with the elements it
 * concerns, filtered by severity and by category. A link selects the element, and the back button
 * returns here, as the selection is part of the route. A group renders its links only while it is
 * open, the first `VALIDATION_LINK_LIMIT` of them before a "show all": the issues of a genome scale
 * model concern tens of thousands of elements. An issue of an element the report does not hold
 * (the local server reads the file again for the validation) names its pk without a link. */
const props = defineProps<{ validation: ValidationIndex; compact?: boolean }>();
const rule = conceptEntry("validationRule");
const category = conceptEntry("validationCategory");

const shown = ref<Set<Severity>>(new Set(SEVERITY_ORDER));
const chosenCategory = ref<string>("");
/** The severities the document has, the only ones worth a filter. */
const present = computed(() => SEVERITY_ORDER.filter((s) => props.validation.issueCounts[s] > 0));
const categoryOptions = computed(() => [
  { label: "all categories", value: "" },
  ...[...new Set(props.validation.issues.map((i) => i.category))]
    .sort()
    .map((c) => ({ label: c, value: c })),
]);
const groups = computed(() =>
  groupByRule(
    props.validation.issues.filter(
      (i) =>
        shown.value.has(i.severity) &&
        (chosenCategory.value === "" || i.category === chosenCategory.value),
    ),
  ).map((group) => {
    const byObject = new Map<string, (typeof group.issues)[number]>();
    for (const issue of group.issues) {
      if (!byObject.has(issue.pk)) byObject.set(issue.pk, issue);
    }
    const first = group.issues[0]!;
    return {
      ...group,
      objects: [...byObject.values()],
      help: ruleKey(group.rule, props.validation.report.get(first.pk)?.sbmlType),
      guidance: validationGuidance(first),
    };
  }),
);

/** The rules whose group is open, and those whose group shows all of its links. */
const open = ref<Set<number>>(new Set());
const expanded = ref<Set<number>>(new Set());

function withRule(set: Set<number>, rule: number, present: boolean): Set<number> {
  const next = new Set(set);
  if (present) next.add(rule);
  else next.delete(rule);
  return next;
}

function onToggle(rule: number, event: Event): void {
  const isOpen = (event.target as HTMLDetailsElement).open;
  open.value = withRule(open.value, rule, isOpen);
  if (!isOpen) expanded.value = withRule(expanded.value, rule, false);
}

function linksOf<T>(rule: number, objects: T[]): T[] {
  return expanded.value.has(rule) ? objects : objects.slice(0, VALIDATION_LINK_LIMIT);
}

/** Why libsbml did not check the document, at length: the chip of the app bar says it briefly. */
const skippedText = computed(() => {
  const reason = props.validation.skipped;
  return reason === null ? null : skipWords(reason, props.validation.reloadable).long;
});

function toggle(severity: Severity): void {
  const next = new Set(shown.value);
  if (next.has(severity)) next.delete(severity);
  else next.add(severity);
  shown.value = next;
}
</script>

<template>
  <section :class="{ 'mb-3': !compact }" data-testid="validation-list">
    <p
      v-if="validation.skipped"
      class="mb-2 text-sm text-gray-600"
      :data-reason="validation.skipped"
      data-testid="validation-skipped"
    >
      {{ skippedText }}
    </p>
    <p
      v-if="validation.issues.length === 0 && validation.skipped === null"
      class="text-sm text-gray-600"
      data-testid="no-validation-issues"
    >
      libsbml found no errors or warnings.
    </p>
    <template v-if="validation.issues.length > 0">
      <div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <label
          v-for="severity in present"
          :key="severity"
          class="flex cursor-pointer items-center gap-1"
        >
          <input
            type="checkbox"
            class="size-3.5 accent-gray-700 max-md:size-5"
            :checked="shown.has(severity)"
            :data-testid="`validation-filter-${severity}`"
            @change="toggle(severity)"
          />
          <SeverityIcon :severity="severity" />{{ severity }}
          <span class="text-gray-500 tabular-nums">{{ validation.issueCounts[severity] }}</span>
        </label>
        <SelectInput
          v-if="categoryOptions.length > 2"
          v-model="chosenCategory"
          v-tooltip.bottom="category?.summary"
          :options="categoryOptions"
          size="xs"
          :aria-label="category?.label"
          data-testid="validation-filter-category"
        />
      </div>
      <p v-if="groups.length === 0" class="text-sm text-gray-600" data-testid="validation-no-match">
        No issues match the filters.
      </p>
      <ul
        v-else
        class="divide-y divide-gray-100"
        :class="compact ? 'text-xs leading-4' : 'text-sm'"
      >
        <li
          v-for="group in groups"
          :key="group.rule"
          :class="compact ? 'py-1' : 'py-1.5'"
          data-testid="validation-group"
        >
          <details @toggle="onToggle(group.rule, $event)">
            <summary class="flex cursor-pointer items-start gap-2">
              <SeverityIcon
                :severity="group.severity"
                :size="compact ? 'sm' : 'md'"
                class="mt-0.5"
              />
              <span
                class="font-mono text-xs leading-5"
                :class="group.help ? 'text-link' : 'text-gray-600'"
                data-testid="validation-rule"
                ><HelpLabel :help-key="group.help" :tooltip="rule?.summary">{{
                  group.rule
                }}</HelpLabel></span
              >
              <span class="min-w-0 flex-1">{{ group.shortMessage }}</span>
              <span
                class="text-xs leading-5 text-gray-500 tabular-nums"
                data-testid="validation-group-count"
                >{{ group.issues.length }}</span
              >
            </summary>
            <div v-if="open.has(group.rule)" class="mt-1 pl-6 text-xs">
              <p v-if="group.guidance" class="mb-1 text-gray-700">{{ group.guidance }}</p>
              <div class="flex flex-wrap gap-1">
                <span
                  v-for="issue in linksOf(group.rule, group.objects)"
                  :key="issue.pk"
                  class="inline-flex flex-wrap items-center gap-x-2 rounded border border-gray-200 px-1.5 py-0.5"
                >
                  <ElementLink :pk="issue.pk" mark />
                  <ValidationActions :index="validation.report" :issue="issue" />
                  <span v-if="issue.line > 0" class="text-gray-500">
                    Line {{ issue.line
                    }}<template v-if="issue.column > 0">, column {{ issue.column }}</template>
                  </span>
                </span>
              </div>
              <ShowAllButton
                v-if="!expanded.has(group.rule) && group.objects.length > VALIDATION_LINK_LIMIT"
                :count="group.objects.length - VALIDATION_LINK_LIMIT"
                class="px-1.5 py-0.5"
                @click="expanded = withRule(expanded, group.rule, true)"
              />
            </div>
          </details>
        </li>
      </ul>
    </template>
  </section>
</template>
