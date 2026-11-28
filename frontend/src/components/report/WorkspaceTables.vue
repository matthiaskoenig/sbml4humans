<script setup lang="ts">
import { computed, ref, watch } from "vue";

import type { ElementType } from "@/api/types";
import HelpButton from "@/components/help/HelpButton.vue";
import SelectInput from "@/components/input/SelectInput.vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";
import ElementLink from "@/components/misc/ElementLink.vue";
import TypeMark from "@/components/misc/TypeMark.vue";
import ElementTable from "@/components/report/ElementTable.vue";
import GraphTable, {
  type GraphTableKind,
  type GraphTableOptions,
} from "@/components/report/GraphTable.vue";
import type { TableSection } from "@/components/report/ReportTables.vue";
import { typeEntry, typeKey } from "@/report/glossary";
import type { ReportIndex } from "@/report/index";
import { elementLabel } from "@/report/label";
import { useNetworkWorkspace } from "@/report/network-workspace";
import { useReportView } from "@/report/view";
import { useReportFilter } from "@/report/search-state";

const props = withDefaults(
  defineProps<{
    sections: TableSection[];
    emptyMessage: string;
    index: ReportIndex;
    followSelection?: boolean;
  }>(),
  { followSelection: true },
);

const view = useReportView();
const filter = useReportFilter();
const navigation = usePanelNavigation();
const network = useNetworkWorkspace();
const heading = computed(() => navigation?.target.value ?? null);
const model = computed(
  () => props.sections[0]?.model ?? view.state.value.model ?? props.index.mainModel?.id,
);
const selectedPk = computed(() => view.state.value.pk);
const selectedType = computed(() => {
  const pk = selectedPk.value;
  if (!props.followSelection || !pk) return null;
  const holder = props.index.holderOf(pk) ?? pk;
  const type = props.index.get(holder)?.sbmlType;
  const ownerModel = props.index.modelOf(holder);
  return (
    props.sections.find(
      (section) => section.type === type && (!ownerModel || section.model === ownerModel),
    )?.type ?? null
  );
});

const chosenType = ref<ElementType | null>(null);
const graphKind = ref<GraphTableKind | null>(null);
const graphOptions = ref<Record<GraphTableKind, GraphTableOptions>>({
  nodes: { selectedOnly: false },
  edges: { selectedOnly: false },
});
const activeSection = computed(() => {
  const preferred =
    props.sections.find((section) => section.type === chosenType.value) ??
    props.sections.find((section) => section.type === "Species") ??
    props.sections.find((section) => section.type === "Reaction") ??
    props.sections[0];
  // Preserve the reader's choice, but show an available matching type while it has no hits.
  // Clearing the query restores the preferred type without overwriting it.
  return filter.value && !preferred?.rows.length
    ? (props.sections.find((section) => section.rows.length) ?? preferred)
    : preferred;
});

// Watch the pk as well as its type so a new selection can switch back after a manual choice.
watch(
  [() => props.index, model, selectedPk, selectedType],
  ([index, model, , type], [previousIndex, previousModel]) => {
    if (type || index !== previousIndex || model !== previousModel) chosenType.value = type;
  },
  { immediate: true },
);

function typeName(type: ElementType): string {
  return typeEntry(type)?.label ?? type;
}

const typeOptions = computed(() => {
  const options: { value: string; label: string }[] = props.sections.map(
    ({ type, rows, total }) => ({
      value: type,
      label: filter.value ? `${typeName(type)} (${rows.length}/${total})` : typeName(type),
    }),
  );
  if (network) options.push({ value: "nodes", label: "Nodes" }, { value: "edges", label: "Edges" });
  return options;
});
const tableType = computed<string>({
  get: () => graphKind.value ?? activeSection.value?.type ?? "",
  set: (type: string) => {
    graphKind.value = network && (type === "nodes" || type === "edges") ? type : null;
    if (!graphKind.value)
      chosenType.value = props.sections.find((section) => section.type === type)?.type ?? null;
    navigation?.open();
  },
});
const helpKey = computed(() => activeSection.value && typeKey(activeSection.value.type));
const rowCount = computed(() => {
  const section = activeSection.value;
  if (!section) return "";
  const shown = section.rows.length;
  const count = shown === section.total ? String(shown) : `${shown} / ${section.total}`;
  return `${count} ${shown === 1 && section.total === 1 ? "row" : "rows"}`;
});
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden" data-testid="workspace-tables">
    <Teleport :to="heading ?? 'body'" :disabled="!heading">
      <div
        v-if="typeOptions.length"
        class="flex min-w-0 items-center gap-1.5 text-xs [&_select]:max-w-36"
        :class="heading ? '' : 'shrink-0 border-b border-gray-200 px-2 py-1'"
      >
        <TypeMark
          v-if="!graphKind && activeSection"
          :type="activeSection.type"
          aria-hidden="true"
        />
        <SelectInput
          v-model="tableType"
          :options="typeOptions"
          size="xs"
          :aria-label="network ? 'Table' : 'Element type'"
          :title="
            graphKind
              ? graphKind === 'nodes'
                ? 'Nodes'
                : 'Edges'
              : activeSection && typeName(activeSection.type)
          "
          data-testid="workspace-table-type"
        />
        <HelpButton
          v-if="!graphKind && activeSection && helpKey"
          :help-key="helpKey"
          :label="typeName(activeSection.type)"
          size="sm"
        />
        <span
          v-if="!graphKind && activeSection"
          class="shrink-0 text-gray-500 tabular-nums"
          data-testid="section-count"
          >{{ rowCount }}</span
        >
        <span
          v-if="!graphKind && activeSection?.list"
          class="min-w-0 max-w-32 truncate"
          :title="elementLabel(index, activeSection.list) ?? undefined"
          data-testid="section-list"
        >
          <ElementLink :pk="activeSection.list" mark />
        </span>
      </div>
    </Teleport>
    <GraphTable
      v-if="graphKind"
      :key="graphKind"
      v-model="graphOptions[graphKind]"
      :kind="graphKind"
      :index="index"
      :heading="heading"
    />
    <ElementTable
      v-else-if="activeSection && activeSection.rows.length"
      :key="`${index.location}:${activeSection.model}:${activeSection.type}`"
      :type="activeSection.type"
      :model="activeSection.model"
      :rows="activeSection.rows"
      :all-rows="activeSection.all"
      :follow-selection="followSelection"
      compact
      fill-height
      class="min-w-0 flex-1"
    />
    <p v-else class="m-auto p-4 text-center text-sm text-gray-500" data-testid="no-matches">
      {{ emptyMessage }}
    </p>
  </div>
</template>
