<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRoute, type LocationQueryRaw } from "vue-router";

import type { FluxObjective, Model, UserDefinedConstraintComponent } from "@/api/types";
import EquationsView, { type EquationSearchTarget } from "@/components/equations/EquationsView.vue";
import EquationTabs from "@/components/equations/EquationTabs.vue";
import { useReportStore } from "@/stores/report";
import { useReportView } from "@/report/view";
import { isPlainClick } from "@/components/help/plainClick";
import SelectInput from "@/components/input/SelectInput.vue";
import NestedTable from "@/components/inspector/NestedTable.vue";
import { usePanelNavigation } from "@/components/layout/panelNavigation";
import ElementLink from "@/components/misc/ElementLink.vue";
import ShowAllButton from "@/components/misc/ShowAllButton.vue";
import TermsView from "@/components/misc/TermsView.vue";
import { attributeLabel, conceptEntry, typeEntry } from "@/report/glossary";
import type { ReportIndex } from "@/report/index";
import { isConstraintModel } from "@/report/model-math";
import { elementLabel } from "@/report/label";
import { useLimitedList } from "@/report/limitedList";
import { useReportFilter } from "@/report/search-state";

const props = withDefaults(
  defineProps<{
    index: ReportIndex;
    model: Model | null;
    location: string;
    embedded?: boolean;
    searchTarget?: EquationSearchTarget | null;
  }>(),
  { embedded: true, searchTarget: null },
);
const emit = defineEmits<{ inspect: []; "symbol-select": [pk: string] }>();
const route = useRoute();
const view = useReportView();
const filter = useReportFilter();
const entryMatches = computed(() => filter.value?.get(props.index.location));
const navigation = usePanelNavigation();
const heading = computed(() => (props.embedded ? (navigation?.target.value ?? null) : null));
const panel = ref<HTMLElement | null>(null);

const TERM_PREVIEW_LIMIT = 20;
const OBJECTIVE_COLUMNS = [{ key: "id" }, { key: "type" }, { key: "listOfFluxObjectives" }];
const FLUX_BOUND_COLUMNS = [
  { key: "id" },
  { key: "reaction" },
  { key: "operation" },
  { key: "value", double: true },
];
const REACTION_BOUND_COLUMNS = [
  { key: "id" },
  { key: "lower", field: "fbc.lowerFluxBound" },
  { key: "upper", field: "fbc.upperFluxBound" },
];
const CONSTRAINT_COLUMNS = [
  { key: "id" },
  { key: "lowerBound" },
  { key: "listOfUserDefinedConstraintComponents" },
  { key: "upperBound" },
];

async function retryMath(): Promise<void> {
  const model = props.index.equationModel;
  if (model) await useReportStore().loadModelMath(props.location, model.pk);
}
const mainModel = computed(() => props.index.mainModel);
const mainModelRoute = computed(() => {
  const query: LocationQueryRaw = { ...route.query, pk: mainModel.value?.pk };
  delete query.model;
  return { path: route.path, query };
});
const isMain = computed(
  () => props.model !== null && props.model.pk === props.index.equationModel?.pk,
);
const hasOdeContent = computed(() => {
  const system = props.index.odeSystem;
  return system !== null && Object.values(system).some((rows) => rows?.length);
});
function matchedRows<T extends { pk: string }>(rows: T[] | undefined): T[] {
  const all = rows ?? [];
  if (filter.value === null) return all;
  const match = entryMatches.value;
  return match ? all.filter(({ pk }) => match.rows.has(pk) || match.elements.has(pk)) : [];
}

const objectives = computed(() => matchedRows(props.model?.listOfObjectives));
const fluxBounds = computed(() => matchedRows(props.model?.listOfFluxBounds));
const constraints = computed(() => matchedRows(props.model?.listOfUserDefinedConstraints));
const allBoundedReactions = computed(() =>
  (props.model?.listOfReactions ?? []).filter(
    ({ fbc }) => fbc?.lowerFluxBound || fbc?.upperFluxBound,
  ),
);
const boundedReactions = computed(() => matchedRows(allBoundedReactions.value));
const transitionRows = computed(() => matchedRows(props.model?.listOfTransitions));

