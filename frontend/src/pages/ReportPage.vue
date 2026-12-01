<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, provide, ref, watch } from "vue";
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from "vue-router";

import type { ElementType } from "@/api/types";
import HelpDialog from "@/components/help/HelpDialog.vue";
import InspectorPanel from "@/components/inspector/InspectorPanel.vue";
import AppBar from "@/components/layout/AppBar.vue";
import AppFooter from "@/components/layout/AppFooter.vue";
import ErrorState from "@/components/layout/ErrorState.vue";
import LoadingState from "@/components/layout/LoadingState.vue";
import SplitPane from "@/components/layout/SplitPane.vue";
import ModelMathPanel from "@/components/equations/ModelMathPanel.vue";
import type { EquationSearchTarget } from "@/components/equations/EquationsView.vue";
import ContextBar from "@/components/report/ContextBar.vue";
import ReportTables from "@/components/report/ReportTables.vue";
import ConversionNotice from "@/components/report/ConversionNotice.vue";
import ExplorerWorkspace from "@/components/report/ExplorerWorkspace.vue";
import SearchBox from "@/components/report/SearchBox.vue";
import TypeBar, { type TypeCount } from "@/components/report/TypeBar.vue";
import ViewSwitch from "@/components/report/ViewSwitch.vue";
import SimulationWorkspace from "@/components/simulation/SimulationWorkspace.vue";
import { createSimulation, SimulationKey } from "@/report/simulation";
import { ELEMENT_TYPES } from "@/data/sbmlTypes";
import { useNarrow } from "@/narrow";
import { ReportIndexKey, ValidationFailureKey, ValidationIndexKey } from "@/report/context";
import { matches } from "@/report/search";
import type { SearchHit } from "@/report/global-search";
import { createReportSearch, ReportFilterKey, ReportSearchKey } from "@/report/search-state";
import type { ValidationIndex } from "@/report/validationIndex";
import { useReportView } from "@/report/view";
import { isShareableModelUrl } from "@/report/sourceUrl";
import { useReportStore } from "@/stores/report";
import { useTheme } from "@/theme";
import { InspectionNavigationKey, type InspectionTarget } from "@/report/inspection-navigation";
import {
  createNetworkWorkspace,
  emptyNetworkMappings,
  NetworkWorkspaceKey,
} from "@/report/network-workspace";

const route = useRoute();
const router = useRouter();
const store = useReportStore();
const networkWorkspace = createNetworkWorkspace();
provide(NetworkWorkspaceKey, networkWorkspace);
watch(
  () => store.response,
  () => {
    networkWorkspace.projection.value = null;
    networkWorkspace.selectedNode.value = null;
    networkWorkspace.selectedEdge.value = null;
    networkWorkspace.mappings.value = emptyNetworkMappings();
    networkWorkspace.legends.value = [];
  },
);
const view = useReportView(() => index.value);
const narrow = useNarrow();
const { theme } = useTheme();
const NetworkView = defineAsyncComponent(() => import("@/components/network/NetworkView.vue"));
const showsNetwork = computed(() => view.state.value.view === "network");
const showsDashboard = computed(() => view.state.value.view === "dashboard");
const searchSelection = ref<SearchHit | null>(null);
const inspectionEquation = ref<EquationSearchTarget | null>(null);
const sourceRequest = ref<{ pk: string; entry: string | null; id: number } | null>(null);
const equationFocus = ref(false);
const pausedFilter = ref<string | null>(null);
let inspectionRequest = 0;
const searchTarget = computed(
  () =>
    inspectionEquation.value ??
    (searchSelection.value?.equation
      ? {
          ...searchSelection.value.equation,
          pk: searchSelection.value.pk,
          entry: searchSelection.value.entry,
        }
      : null),
);

function searchSelected(hit: SearchHit): void {
  // Selecting the same hit again still requests a reveal.
  searchSelection.value = { ...hit };
  inspectionEquation.value = null;
  sourceRequest.value = null;
  equationFocus.value = narrow.value && hit.kind === "equation";
  if (equationFocus.value) void view.setView("equations");
}

