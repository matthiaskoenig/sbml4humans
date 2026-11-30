<script setup lang="ts">
import { computed } from "vue";

import type {
  EventAssignment,
  FluxObjective,
  GeneProductAssociation,
  Input,
  Output,
  SBase,
  SbmlElement,
  Math,
  Transition,
  UserDefinedConstraintComponent,
} from "@/api/types";
import BooleanMark from "@/components/misc/BooleanMark.vue";
import ElementEquations from "@/components/equations/ElementEquations.vue";
import ElementLink from "@/components/misc/ElementLink.vue";
import MathView from "@/components/misc/MathView.vue";
import MissingValue from "@/components/misc/MissingValue.vue";
import QualSignMark from "@/components/misc/QualSignMark.vue";
import SeverityIcon from "@/components/misc/SeverityIcon.vue";
import TermsView from "@/components/misc/TermsView.vue";
import TransitionTermsView from "@/components/misc/TransitionTermsView.vue";
import TypeMark from "@/components/misc/TypeMark.vue";
import UnitsView from "@/components/misc/UnitsView.vue";
import ValueText from "@/components/misc/ValueText.vue";
import XhtmlView from "@/components/misc/XhtmlView.vue";
import { fieldValue, type ColumnDef } from "@/report/columns";
import { useReportIndex, useValidationIndex } from "@/report/context";
import { toNumber } from "@/report/number";
import { geneAssociationText } from "@/report/geneAssociation";
import { elementLabel, REPORT_NAME_HINT } from "@/report/label";
import { transitionTerms } from "@/report/transitionTerms";
import { ROW_ISSUE_NAME_LIMIT } from "@/report/validation";

const props = defineProps<{
  row: SbmlElement;
  column: ColumnDef;
  /** The table marks the issues of some of its rows: a row without one keeps the place of the
   * mark in its id, so that the ids line up. */
  issueSlot?: boolean;
}>();
const index = useReportIndex();
const validation = useValidationIndex();

const value = computed(() => fieldValue(props.row, props.column.field));
const text = computed(() => (typeof value.value === "string" ? value.value : null));
// the casts live here: a union type in a template expression is read as a deprecated filter
const booleanValue = computed(() => (typeof value.value === "boolean" ? value.value : null));
// an infinite value and a NaN reach the frontend as the strings JSON has a no literal for,
// and `ValueText` renders them as the signs they stand for
const numberValue = computed(() =>
  toNumber(value.value) === null ? null : (value.value as string | number),
);
const mathValue = computed(() => (value.value as Math | null | undefined) ?? null);

/** Kind "id": the name the report gives a row the file gives no id, which is what the inspector
 * and every link call the element: the variable of a rule, the meta id of a constraint, the
 * place of an algebraic rule. */
const reportName = computed(() =>
  props.column.kind === "id" && !text.value ? elementLabel(index.value, props.row.pk) : null,
);

/** Kind "id": the worst severity of the issues of the row, which its id marks, those of the
 * elements it holds without a row of their own (its kinetic law, its trigger) among them; a note
 * alone is no mark. The tooltip lists the issues of the row, errors first, by rule and short
 * message, an issue of an element it holds named by its element. A reader on the keyboard focuses
 * the row and not its mark, which is no tab stop: the name of the mark, which the row is read
 * with, is the severity and the issues, and the inspector of the row lists them. */
const severity = computed(() => {
  if (props.column.kind !== "id") return null;
  const worst = validation.value?.worstSeverity(props.row.pk) ?? null;
  return worst === "info" ? null : worst;
});
/** The issues of the row as the tooltip and the name of the mark state them. */
const issueTexts = computed(() =>
  severity.value
    ? (validation.value?.rowIssuesOf(props.row.pk) ?? []).map((issue) =>
        issue.pk === props.row.pk
          ? `${issue.rule} ${issue.shortMessage}`
          : `${elementLabel(index.value, issue.pk) ?? issue.pk}: ${issue.rule} ${issue.shortMessage}`,
      )
    : [],
);
const issueTip = computed(() =>
  issueTexts.value.length ? issueTexts.value.join(" · ") : undefined,
);
/** The name of the mark, read with the focused row: the severity, the number of the issues and
 * the first `ROW_ISSUE_NAME_LIMIT` of them, so that a row with many issues stays short to hear. */
