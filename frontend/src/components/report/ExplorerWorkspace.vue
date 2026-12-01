<script setup lang="ts">
import { computed, defineAsyncComponent, reactive, ref, watch } from "vue";

import type { Model } from "@/api/types";
import ModelMathPanel from "@/components/equations/ModelMathPanel.vue";
import type { EquationSearchTarget } from "@/components/equations/EquationsView.vue";
import InspectorPanel from "@/components/inspector/InspectorPanel.vue";
import WorkspaceLayout from "@/components/layout/WorkspaceLayout.vue";
import WorkspacePanel from "@/components/layout/WorkspacePanel.vue";
import ReportOverview from "@/components/report/ReportOverview.vue";
import WorkspaceTables from "@/components/report/WorkspaceTables.vue";
import type { TableSection } from "@/components/report/ReportTables.vue";
import type { ReportIndex } from "@/report/index";
import { useReportView } from "@/report/view";
import type { SearchHit } from "@/report/global-search";
import type { ValidationState } from "@/stores/report";
import { useTheme } from "@/theme";
import { PlayIcon, XIcon } from "@lucide/vue";
import { useSimulation } from "@/report/simulation";
import SimulationWorkspace from "@/components/simulation/SimulationWorkspace.vue";

const props = defineProps<{
  index: ReportIndex;
  model: Model | null;
  location: string;
  sections: TableSection[];
  emptyMessage: string;
  validationState?: ValidationState | null;
  reveal?: SearchHit | null;
  equationReveal?: EquationSearchTarget | null;
  sourceRequest?: { pk: string; entry: string | null; id: number } | null;
}>();
const view = useReportView();
const { theme } = useTheme();
const NetworkView = defineAsyncComponent(() => import("@/components/network/NetworkView.vue"));
const workspace = ref<HTMLElement | null>(null);
const simulation = useSimulation();
type Panel = "network" | "tables" | "equations" | "details" | "simulation";
const collapsed = reactive<Record<Panel, boolean>>({
  network: false,
  tables: false,
  equations: false,
  details: false,
  simulation: false,
});
const maximized = ref<Panel | null>(null);
const selected = computed(() => {
  const pk = view.state.value.pk;
  return pk ? (props.index.get(pk) ?? null) : null;
});
const searchTarget = computed(
  () =>
    props.equationReveal ??
    (props.reveal?.equation
      ? { ...props.reveal.equation, pk: props.reveal.pk, entry: props.reveal.entry }
      : null),
);
watch(
  () => props.equationReveal,
  (target) => {
    if (!target) return;
    collapsed.equations = false;
    if (maximized.value !== "equations") maximized.value = null;
  },
);
watch(
  () => props.sourceRequest,
  (target) => {
    if (target) inspect();
  },
);
watch(
  () => props.reveal,
  (hit) => {
    if (hit?.kind === "equation") collapsed.equations = false;
    if (hit) inspect();
  },
);

function inspect(): void {
  if (!selected.value) return;
  collapsed.details = false;
  if (maximized.value !== "details") maximized.value = null;
}
watch(
  selected,
  (element, previous) => {
    if (element) inspect();
    else if (previous) collapsed.details = false;
  },
  { immediate: true },
);

function toggle(name: Panel): void {
  collapsed[name] = !collapsed[name];
  if (maximized.value === name) maximized.value = null;
  const partner: Partial<Record<Panel, Panel>> = {
    network: "tables",
    tables: "network",
    ...(simulation?.opened.value
      ? { details: "simulation" as const, simulation: "details" as const }
      : {}),
  };
  const neighbor = partner[name];
  if (collapsed[name] && neighbor && collapsed[neighbor]) collapsed[neighbor] = false;
}
function maximize(name: Panel): void {
  collapsed[name] = false;
  maximized.value = maximized.value === name ? null : name;
}
</script>