async function inspectTarget(target: InspectionTarget): Promise<void> {
  const current = index.value;
  const targetIndex = current?.entry(target.entry) ?? null;
  if (!targetIndex?.has(target.pk)) return;
  const request = ++inspectionRequest;
  const owner = targetIndex.modelIdOf(target.pk);
  const across =
    targetIndex !== current && targetIndex.location !== null
      ? { entry: targetIndex.location, model: owner }
      : undefined;
  const location = router.resolve(view.routeFor(target.pk, across));
  const equation = target.kind === "equation";
  const visibleMatches = sharedSearch.filter.value?.get(targetIndex.location)?.equations;
  const pauseFilter =
    equation && filtering.value && !visibleMatches?.get(target.field)?.has(target.position);
  const previousQuery = view.state.value.q;
  const failure = await router.push({
    path: location.path,
    query: {
      ...location.query,
      ...(owner ? { model: owner === targetIndex.mainModel?.id ? undefined : owner } : {}),
      ...(equation
        ? {
            code: undefined,
            view: showsDashboard.value && !narrow.value ? undefined : "equations",
            ...(pauseFilter ? { filter: undefined } : {}),
          }
        : {}),
      help: undefined,
    },
  });
  if (
    (failure && !isNavigationFailure(failure, NavigationFailureType.duplicated)) ||
    request !== inspectionRequest
  )
    return;
  await nextTick();
  if (pauseFilter) pausedFilter.value = previousQuery;
  searchSelection.value = null;
  if (equation) {
    sourceRequest.value = null;
    inspectionEquation.value = {
      pk: target.pk,
      entry: targetIndex.location,
      field: target.field,
      position: target.position,
    };
    equationFocus.value = narrow.value;
  } else {
    inspectionEquation.value = null;
    equationFocus.value = false;
    sourceRequest.value = { pk: target.pk, entry: targetIndex.location, id: request };
  }
}
provide(InspectionNavigationKey, inspectTarget);

async function resumeFilter(): Promise<void> {
  const query = pausedFilter.value;
  pausedFilter.value = null;
  if (query !== null) await view.setFilter(true, query);
}

/** The width the inspector opens with: a third of the window, which leaves the tables the two
 * thirds they need for their widest columns. A reader who drags the divider keeps their width,
 * the split pane remembers it. */
const INSPECTOR_WIDTH = Math.round(window.innerWidth / 3);

/** The narrowest the inspector gets: the labels of the attributes take up to half of it, and
 * below this neither the longest of them nor the value next to it has room left. */
const INSPECTOR_MIN = 360;

watch(
  () => [route.name, route.params.id, route.query.url] as const,
  ([name, id, url]) => {
    if (name === "example" && typeof id === "string") void store.loadExample(id);
    else if (name !== "report") return;
    else if (typeof url === "string" && url) {
      if (!isShareableModelUrl(url))
        void router.replace({ path: route.path, query: { ...route.query, url: undefined } });
      void store.loadUrl(url);
    }
  },
  { immediate: true },
);

/** `/report` holds the report of an upload or of pasted content, which only lives in the store:
 * after a reload, or when the route is entered with the report of an example still loaded, the
 * page shows the empty state instead of a report that does not belong to the route. */
const showsReport = computed(() => {
  // an empty `url=`, `local=` or `upload=` loads nothing, the watcher above skips it too
  const named = [route.query.url].some((value) => typeof value === "string" && value !== "");
  if (route.name !== "report" || named) return true;
  const source = store.source;
  return (
    source?.kind === "file" ||
    source?.kind === "content" ||
    (source?.kind === "url" && !!source.url && !isShareableModelUrl(source.url))
  );
});

/** The entry of the route if it exists, else the default entry. */
const entry = computed(() => {
  const requested = view.state.value.entry;
  return requested && store.entries.includes(requested) ? requested : store.defaultEntry;
});

