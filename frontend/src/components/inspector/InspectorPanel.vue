<script setup lang="ts">
import { ArrowLeftIcon, XIcon } from "@lucide/vue";
import { computed, ref, watch } from "vue";

import HelpLabel from "@/components/help/HelpLabel.vue";
import AnnotationsColumn from "@/components/inspector/AnnotationsColumn.vue";
import EquationBlock from "@/components/equations/EquationBlock.vue";
import AttributesColumn from "@/components/inspector/AttributesColumn.vue";
import LinksColumn from "@/components/inspector/LinksColumn.vue";
import ValidationBlock from "@/components/inspector/ValidationBlock.vue";
import ValidationFailure from "@/components/inspector/ValidationFailure.vue";
import ValidationList from "@/components/inspector/ValidationList.vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";
import TypeMark from "@/components/misc/TypeMark.vue";
import XmlView from "@/components/misc/XmlView.vue";
import { useReportIndex, useValidationFailure, useValidationIndex } from "@/report/context";
import { useNarrow } from "@/narrow";
import { typeEntry, typeKey } from "@/report/glossary";
import { elementLabel, REPORT_NAME_HINT } from "@/report/label";
import { useReportView } from "@/report/view";

const props = defineProps<{ pk: string; compact?: boolean; sourceRequest?: number }>();
const index = useReportIndex();
const validation = useValidationIndex();
const failure = useValidationFailure();
const view = useReportView();
const narrow = useNarrow();
const navigation = usePanelNavigation();
const headerTarget = computed(() => (props.compact ? (navigation?.target.value ?? null) : null));

const element = computed(() => index.value?.get(props.pk) ?? null);
const label = computed(() => element.value?.sbmlType ?? "");
/** The type of the header opens its entry, which carries the link to its reference page in the
 * footer of the dialog, where every entry has one. */
const typeHelp = computed(() => {
  const type = element.value?.sbmlType;
  return type ? { key: typeKey(type), summary: typeEntry(type)?.summary } : null;
});
/** The element is named as every link to it names it; the type is already named next to it. */
const name = computed(() => elementLabel(index.value, props.pk) ?? "");
const nameTooltip = computed(() => {
  const current = element.value;
  const hint = current?.id ? undefined : REPORT_NAME_HINT;
  if (!headerTarget.value) return hint;
  const subtitle = current?.name === name.value ? undefined : current?.name;
  return [name.value, subtitle, hint].filter(Boolean).join(" · ");
});
/** The issues of the element above its attributes together with those of the elements it holds
 * without a row of their own, which mark its row, errors first; the document holds, below its
 * own, the list of every issue, where the summary of the app bar leads. */
const issues = computed(() => validation.value?.rowIssuesOf(props.pk) ?? []);
const isDocument = computed(() => element.value?.sbmlType === "SBMLDocument");
const showsValidation = computed(
  () => issues.value.length > 0 || (isDocument.value && !!(validation.value || failure.value)),
);
const showXml = ref(false);

function toggleXml(): void {
  if (headerTarget.value) navigation?.open();
  showXml.value = !showXml.value;
}

watch(
  () => props.pk,
  () => (showXml.value = false),
);
watch(
  () => props.sourceRequest,
  (request) => {
    if (request === undefined) return;
    navigation?.open();
    showXml.value = true;
  },
  { immediate: true, flush: "post" },
);
/** The document and the model contain the whole file, so the report carries the annotation
 * element of the two in the place of their XML: a tool writes its own vocabulary there, and
 * without it a reader cannot see what a file says about itself. */
const annotationOf = computed(() => {
  const sbase = element.value;
  if (sbase?.sbmlType === "SBMLDocument") return "document";
  if (sbase?.sbmlType === "Model") return "model";
  return null;
});
const xml = computed(() => {
  const sbase = element.value;
  if (!sbase) return null;
  if (sbase.sbmlType === "SBMLDocument" || sbase.sbmlType === "Model") {
    return sbase.annotationXml ?? null;
  }
  return sbase.xml ?? null;
});
const xmlCaption = computed(() =>
  annotationOf.value ? `The annotation element of the ${annotationOf.value}.` : undefined,
);
const xmlEmptyMessage = computed(() =>
  annotationOf.value
    ? `The ${annotationOf.value} carries no annotation, and its XML is the whole file, which is not part of the report.`
    : "No XML available.",
);
</script>

