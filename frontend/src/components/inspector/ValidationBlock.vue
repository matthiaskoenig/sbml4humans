<script setup lang="ts">
import type { ValidationIssue } from "@/api/types";
import HelpLabel from "@/components/help/HelpLabel.vue";
import ValidationActions from "@/components/inspector/ValidationActions.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import SeverityIcon from "@/components/misc/SeverityIcon.vue";
import { useReportIndex } from "@/report/context";
import { conceptEntry, ruleKey } from "@/report/glossary";
import { validationGuidance } from "@/report/validation-evidence";

/** The issues of one element, errors first: the short message, the rule, the category and the
 * severity, and the full message of libsbml behind "more". An issue of an element which the
 * element holds without a row of its own, its kinetic law or its trigger, names that element by
 * a link in front of its rule. */
defineProps<{ pk: string; issues: ValidationIssue[]; compact?: boolean }>();
const index = useReportIndex();
/** The entry which states the text of the rule of an issue, the one of its element first. */
function helpOf(issue: ValidationIssue): string | undefined {
  return ruleKey(issue.rule, index.value?.get(issue.pk)?.sbmlType);
}
const rule = conceptEntry("validationRule");
const BOX = {
  error: "border-red-200 bg-red-50",
  warning: "border-amber-200 bg-amber-50",
  info: "border-gray-200 bg-gray-50",
} as const;
</script>

<template>
  <section
    v-if="issues.length"
    :class="compact ? 'mb-2 last:mb-0' : 'mb-3'"
    data-testid="inspector-validation"
  >
    <ul :class="compact ? 'divide-y divide-gray-200' : 'space-y-1.5'">
      <li
        v-for="(issue, k) in issues"
        :key="k"
        class="px-2"
        :class="
          compact
            ? 'py-1 text-xs leading-4'
            : ['rounded border py-1.5 text-sm', BOX[issue.severity]]
        "
        data-testid="validation-issue"
      >
        <div class="flex items-start gap-2">
          <SeverityIcon :severity="issue.severity" :size="compact ? 'sm' : 'md'" class="mt-0.5" />
          <span class="min-w-0 flex-1">
            <span class="font-medium">{{ issue.shortMessage }}</span>
            <span class="flex flex-wrap items-baseline gap-x-1.5 text-xs text-gray-600">
              <template v-if="issue.pk !== pk"
                ><span data-testid="validation-issue-element"
                  ><ElementLink :pk="issue.pk" mark
                /></span>
              </template>
              <!-- the number opens the entry which states the text of the rule, where the
              glossary cites it, and is plain text else -->
              <span
                class="font-mono"
                :class="{ 'text-link': helpOf(issue) }"
                data-testid="validation-rule"
                ><HelpLabel :help-key="helpOf(issue)" :tooltip="rule?.summary">{{
                  issue.rule
                }}</HelpLabel></span
              >
              <span>{{ issue.category }}</span>
              <ValidationActions :index="index" :issue="issue" />
            </span>
          </span>
        </div>
        <details class="pl-6 text-xs text-gray-700" :class="{ 'mt-1': !compact }">
          <summary class="cursor-pointer text-gray-500">more</summary>
          <!-- the message of libsbml is plain text over several lines, interpolated, never
          rendered as markup -->
          <p class="mt-0.5 break-words whitespace-pre-line">{{ issue.message }}</p>
          <p v-if="validationGuidance(issue)" class="mt-1 text-gray-700">
            {{ validationGuidance(issue) }}
          </p>
          <p v-if="issue.line > 0" class="mt-1 text-gray-600">
            Reported at line {{ issue.line
            }}<template v-if="issue.column > 0">, column {{ issue.column }}</template
            >.
          </p>
        </details>
      </li>
    </ul>
  </section>
</template>