const issueLabel = computed(() => {
  const texts = issueTexts.value;
  if (!severity.value || texts.length === 0) return undefined;
  const count = `${texts.length} ${texts.length === 1 ? "issue" : "issues"}`;
  const named = texts.slice(0, ROW_ISSUE_NAME_LIMIT).join(" · ");
  const rest = texts.length - ROW_ISSUE_NAME_LIMIT;
  return `${severity.value}: ${count}: ${named}${rest > 0 ? `, and ${rest} more` : ""}`;
});

/** Kind "link": the pk of the referenced element, resolved through the edges of the row. */
const targetPk = computed(() =>
  props.column.link
    ? (index.value?.resolve(props.row.pk, props.column.link, text.value) ?? null)
    : null,
);

/** Kind "geneAssociation": the tree of the reaction as the expression it stands for, capped at
 * the first genes so that one huge association does not fill the row. The genes are links in
 * the inspector; the cell is one line of text. */
const geneAssociation = computed(() =>
  geneAssociationText((value.value as GeneProductAssociation | null | undefined)?.association),
);

/** Kind "assignments": the event assignments of the event, an empty list when the event has
 * none, which the cell shows as the placeholder. */
const assignments = computed<EventAssignment[]>(() =>
  Array.isArray(value.value) ? (value.value as EventAssignment[]) : [],
);

/** The element an event assignment sets, resolved through the "variable" edge of the
 * assignment itself, the way the inspector of the event resolves it. */
function variablePk(assignment: EventAssignment): string | null {
  return index.value?.resolve(assignment.pk, "variable", assignment.variable) ?? null;
}

/** Kind "terms": the flux objectives of an objective or the components of a user defined
 * constraint. Kind "elements": the elements a list of the row holds, the deletions of a
 * submodel. Both are an empty list where the row has none, which the cell shows as the
 * placeholder. */
const terms = computed<(FluxObjective | UserDefinedConstraintComponent)[]>(() =>
  Array.isArray(value.value)
    ? (value.value as (FluxObjective | UserDefinedConstraintComponent)[])
    : [],
);
const elements = computed<SBase[]>(() =>
  Array.isArray(value.value) ? (value.value as SBase[]) : [],
);

/** Kind "influence": the inputs or the outputs of a transition, an empty list where the
 * transition has none, which the cell shows as the placeholder. */
const influences = computed<(Input | Output)[]>(() =>
  Array.isArray(value.value) ? (value.value as (Input | Output)[]) : [],
);

/** The qualitative species an input or an output names, resolved through the edge of that
 * input or output, which is where the file writes the reference. */
function speciesPk(influence: Input | Output): string | null {
  if (!props.column.link) return null;
  return (
    index.value?.resolve(influence.pk, props.column.link, influence.qualitativeSpecies) ?? null
  );
}

/** Kind "functionTerms": the transition table of the row, its function terms and the default
 * term behind them, which is a field of its own of the transition. */
const functionTerms = computed(() =>
  props.column.kind === "functionTerms" ? transitionTerms(props.row as Transition) : [],
);

/** The sign of an input, which an output does not carry. */
function signOf(influence: Input | Output): string | null | undefined {
  return "sign" in influence ? influence.sign : null;
}
</script>