// The ODE generator gives reactions without kinetic laws a zero rate. Use the declared FBC
// structure for these models so those rates are never presented as their mathematical model.
const constraintBased = computed(() => isConstraintModel(props.model));
const showEquations = computed(
  () =>
    isMain.value &&
    ((view.state.value.code !== null &&
      (!constraintBased.value ||
        ["antimony", "markdown", "typst", "latex"].includes(view.state.value.code))) ||
      (!constraintBased.value && (hasOdeContent.value || props.index.odeError !== null))),
);
const activeObjective = computed(() => {
  const id = props.model?.fbc?.activeObjective;
  if (filter.value !== null && !objectives.value.some((objective) => objective.id === id))
    return null;
  return id && props.model
    ? { id, pk: props.index.resolve(props.model.pk, "activeObjective", id) }
    : null;
});
const { shown: transitions, hiddenCount, showAll } = useLimitedList(() => transitionRows.value);
const noMatches = computed(
  () =>
    filter.value !== null &&
    (constraintBased.value || !!props.model?.listOfTransitions?.length) &&
    !(
      objectives.value.length ||
      fluxBounds.value.length ||
      boundedReactions.value.length ||
      constraints.value.length ||
      transitionRows.value.length
    ),
);

const groupChoice = ref("");
const groupOptions = computed(() => {
  const candidates = [
    [
      "math-objectives",
      "Objective",
      constraintBased.value ? objectives.value.length : 0,
      props.model?.listOfObjectives?.length ?? 0,
    ],
    [
      "math-flux-bounds",
      "FluxBound",
      constraintBased.value ? fluxBounds.value.length : 0,
      props.model?.listOfFluxBounds?.length ?? 0,
    ],
    [
      "math-reaction-bounds",
      "Reaction",
      constraintBased.value ? boundedReactions.value.length : 0,
      allBoundedReactions.value.length,
    ],
    [
      "math-user-defined-constraints",
      "UserDefinedConstraint",
      constraintBased.value ? constraints.value.length : 0,
      props.model?.listOfUserDefinedConstraints?.length ?? 0,
    ],
    [
      "math-transitions",
      "Transition",
      transitionRows.value.length,
      props.model?.listOfTransitions?.length ?? 0,
    ],
  ] as const;
  return [
    { value: "", label: "Group" },
    ...candidates.flatMap(([value, type, count, total]) =>
      count
        ? [
            {
              value,
              label: `${typeEntry(type)?.label ?? type} (${filter.value === null ? count : `${count}/${total}`})`,
            },
          ]
        : [],
    ),
  ];
});

async function jumpToGroup(value: string): Promise<void> {
  if (!value || !groupOptions.value.some((group) => group.value === value)) return;
  groupChoice.value = value;
  navigation?.open();
  await nextTick();
  if (groupChoice.value !== value) return;
  groupChoice.value = "";
  panel.value
    ?.querySelector(`[data-testid="${value}"]`)
    ?.scrollIntoView?.({ block: "start", inline: "nearest" });
}

type ConstraintTerm = FluxObjective | UserDefinedConstraintComponent;

function termPreview(terms: ConstraintTerm[] = []): ConstraintTerm[] {
  return props.embedded ? terms.slice(0, TERM_PREVIEW_LIMIT) : terms;
}

function termLinkLabel(terms: ConstraintTerm[] = []): string | undefined {
  if (!props.embedded || terms.length <= TERM_PREVIEW_LIMIT) return undefined;
  const count = terms.length - TERM_PREVIEW_LIMIT;
  return `View ${count} more ${count === 1 ? "term" : "terms"}`;
}