<template>
  <section
    ref="workspace"
    class="explorer-workspace relative flex min-h-0 min-w-0 flex-1 flex-col"
    data-testid="explorer-workspace"
    @keydown.esc="maximized = null"
  >
    <WorkspaceLayout
      :collapsed="collapsed"
      :simulation="simulation?.opened.value"
      :inert="maximized !== null || undefined"
    >
      <template #network>
        <WorkspacePanel
          name="network"
          title="Network"
          :target="workspace"
          :collapsed="collapsed.network"
          :maximized="maximized === 'network'"
          :inactive="maximized !== null && maximized !== 'network'"
          @collapse="toggle('network')"
          @maximize="maximize('network')"
        >
          <NetworkView
            v-model:theme="theme"
            :index="index"
            :model="model"
            embedded
            @inspect="inspect"
          />
        </WorkspacePanel>
      </template>
      <template #details>
        <WorkspacePanel
          name="details"
          title="Details"
          :target="workspace"
          :collapsed="collapsed.details"
          :maximized="maximized === 'details'"
          :inactive="maximized !== null && maximized !== 'details'"
          @collapse="toggle('details')"
          @maximize="maximize('details')"
        >
          <InspectorPanel
            v-if="selected"
            :pk="selected.pk"
            :source-request="
              sourceRequest?.pk === selected.pk && sourceRequest?.entry === index.location
                ? sourceRequest.id
                : undefined
            "
            compact
          />
          <ReportOverview
            v-else
            :index="index"
            :model="model"
            :location="location"
            :validation-state="validationState"
          />
        </WorkspacePanel>
      </template>
      <template #tables>
        <WorkspacePanel
          name="tables"
          title="Tables"
          :target="workspace"
          :collapsed="collapsed.tables"
          :maximized="maximized === 'tables'"
          :inactive="maximized !== null && maximized !== 'tables'"
          @collapse="toggle('tables')"
          @maximize="maximize('tables')"
        >
          <WorkspaceTables :index="index" :sections="sections" :empty-message="emptyMessage" />
        </WorkspacePanel>
      </template>
      <template #equations>
        <WorkspacePanel
          name="equations"
          title="Equations"
          :target="workspace"
          :collapsed="collapsed.equations"
          :maximized="maximized === 'equations'"
          :inactive="maximized !== null && maximized !== 'equations'"
          @collapse="toggle('equations')"
          @maximize="maximize('equations')"
        >
          <template #tools>
            <button
              v-if="simulation?.available.value"
              type="button"
              class="inline-flex shrink-0 items-center gap-1 rounded border border-gray-300 px-1 text-[11px] text-link"
              aria-label="Open simulation"
              title="Simulate this ODE model"
              data-testid="simulation-open"
              @click="
                simulation.open();
                collapsed.simulation = false;
              "
            >
              <PlayIcon class="size-3" /><span class="sr-only">Simulate</span>
            </button>
          </template>
          <ModelMathPanel
            :index="index"
            :model="model"
            :location="location"
            :search-target="searchTarget"
            @inspect="inspect"
            @symbol-select="inspect"
          />
        </WorkspacePanel>
      </template>
      <template #simulation>
        <WorkspacePanel
          v-if="simulation?.opened.value"
          name="simulation"
          title="Simulation"
          :target="workspace"
          :collapsed="collapsed.simulation"
          :maximized="maximized === 'simulation'"
          :inactive="maximized !== null && maximized !== 'simulation'"
          @collapse="toggle('simulation')"
          @maximize="maximize('simulation')"
        >
          <template #tools
            ><span class="min-w-0 flex-1 truncate text-[11px] text-gray-500">ODE time course</span
            ><button
              type="button"
              class="workspace-icon-button"
              aria-label="Close simulation"
              @click="
                simulation.opened.value = false;
                maximized = null;
              "
            >
              <XIcon class="size-3.5" /></button
          ></template>
          <SimulationWorkspace />
        </WorkspacePanel>
      </template>
    </WorkspaceLayout>
  </section>
</template>