<template>
  <!-- the identifier of a row carries the mark of its type, so that the tables of the rules,
  which look alike, are told apart by the mark; a row the file gives no id is named as the
  inspector names it, with a hint explaining that it is a generated name. The column of the
  id is pinned while its table scrolls sideways, so on a narrow window a long id is cut off
  before it takes the width the other columns are read in; the inspector shows it whole -->
  <span v-if="column.kind === 'id'" class="flex items-center gap-1.5 max-md:max-w-[40vw]">
    <!-- the worst severity of the issues of the row, in front of the mark of its type -->
    <span v-if="severity" v-tooltip="issueTip" class="flex" data-testid="row-issue">
      <SeverityIcon :severity="severity" :label="issueLabel" />
    </span>
    <span
      v-else-if="issueSlot"
      class="size-3.5 shrink-0"
      aria-hidden="true"
      data-testid="row-issue-slot"
    />
    <TypeMark v-if="row.sbmlType" :type="row.sbmlType" />
    <span v-if="text" class="min-w-0 truncate font-mono font-medium">{{ text }}</span>
    <span
      v-else-if="reportName"
      v-tooltip.bottom="REPORT_NAME_HINT"
      class="min-w-0 truncate font-mono text-gray-600"
      data-testid="report-name"
      >{{ reportName }}</span
    >
    <ValueText v-else :value="null" mono />
  </span>
  <BooleanMark v-else-if="column.kind === 'boolean'" :value="booleanValue" />
  <ValueText v-else-if="column.kind === 'number'" :value="numberValue" double />
  <ElementEquations v-else-if="column.kind === 'formulas'" :pk="row.pk" compact />
  <MathView v-else-if="column.kind === 'math'" :math="mathValue" />
  <!-- the message of a constraint is XHTML, not text: it is rendered with the markup the notes
  are rendered with -->
  <XhtmlView v-else-if="column.kind === 'xhtml'" :xhtml="text" />
  <UnitsView v-else-if="column.kind === 'units'" :latex="text" />
  <ElementLink v-else-if="column.kind === 'link'" :pk="targetPk" :label="text" />
  <!-- the assignments of an event, on the one line of the row: "variable = math", separated by
  a comma and a space -->
  <ValueText v-else-if="column.kind === 'assignments' && !assignments.length" :value="null" />
  <span v-else-if="column.kind === 'assignments'" data-testid="assignments">
    <template v-for="(assignment, i) in assignments" :key="assignment.pk"
      ><span v-if="i > 0">, </span
      ><ElementLink :pk="variablePk(assignment)" :label="assignment.variable" /><span> = </span
      ><MathView :math="assignment.math"
    /></template>
  </span>
  <TermsView v-else-if="column.kind === 'terms'" :terms="terms" />
  <!-- the elements of a list of the row as links, separated by a comma and a space -->
  <ValueText v-else-if="column.kind === 'elements' && !elements.length" :value="null" />
  <span v-else-if="column.kind === 'elements'" data-testid="elements">
    <template v-for="(element, i) in elements" :key="element.pk"
      ><span v-if="i > 0">, </span><ElementLink :pk="element.pk"
    /></template>
  </span>
  <!-- the species of the inputs or of the outputs of a transition, on the one line of the row:
  the species as a link and, for an input, the sign of its influence behind it -->
  <ValueText v-else-if="column.kind === 'influence' && !influences.length" :value="null" />
  <span v-else-if="column.kind === 'influence'" data-testid="influence">
    <template v-for="(influence, i) in influences" :key="influence.pk"
      ><span v-if="i > 0">, </span
      ><ElementLink :pk="speciesPk(influence)" :label="influence.qualitativeSpecies" /><QualSignMark
        v-if="signOf(influence)"
        class="ml-0.5"
        :sign="signOf(influence)"
    /></template>
  </span>
  <TransitionTermsView v-else-if="column.kind === 'functionTerms'" :terms="functionTerms" />
  <!-- the expression is capped at the width of its column and cut off with an ellipsis: an
  association of a genome scale model runs over thousands of genes, and the inspector is where
  the whole tree is read -->
  <span
    v-else-if="column.kind === 'geneAssociation'"
    class="block max-w-96 truncate font-mono"
    data-testid="gene-cell"
    ><template v-if="geneAssociation">{{ geneAssociation }}</template
    ><MissingValue v-else
  /></span>
  <!-- the equation of a reaction of a genome scale model is longer than any pane: it is capped
  at the width of its column and cut off with an ellipsis, and the inspector shows it whole -->
  <span v-else-if="column.field === 'equation'" class="block max-w-96 truncate font-mono">
    <template v-if="text">{{ text }}</template><MissingValue v-else />
  </span>
  <ValueText v-else :value="text" />
</template>