/** Resolve canonical selection first, including bookmarked links without a model query. */
const model = computed(() => {
  const current = entry.value ? store.indexFor(entry.value) : null;
  if (!current) return null;
  const selected = view.state.value.pk;
  const owner = selected ? current.modelIdOf(selected) : null;
  return (
    (selected ? current.models.find((item) => item.pk === selected) : null) ??
    (owner ? current.model(owner) : null) ??
    (view.state.value.model ? current.model(view.state.value.model) : null) ??
    current.mainModel
  );
});
const index = computed(() => (entry.value ? store.indexFor(entry.value, model.value?.pk) : null));
provide(ReportIndexKey, index);
const simulation = createSimulation(index, () => store.simulationSource());
provide(SimulationKey, simulation);
// CellML conversion represents dynamical variables as parameters and rules. Start with their
// dependency graph when loading a new source, while preserving an explicit projection choice.
watch(
  [() => store.response, entry],
  ([response, location]) => {
    if (location && response?.conversions?.[location] && !route.query.network) {
      void router.replace({ path: route.path, query: { ...route.query, network: "kinetic" } });
    }
  },
  { immediate: true },
);
/** The validation of the entry, which arrives after its report. */
const validation = computed(() => (entry.value ? store.validationFor(entry.value) : null));
provide(ValidationIndexKey, validation);
const search = computed(() => view.state.value.q);
const showStackGraph = computed(
  () => showsNetwork.value || (showsDashboard.value && !search.value.trim()),
);
const filtering = computed(() => view.state.value.filter === true);
const availableValidations = computed(() =>
  store.entries
    .map((location) => store.validationFor(location))
    .filter((item): item is ValidationIndex => item !== null),
);
const sharedSearch = createReportSearch(index, search, filtering, availableValidations);
provide(ReportSearchKey, sharedSearch);
provide(ReportFilterKey, sharedSearch.filter);
/** The failure of the validation, which the inspector of the document shows with its details. */
const validationFailure = computed(() =>
  store.validationState === "failed" ? store.validationError : null,
);
provide(ValidationFailureKey, validationFailure);

watch(
  [entry, () => model.value?.pk],
  ([location, pk], _, onCleanup) => {
    if (!location || !pk || pk === index.value?.mainModel?.pk) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void store.loadModelMath(location, pk, controller.signal);
  },
  { immediate: true },
);

// Stable primitive selectors keep a graph pick from rescanning every model element.
const typeFilter = computed(() => view.state.value.types?.join(",") ?? null);

/** The elements of the current model per type, filtered by the search. */
const sections = computed(() => {
  const current = index.value;
  const currentModel = model.value;
  const modelId = currentModel?.id;
  if (!current || !currentModel || !modelId) return [];
  const byType = current.byType(modelId);
  const filter = sharedSearch.filter.value;
  const q = filter ? "" : search.value;
  const waitingForFilter = !filter && filtering.value && !!q.trim();
  const matchesInEntry = filter?.get(current.location);
  const types = typeFilter.value === null ? null : typeFilter.value.split(",");
  return ELEMENT_TYPES.map((info) => {
    const all = byType.get(info.type) ?? [];
    const rows = filter
      ? all.filter((element) => matchesInEntry?.rows.has(element.pk))
      : waitingForFilter
        ? all
        : q.trim()
          ? all.filter((element) => matches(element, q, current))
          : all;
    return {
      type: info.type,
      model: modelId,
      rows,
      all,
      total: all.length,
      list: current.list(currentModel.pk, info.listKey)?.pk ?? null,
      visible: types === null || types.includes(info.type),
    };
  });
});

const counts = computed(
  () =>
    new Map<ElementType, TypeCount>(
      sections.value.map((s) => [s.type, { total: s.total, matched: s.rows.length }]),
    ),
);
const visibleSections = computed(() =>
  sections.value.filter((s) => s.visible && s.rows.length > 0),
);
const workspaceSections = computed(() => sections.value.filter((s) => s.visible && s.total > 0));
/** A model without any element is empty, it does not hide its elements behind the filters. */
const emptyMessage = computed(() =>
  sections.value.every((s) => s.total === 0) ? "This model has no elements." : "No elements match.",
);

const selectedPk = computed(() => view.state.value.pk);
const sourceToken = computed(() =>
  sourceRequest.value?.pk === selectedPk.value &&
  sourceRequest.value?.entry === index.value?.location
    ? sourceRequest.value.id
    : undefined,
);
watch([selectedPk, () => index.value?.location], ([pk, location]) => {
  if (
    inspectionEquation.value &&
    (inspectionEquation.value.pk !== pk || inspectionEquation.value.entry !== location)
  ) {
    inspectionEquation.value = null;
    equationFocus.value = false;
  }
  if (
    sourceRequest.value &&
    (sourceRequest.value.pk !== pk || sourceRequest.value.entry !== location)
  )
    sourceRequest.value = null;
});
watch([search, filtering], ([query, enabled]) => {
  if (enabled || (pausedFilter.value !== null && query !== pausedFilter.value))
    pausedFilter.value = null;
});
watch(
  () => view.state.value.view,
  (kind) => {
    if (kind !== "equations") equationFocus.value = false;
  },
);