<template>
  <aside v-if="element" class="flex h-full min-h-0 flex-col bg-white" data-testid="inspector">
    <!-- the header is one line: the type keeps its words on it, and where the pane is too narrow
    for everything the name of the element gives way first and the name of the type after it,
    whose mark stays and names it on hover; the id of the element keeps its width up to half of
    the header -->
    <Teleport :to="headerTarget ?? 'body'" :disabled="!headerTarget">
      <component
        :is="headerTarget ? 'div' : 'header'"
        class="flex min-w-0 items-center"
        :class="
          headerTarget
            ? 'flex-1 gap-0.75 text-xs'
            : [
                'shrink-0 gap-1.5 border-b border-gray-200',
                compact ? 'h-8 px-2.5 text-xs' : 'h-10 px-3 text-sm',
              ]
        "
        data-testid="inspector-header"
      >
        <!-- on a narrow window the inspector stands in place of the tables, and what closes it is
      the way back to them, where a reader looks for it: at the start of the header -->
        <button
          v-if="narrow && !headerTarget"
          type="button"
          class="-ml-2 flex size-10 shrink-0 items-center justify-center rounded text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          aria-label="back to the tables"
          data-testid="inspector-back"
          @click="view.select(null)"
        >
          <ArrowLeftIcon class="size-4" />
        </button>
        <TypeMark
          v-if="element.sbmlType && !headerTarget"
          :type="element.sbmlType"
          :size="compact ? 'sm' : 'md'"
        />
        <!-- the type keeps the colour it had as the link to its reference page, which it still is,
      of the explanation and not of the page; a type the glossary does not carry opens nothing
      and is as quiet as the rest of the header -->
        <span
          class="min-w-0 truncate whitespace-nowrap"
          :class="
            headerTarget ? 'flex shrink-0' : typeHelp?.key ? 'text-link' : 'shrink-0 text-gray-500'
          "
          data-testid="inspector-type"
        >
          <HelpLabel
            :help-key="typeHelp?.key"
            :tooltip="
              headerTarget
                ? [label, typeHelp?.summary].filter(Boolean).join(' · ')
                : typeHelp?.summary
            "
          >
            <TypeMark
              v-if="headerTarget && element.sbmlType"
              :type="element.sbmlType"
              aria-hidden="true"
            />
            <span :class="{ 'sr-only': headerTarget && element.sbmlType }">{{ label }}</span>
          </HelpLabel>
        </span>
        <span
          v-tooltip.bottom="nameTooltip"
          class="truncate font-mono font-semibold"
          :class="[headerTarget ? 'min-w-[3ch] flex-1' : 'max-w-1/2 shrink-0']"
          data-testid="inspector-id"
        >
          <span v-if="headerTarget" data-testid="workspace-selection">{{ name }}</span>
          <template v-else>{{ name }}</template>
        </span>
        <!-- the name has the space the rest of the header leaves: its box contributes no width of
      its own, and a name with less than 4rem of it is left out rather than cut to a letter -->
        <span v-if="!headerTarget" class="@container min-w-0 flex-1">
          <span
            v-if="element.name && (!compact || element.name !== name)"
            class="hidden truncate text-gray-700 @[4rem]:block"
            data-testid="inspector-name"
            >{{ element.name }}</span
          >
        </span>
        <button
          v-if="headerTarget"
          type="button"
          class="workspace-icon-button shrink-0"
          aria-label="Clear selection"
          data-testid="workspace-clear"
          @click="view.select(null)"
        >
          <XIcon class="size-3" />
        </button>
        <button
          type="button"
          class="shrink-0 rounded py-0.5 text-xs"
          :class="[
            headerTarget ? 'px-1.5' : 'px-2',
            showXml
              ? 'bg-gray-900 text-white'
              : 'border border-gray-300 text-gray-700 hover:bg-gray-100',
          ]"
          :aria-pressed="showXml"
          data-testid="inspector-xml-toggle"
          @click="toggleXml"
        >
          XML
        </button>
        <button
          v-if="!narrow && !compact"
          type="button"
          class="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
          aria-label="close"
          data-testid="inspector-close"
          @click="view.select(null)"
        >
          <XIcon class="size-3" />
        </button>
      </component>
    </Teleport>
    <div v-if="showXml" class="min-h-0 flex-1 overflow-hidden p-3">
      <XmlView :xml="xml" :caption="xmlCaption" :empty-message="xmlEmptyMessage" />
    </div>
    <!-- the inspector is a column of the report page, a third of the window wide, and its three
    sections are one under the other in one scroll, each as high as what it holds; a reader who
    drags it wider than `@4xl` gets the three columns next to each other, each with a scroll of
    its own and the whole height, and each under its heading -->
    <div
      v-if="compact || !showXml"
      v-show="!showXml"
      class="@container min-h-0 flex-1 overflow-hidden"
      data-testid="inspector-body"
    >
      <div v-if="compact" class="h-full divide-y divide-gray-200 overflow-y-auto">
        <section
          class="min-w-0 px-2.5 py-1.5"
          aria-label="Attributes"
          data-testid="inspector-section-attributes"
        >
          <AttributesColumn :element="element" compact />
        </section>
        <section
          v-if="element.cvterms?.length || element.notes || element.history"
          class="px-2.5 py-1.5"
          aria-label="Annotations"
          data-testid="inspector-section-annotations"
        >
          <AnnotationsColumn :element="element" compact />
        </section>
        <section
          v-if="showsValidation"
          :key="isDocument ? 'document' : 'element'"
          class="min-w-0 px-2.5 py-1.5"
          aria-label="Validation"
          data-testid="inspector-section-validation"
        >
          <ValidationBlock :pk="pk" :issues="issues" compact />
          <ValidationList v-if="isDocument && validation" :validation="validation" compact />
          <ValidationFailure v-else-if="isDocument && failure" :error="failure" compact />
        </section>
      </div>
      <div
        v-else
        class="grid h-full grid-cols-1 content-start divide-y divide-gray-200 overflow-y-auto @4xl:grid-cols-3 @4xl:content-stretch @4xl:divide-x @4xl:divide-y-0 @4xl:overflow-hidden"
      >
        <div class="p-3 @4xl:min-h-0 @4xl:overflow-y-auto">
          <AttributesColumn :element="element" />
          <ValidationBlock :pk="pk" :issues="issues" />
          <ValidationList v-if="isDocument && validation" :validation="validation" />
          <ValidationFailure v-else-if="isDocument && failure" :error="failure" />
          <EquationBlock :pk="element.pk" />
        </div>
        <div class="p-3 @4xl:min-h-0 @4xl:overflow-y-auto"><LinksColumn :pk="element.pk" /></div>
        <div class="p-3 @4xl:min-h-0 @4xl:overflow-y-auto">
          <AnnotationsColumn :element="element" />
        </div>
      </div>
    </div>
  </aside>
</template>
