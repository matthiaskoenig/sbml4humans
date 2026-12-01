<script setup lang="ts">
import { defineAsyncComponent } from "vue";
import { useSimulation } from "@/report/simulation";
import { useReportView } from "@/report/view";
const simulation = useSimulation();
const view = useReportView();
const SimulationPanel = defineAsyncComponent(() => import("./SimulationPanel.vue"));
</script>
<template>
  <div
    v-if="simulation"
    class="flex min-h-0 min-w-0 flex-1 flex-col"
    data-testid="simulation-workspace"
  >
    <p
      v-if="
        simulation.model.value &&
        (simulation.model.value.omittedControls || simulation.model.value.omittedSeries)
      "
      class="shrink-0 px-2 py-1 text-[11px] text-amber-700"
      role="status"
    >
      Browser limits omit {{ simulation.model.value.omittedControls }} inputs and
      {{ simulation.model.value.omittedSeries }} outputs.
    </p>
    <div
      v-if="simulation.model.value?.controls.length"
      class="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-2 py-1 text-[11px] text-gray-500"
    >
      <span>Edit inputs in Tables for live results.</span>
      <span
        v-if="simulation.completedRuns.value"
        class="ml-auto shrink-0"
        data-testid="simulation-run-count"
      >
        Run {{ simulation.completedRuns.value }}
      </span>
      <button
        type="button"
        class="shrink-0 text-link hover:underline"
        data-testid="simulation-reset-inputs"
        @click="simulation.resetOverrides"
      >
        Reset inputs
      </button>
    </div>
    <SimulationPanel
      :start="simulation.settings.value.start"
      :end="simulation.settings.value.end"
      :points="simulation.settings.value.points"
      :status="simulation.status.value"
      :error="simulation.error.value"
      :unavailable="simulation.unavailable.value"
      :time-unit="simulation.model.value?.timeUnit"
      :result="simulation.plotResult.value"
      :visible-keys="simulation.visibleKeys.value"
      :current-index="simulation.frameIndex.value"
      :playing="simulation.playing.value"
      :loop="simulation.loop.value"
      :speed="simulation.speed.value"
      :dirty="simulation.dirty.value"
      :scan-control="simulation.scanControl.value"
      :scan-results="simulation.scanResults.value"
      :scan-progress="simulation.scanProgress.value"
      :scan-error="simulation.scanError.value"
      :selected-key="simulation.seriesByPk.value.get(view.state.value.pk ?? '') ?? null"
      :map-node-sizes="simulation.result.value ? simulation.mapNodeSizes.value : undefined"
      :map-edge-widths="
        simulation.result.value?.series.some((s) => s.kind === 'reaction' && s.pk)
          ? simulation.mapEdgeWidths.value
          : undefined
      "
      @run="simulation.run"
      @cancel="simulation.cancel"
      @clear-scan="simulation.clearScan"
      @toggle-series="simulation.toggleSeries"
      @seek="simulation.seek"
      @update:playing="simulation.playing.value = $event"
      @update:loop="simulation.loop.value = $event"
      @update:speed="simulation.speed.value = $event"
      @update:map-node-sizes="simulation.mapNodeSizes.value = $event"
      @update:map-edge-widths="simulation.mapEdgeWidths.value = $event"
    />
  </div>
</template>