/** The view of the equations, for a report which has the differential equations of its model or
 * the failure to build them; a route which names it for a report without them shows the tables. */
const showsEquations = computed(
  () =>
    view.state.value.view === "equations" &&
    index.value !== null &&
    (index.value.odeSystem !== null || index.value.odeError !== null),
);

/** A report opens with its model in the inspector, and so does the model a reader switches to:
 * the model says what the report is about, its name, its notes, its units and its annotations,
 * and a page which opens with the tables alone does not show that there is an inspector. The
 * route is replaced, so that the way back does not pass a report without a selection, and only a
 * model which comes into view selects itself: a reader who closes the inspector keeps it closed,
 * and a url which names an element keeps that element. A narrow window shows the inspector in
 * place of the tables, so its report opens with the tables and without a selection: the model is
 * one tap away in the type bar. */
const defaultPk = computed(() =>
  showsReport.value && !showsDashboard.value && !narrow.value && !store.loading && !store.error
    ? (model.value?.pk ?? index.value?.document.pk ?? null)
    : null,
);
watch(
  defaultPk,
  (pk) => {
    if (pk && !view.state.value.pk) void view.select(pk, "replace");
  },
  { immediate: true },
);
watch([selectedPk, index], ([pk, current]) => {
  if (pk && current && !current.has(pk)) {
    console.warn(`The selected element ${pk} is not part of the report`);
    void view.select(null, "replace");
  }
});
</script>