function onInspectTerms(event: MouseEvent): void {
  if (isPlainClick(event)) emit("inspect");
}
</script>

<template>
  <div
    v-if="model?.kind === 'modelDefinition' && index.equationModel?.pk === model.pk"
    class="shrink-0 border-b border-gray-200 px-2 py-1 text-xs text-gray-500"
    data-testid="math-definition-scope"
  >
    {{ conceptEntry("compModelEquations")?.summary }}
    <RouterLink :to="mainModelRoute" class="text-link hover:underline">Open composition</RouterLink>
  </div>
  <p
    v-if="index.odeRequestError"
    role="alert"
    class="px-2 py-1 text-xs text-gray-600"
    data-testid="model-math-error"
  >
    {{ index.odeRequestError }}
  </p>
  <button
    v-if="index.odeRequestError"
    class="shrink-0 self-start px-2 py-1 text-xs text-link hover:underline"
    data-testid="model-math-retry"
    @click="retryMath"
  >
    Retry equations
  </button>
  <EquationsView
    v-if="showEquations"
    :index="index"
    :location="location"
    :embedded="embedded"
    :allow-code="!constraintBased"
    :search-target="searchTarget"
    @symbol-select="emit('symbol-select', $event)"
  />
  <div
    v-else
    id="model-math-content"
    ref="panel"
    class="min-h-0 min-w-0 flex-1 overflow-auto"
    :class="embedded ? 'space-y-2 px-2 py-1 text-[.8125rem]' : 'space-y-3 px-3 py-2 text-sm'"
    data-testid="model-math-panel"
  >
    <Teleport :to="heading ?? 'body'" :disabled="!heading">
      <div
        v-if="isMain || groupOptions.length > 1"
        class="flex min-w-0 items-center gap-1"
        :class="heading ? 'flex-1' : 'border-b border-gray-200 pb-1'"
      >
        <SelectInput
          v-if="groupOptions.length > 1"
          :model-value="groupChoice"
          :options="groupOptions"
          aria-label="Jump to model mathematics group"
          size="xs"
          data-testid="equations-group"
          @update:model-value="jumpToGroup"
        />
        <EquationTabs
          v-if="isMain"
          :code="null"
          panel="model-math-content"
          :compact="embedded"
          :allow-code="false"
          @select="view.setCode($event)"
        />
      </div>
    </Teleport>
    <p v-if="index.odeLoading" class="text-gray-500" role="status" data-testid="model-math-loading">
      Building equations…
    </p>
    <p
      v-else-if="model && !isMain && mainModel && hasOdeContent"
      class="text-gray-600"
      data-testid="math-main-model"
    >
      The report equations describe
      <RouterLink
        :to="mainModelRoute"
        :data-pk="mainModel.pk"
        class="font-mono text-link hover:underline"
        >{{ elementLabel(index, mainModel.pk) }}</RouterLink>.
    </p>
    <p v-else-if="noMatches" class="text-gray-600" data-testid="math-no-filter-results">
      No model mathematics matches this search.
    </p>
    <p v-else-if="!constraintBased" class="text-gray-600" data-testid="math-no-equations">
      {{ model ? "This report has no equations for this model." : "This report has no model." }}
    </p>

    <div v-if="constraintBased && !noMatches" class="space-y-3" data-testid="constraint-based-math">
      <h3 class="font-semibold">Constraint-based model</h3>
      <section v-if="objectives.length" data-testid="math-objectives">
        <h4 class="font-medium">{{ typeEntry("Objective")?.label }}</h4>
        <p v-if="activeObjective" class="flex flex-wrap gap-x-2 text-xs text-gray-600">
          <span>{{ attributeLabel("Model", "fbc.activeObjective") }}</span>
          <ElementLink :pk="activeObjective.pk" :label="activeObjective.id" />
        </p>
        <NestedTable :rows="objectives" :columns="OBJECTIVE_COLUMNS" type="Objective">
          <template #cell-id="{ row }"><ElementLink :pk="row.pk" /></template>
          <template #cell-listOfFluxObjectives="{ row }">
            <TermsView :terms="termPreview(row.listOfFluxObjectives)" />
            <ElementLink
              v-if="termLinkLabel(row.listOfFluxObjectives)"
              :pk="row.pk"
              :label="termLinkLabel(row.listOfFluxObjectives)"
              class="mt-1 block"
              data-testid="math-more-terms"
              @click.capture="onInspectTerms"
            />
          </template>
        </NestedTable>
      </section>
      <section v-if="fluxBounds.length" data-testid="math-flux-bounds">
        <h4 class="font-medium">{{ typeEntry("FluxBound")?.label }}</h4>
        <NestedTable :rows="fluxBounds" :columns="FLUX_BOUND_COLUMNS" type="FluxBound">
          <template #cell-id="{ row }"><ElementLink :pk="row.pk" /></template>
          <template #cell-reaction="{ row }">
            <ElementLink
              :pk="index.resolve(row.pk, 'fluxBound', row.reaction)"
              :label="row.reaction"
            />
          </template>
        </NestedTable>
      </section>
      <section v-if="boundedReactions.length" data-testid="math-reaction-bounds">
        <h4 class="font-medium">{{ typeEntry("Reaction")?.label }}</h4>
        <NestedTable :rows="boundedReactions" :columns="REACTION_BOUND_COLUMNS" type="Reaction">
          <template #cell-id="{ row }"><ElementLink :pk="row.pk" /></template>
          <template #cell-lower="{ row }">
            <ElementLink
              :pk="index.resolve(row.pk, 'lowerFluxBound', row.fbc?.lowerFluxBound)"
              :label="row.fbc?.lowerFluxBound"
            />
          </template>
          <template #cell-upper="{ row }">
            <ElementLink
              :pk="index.resolve(row.pk, 'upperFluxBound', row.fbc?.upperFluxBound)"
              :label="row.fbc?.upperFluxBound"
            />
          </template>
        </NestedTable>
      </section>
      <section v-if="constraints.length" data-testid="math-user-defined-constraints">
        <h4 class="font-medium">{{ typeEntry("UserDefinedConstraint")?.label }}</h4>
        <NestedTable :rows="constraints" :columns="CONSTRAINT_COLUMNS" type="UserDefinedConstraint">
          <template #cell-id="{ row }"><ElementLink :pk="row.pk" /></template>
          <template #cell-lowerBound="{ row }">
            <ElementLink
              :pk="index.resolve(row.pk, 'lowerBound', row.lowerBound)"
              :label="row.lowerBound"
            />
          </template>
          <template #cell-upperBound="{ row }">
            <ElementLink
              :pk="index.resolve(row.pk, 'upperBound', row.upperBound)"
              :label="row.upperBound"
            />
          </template>
          <template #cell-listOfUserDefinedConstraintComponents="{ row }">
            <TermsView :terms="termPreview(row.listOfUserDefinedConstraintComponents)" />
            <ElementLink
              v-if="termLinkLabel(row.listOfUserDefinedConstraintComponents)"
              :pk="row.pk"
              :label="termLinkLabel(row.listOfUserDefinedConstraintComponents)"
              class="mt-1 block"
              data-testid="math-more-terms"
              @click.capture="onInspectTerms"
            />
          </template>
        </NestedTable>
      </section>
    </div>

    <section v-if="transitions.length" data-testid="math-transitions">
      <h3 class="mb-1 font-medium">{{ typeEntry("Transition")?.label }}</h3>
      <ul class="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        <li v-for="transition in transitions" :key="transition.pk">
          <ElementLink :pk="transition.pk" mark />
        </li>
      </ul>
      <ShowAllButton v-if="hiddenCount" :count="hiddenCount" class="mt-1" @click="showAll" />
    </section>
  </div>
</template>
