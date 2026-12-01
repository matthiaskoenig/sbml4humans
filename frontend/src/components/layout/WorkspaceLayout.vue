<script setup lang="ts">
import SplitPane from "@/components/layout/SplitPane.vue";

type Panel = "network" | "details" | "tables" | "equations";
defineProps<{
  collapsed: Record<Panel, boolean> & { simulation?: boolean };
  simulation?: boolean;
}>();

const height = Math.max(300, window.innerHeight - 76);
const lowerHeight = Math.round(height * 0.42);
const detailsWidth = Math.min(480, Math.max(280, Math.round(window.innerWidth * 0.28)));
const equationsWidth = Math.min(520, Math.max(280, Math.round(window.innerWidth * 0.28)));
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1" data-testid="workspace-layout">
    <SplitPane
      direction="horizontal"
      storage-key="workspace-details-column-width"
      :initial="detailsWidth"
      :min="200"
      sized-pane="first"
      :collapsed="collapsed.details && (!simulation || collapsed.simulation)"
      :collapsed-size="40"
      handle-name="detailsWidth"
      handle-label="Resize Details and Network widths"
    >
      <template #first>
        <SplitPane
          v-if="simulation"
          direction="vertical"
          storage-key="workspace-details-simulation-height"
          :initial="Math.round(height * 0.6)"
          :min="150"
          :sized-pane="collapsed.details ? 'first' : 'second'"
          :collapsed="collapsed.details || collapsed.simulation"
          :collapsed-size="28"
          handle-name="simulationHeight"
          handle-label="Resize Details and Simulation heights"
        >
          <template #first><slot name="details" /></template>
          <template #second><slot name="simulation" /></template>
        </SplitPane>
        <slot v-else name="details" />
      </template>
      <template #second>
        <SplitPane
          direction="horizontal"
          storage-key="workspace-equations-column-width"
          :initial="equationsWidth"
          :min="240"
          sized-pane="second"
          :collapsed="collapsed.equations"
          :collapsed-size="40"
          handle-name="columnsWidth"
          handle-label="Resize Network and Equations widths"
        >
          <template #first>
            <SplitPane
              direction="vertical"
              storage-key="workspace-tables-height"
              :initial="lowerHeight"
              :min="140"
              :sized-pane="collapsed.network ? 'first' : 'second'"
              :collapsed="collapsed.network || collapsed.tables"
              :collapsed-size="28"
              handle-name="tablesHeight"
              handle-label="Resize Network and Tables heights"
            >
              <template #first><slot name="network" /></template>
              <template #second><slot name="tables" /></template>
            </SplitPane>
          </template>
          <template #second><slot name="equations" /></template>
        </SplitPane>
      </template>
    </SplitPane>
  </div>
</template>