<template>
  <AppBar
    :compact="showsDashboard && !narrow"
    :has-equations="!!(index?.odeSystem || index?.odeError)"
    :exploration-tools="!!index"
  >
    <template #search>
      <SearchBox
        v-if="index"
        :key="view.state.value.view ?? 'explore'"
        :index="index"
        :validation="validation"
        :autofocus="showsDashboard || view.state.value.view === 'network'"
        @select="searchSelected"
      />
    </template>
    <template #context>
      <ContextBar
        v-if="index && entry"
        :index="index"
        :entries="store.entries"
        :entry="entry"
        :model="model"
        :validation-state="store.validationState"
        :validation-error="store.validationError"
        :workspace="showsDashboard && !narrow"
        @validate="store.validateCurrent"
      />
    </template>
  </AppBar>
  <div
    v-if="pausedFilter !== null"
    class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-white px-4 py-1 text-xs text-gray-600"
    role="status"
    data-testid="inspection-filter-paused"
  >
    <span>Filter paused to reveal the equation. Search text is kept.</span>
    <button class="min-h-6 text-link hover:underline" type="button" @click="resumeFilter">
      Reapply filter
    </button>
    <button
      class="ml-auto min-h-6 text-gray-500 hover:text-gray-900"
      type="button"
      aria-label="Dismiss filter notice"
      @click="pausedFilter = null"
    >
      Dismiss
    </button>
  </div>
  <LoadingState v-if="store.loading" :message="`Loading ${store.source?.name ?? 'report'}`" />
  <ErrorState v-else-if="store.error" :error="store.error" />
  <div
    v-else-if="!store.response || !showsReport"
    class="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-gray-600"
    data-testid="no-report"
  >
    <p>No report loaded.</p>
    <RouterLink to="/" class="text-link hover:underline">Load a model</RouterLink>
  </div>
  <div
    v-else-if="index"
    class="flex min-h-0 min-w-0 flex-1 flex-col"
    :class="{ 'report-dashboard': showsDashboard }"
    data-testid="report-page"
  >
    <ConversionNotice
      v-if="entry && store.response?.conversions?.[entry]"
      :conversion="store.response.conversions[entry]!"
    />
    <!-- the bar is about the tables, and on a narrow window the inspector stands in their place:
    it gives its rows to the element which is read -->
    <TypeBar
      v-if="model && !(showsDashboard && !narrow)"
      v-show="!(narrow && selectedPk && !equationFocus)"
      :index="index"
      :model="model"
      :counts="counts"
    />
    <nav
      v-else-if="!model"
      class="flex items-center gap-4 border-b border-gray-200 px-4 py-2 text-sm"
    >
      <ViewSwitch :has-equations="false" /><button
        type="button"
        @click="view.select(index.document.pk)"
      >
        SBMLDocument
      </button>
    </nav>
    <!-- the inspector is the second pane: the tables a reader selects in stand at the left, where
    a reader begins, and the element which is read opens at the right of them, the side a panel
    of details takes in most applications -->
    <ExplorerWorkspace
      v-if="showsDashboard && !narrow && entry"
      :index="index"
      :model="model"
      :location="entry"
      :sections="workspaceSections"
      :empty-message="emptyMessage"
      :validation-state="store.validationState"
      :reveal="searchSelection"
      :equation-reveal="inspectionEquation"
      :source-request="sourceRequest"
    />
    <SplitPane
      v-else-if="!narrow"
      direction="horizontal"
      storage-key="inspector-width"
      :initial="INSPECTOR_WIDTH"
      :min="INSPECTOR_MIN"
      sized-pane="second"
      :collapsed="!selectedPk"
    >
      <template #first>
        <NetworkView v-if="showsNetwork" :index="index" :model="model" />
        <ModelMathPanel
          v-else-if="showsEquations && entry"
          :index="index"
          :model="model"
          :location="entry"
          :embedded="false"
          :search-target="searchTarget"
        />
        <ReportTables v-else :sections="visibleSections" :empty-message="emptyMessage" />
      </template>
      <template #second>
        <InspectorPanel v-if="selectedPk" :pk="selectedPk" :source-request="sourceToken" />
      </template>
    </SplitPane>
    <!-- a narrow window has no room for the two next to each other: the tables are the page, and
    the element a reader selects takes their place until the reader returns. The tables stay
    mounted below it, so that they are where the reader left them -->
    <div v-else class="flex min-h-0 flex-1 flex-col" data-testid="report-stack">
      <template v-if="simulation.focused.value">
        <div
          class="flex shrink-0 items-center justify-between border-b border-gray-200 px-2 py-1 text-xs"
        >
          <strong>Simulation</strong
          ><button type="button" class="text-link" @click="simulation.focused.value = false">
            Back to exploration
          </button>
        </div>
        <SimulationWorkspace />
      </template>
      <button
        v-if="!simulation.focused.value && equationFocus && selectedPk"
        type="button"
        class="min-h-6 shrink-0 border-b border-gray-200 bg-white px-3 py-1 text-left text-xs text-link"
        data-testid="equation-return-details"
        @click="equationFocus = false"
      >
        Back to selected object details
      </button>
      <InspectorPanel
        v-if="!simulation.focused.value && selectedPk && !equationFocus"
        :pk="selectedPk"
        :source-request="sourceToken"
        class="min-h-0 flex-1"
      />
      <!-- Keep the renderer alive when search temporarily brings the tables forward. -->
      <NetworkView
        v-if="showsNetwork || showsDashboard"
        v-show="!simulation.focused.value && showStackGraph && (!selectedPk || equationFocus)"
        class="min-h-0 flex-1"
        :index="index"
        :model="model"
        :theme="showsDashboard ? theme : undefined"
        :embedded="showsDashboard"
      />
      <ModelMathPanel
        v-if="!simulation.focused.value && showsEquations && entry"
        v-show="!selectedPk || equationFocus"
        class="min-h-0 flex-1"
        :index="index"
        :model="model"
        :location="entry"
        :embedded="false"
        :search-target="searchTarget"
        @symbol-select="equationFocus = false"
      />
      <ReportTables
        v-else-if="!simulation.focused.value && !showStackGraph"
        v-show="!selectedPk"
        class="min-h-0 flex-1"
        :sections="visibleSections"
        :empty-message="emptyMessage"
      />
    </div>
    <!-- a narrow window leaves the footer to the home page and the examples page, the height it
    takes is the height the report is read in -->
    <AppFooter dense :compact="showsDashboard" class="max-md:hidden" />
    <!-- the explanation of the entry the route names, mounted once for the whole page: every
    label which opens one opens it here -->
    <HelpDialog />
  </div>
</template>
