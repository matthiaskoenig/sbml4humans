<script setup lang="ts">
import { PaletteIcon, RotateCcwIcon } from "@lucide/vue";
import { computed, ref, useId } from "vue";

import { graphData, type GraphColumn } from "@/report/network-data";
import {
  type ColorMapping,
  type MappingChannel,
  type MappingPalette,
  type SizeMapping,
} from "@/report/network-mappings";
import { emptyNetworkMappings, useNetworkWorkspace } from "@/report/network-workspace";

const workspace = useNetworkWorkspace();
const id = useId();
const open = ref(false);
const data = computed(() =>
  workspace?.projection.value ? graphData(workspace.projection.value) : null,
);
const channels: { id: MappingChannel; label: string; nodes: boolean; colors: boolean }[] = [
  { id: "nodeColor", label: "Node color", nodes: true, colors: true },
  { id: "nodeSize", label: "Node size", nodes: true, colors: false },
  { id: "edgeColor", label: "Edge color", nodes: false, colors: true },
  { id: "edgeWidth", label: "Edge width", nodes: false, colors: false },
];
const activeCount = computed(() =>
  workspace ? Object.values(workspace.mappings.value).filter(Boolean).length : 0,
);
const legends = computed(() => workspace?.legends.value ?? []);
const mapping = (channel: MappingChannel) => workspace?.mappings.value[channel] ?? null;
function columns(channel: MappingChannel): GraphColumn[] {
  const nodes = channel === "nodeColor" || channel === "nodeSize";
  const colors = channel === "nodeColor" || channel === "edgeColor";
  const all = nodes ? data.value?.nodeColumns : data.value?.edgeColumns;
  return (all ?? []).filter((column) => colors || column.numeric);
}
function choose(channel: MappingChannel, event: Event): void {
  if (!workspace) return;
  const column = (event.target as HTMLSelectElement).value;
  if (!column) {
    workspace.mappings.value[channel] = null;
    return;
  }
  if (channel === "nodeColor" || channel === "edgeColor") {
    workspace.mappings.value[channel] = {
      column,
      mode: columns(channel).find((item) => item.id === column)?.numeric
        ? "continuous"
        : "categorical",
      palette: "viridis",
    };
  } else
    workspace.mappings.value[channel] = {
      column,
      min: channel === "nodeSize" ? 12 : 0.75,
      max: channel === "nodeSize" ? 42 : 5,
    };
}
function setPalette(channel: MappingChannel, event: Event): void {
  const value = mapping(channel);
  if (!value || !("mode" in value)) return;
  value.palette = (event.target as HTMLSelectElement).value as MappingPalette;
}
function setMode(channel: MappingChannel, event: Event): void {
  const value = mapping(channel);
  if (!value || !("mode" in value)) return;
  value.mode = (event.target as HTMLSelectElement).value as ColorMapping["mode"];
}
function setRange(channel: MappingChannel, end: "min" | "max", event: Event): void {
  const value = mapping(channel);
  if (!value || !("min" in value)) return;
  const input = event.target as HTMLInputElement,
    number = input.valueAsNumber;
  if (!Number.isFinite(number)) {
    input.value = String(value[end]);
    return;
  }
  const min = channel === "nodeSize" ? 6 : 0.5,
    max = channel === "nodeSize" ? 96 : 12;
  value[end] = Math.min(max, Math.max(min, number));
  if (value.min > value.max) value[end === "min" ? "max" : "min"] = value[end];
}
function colorMapping(channel: MappingChannel): ColorMapping | null {
  const value = mapping(channel);
  return value && "mode" in value ? value : null;
}
function sizeMapping(channel: MappingChannel): SizeMapping | null {
  const value = mapping(channel);
  return value && "min" in value ? value : null;
}
function format(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 }).format(value);
}
const name = (channel: MappingChannel) => channels.find((entry) => entry.id === channel)!.label;
function reset(): void {
  if (workspace) workspace.mappings.value = emptyNetworkMappings();
}
</script>

<template>
  <div v-if="workspace" class="inline-flex min-w-0 items-center text-xs">
    <button
      type="button"
      :popovertarget="id"
      :aria-label="activeCount ? `Visual mappings (${activeCount} active)` : 'Visual mappings'"
      :title="
        activeCount ? `${activeCount} active visual mappings` : 'Map table values to network styles'
      "
      class="inline-flex min-h-6 items-center gap-1 rounded border border-gray-300 bg-white px-1.5 hover:bg-gray-100"
      :class="activeCount ? 'text-link' : 'text-gray-700'"
      data-testid="network-mappings-toggle"
    >
      <PaletteIcon class="size-3.5" aria-hidden="true" /><span
        v-if="activeCount"
        class="tabular-nums"
        >{{ activeCount }}</span
      >
    </button>
    <div
      :id="id"
      popover="auto"
      class="network-mappings-panel w-80 max-w-[calc(100vw-1rem)] rounded border border-gray-300 bg-white p-2.5 text-xs text-gray-900 shadow-lg"
      aria-label="Visual mappings"
      data-testid="network-mappings-panel"
      @toggle="open = $event.newState === 'open'"
    >
      <template v-if="open">
        <div class="mb-2 flex items-center justify-between gap-2">
          <h3 class="font-semibold">Visual mappings</h3>
          <button
            type="button"
            class="inline-flex min-h-6 items-center gap-1 text-gray-500 hover:text-gray-900 disabled:opacity-50"
            :disabled="!activeCount"
            data-testid="network-mappings-reset"
            @click="reset"
          >
            <RotateCcwIcon class="size-3" aria-hidden="true" />Reset
          </button>
        </div>
        <p v-if="workspace.loading.value" role="status" class="mb-2 text-gray-500">
          Preparing network data…
        </p>
        <div
          v-for="channel in channels"
          :key="channel.id"
          class="border-t border-gray-200 py-2 first:border-t-0"
        >
          <label class="flex items-center justify-between gap-2">
            <span class="shrink-0 font-medium">{{ channel.label }}</span>
            <select
              :value="mapping(channel.id)?.column ?? ''"
              class="min-h-6 min-w-0 max-w-48 rounded border border-gray-300 bg-white px-1 text-xs"
              :aria-label="`${channel.label} column`"
              :data-testid="`mapping-${channel.id}`"
              @change="choose(channel.id, $event)"
            >
              <option value="">SBML style</option>
              <option
                v-if="
                  mapping(channel.id) &&
                  !columns(channel.id).some((column) => column.id === mapping(channel.id)?.column)
                "
                :value="mapping(channel.id)!.column"
              >
                {{ mapping(channel.id)!.column }} (unavailable)
              </option>
              <option v-for="column in columns(channel.id)" :key="column.id" :value="column.id">
                {{ column.label }}
              </option>
            </select>
          </label>
          <div
            v-if="colorMapping(channel.id)"
            class="mt-1 flex flex-wrap items-center justify-end gap-1.5"
          >
            <select
              :value="colorMapping(channel.id)!.mode"
              :aria-label="`${channel.label} mapping`"
              class="min-h-6 rounded border border-gray-300 bg-white px-1"
              @change="setMode(channel.id, $event)"
            >
              <option value="categorical">Categories</option>
              <option
                v-if="
                  columns(channel.id).find((column) => column.id === mapping(channel.id)?.column)
                    ?.numeric
                "
                value="continuous"
              >
                Numeric scale
              </option>
            </select>
            <select
              v-if="colorMapping(channel.id)!.mode === 'continuous'"
              :value="colorMapping(channel.id)!.palette"
              :aria-label="`${channel.label} palette`"
              class="min-h-6 rounded border border-gray-300 bg-white px-1"
              @change="setPalette(channel.id, $event)"
            >
              <option value="viridis">Viridis</option>
              <option value="diverging">Blue–red, zero centered</option>
            </select>
          </div>
          <div
            v-if="sizeMapping(channel.id)"
            class="mt-1 flex items-center justify-end gap-1.5 text-gray-500"
          >
            <span>Pixels</span>
            <input
              v-for="end in ['min', 'max'] as const"
              :key="end"
              type="number"
              :value="sizeMapping(channel.id)![end]"
              :min="channel.nodes ? 6 : 0.5"
              :max="channel.nodes ? 96 : 12"
              :step="channel.nodes ? 1 : 0.25"
              :aria-label="`${channel.label} ${end === 'min' ? 'minimum' : 'maximum'}`"
              class="min-h-6 w-14 rounded border border-gray-300 bg-white px-1 text-gray-900 tabular-nums"
              @change="setRange(channel.id, end, $event)"
            />
          </div>
        </div>
        <div
          v-if="legends.length"
          class="space-y-2 border-t border-gray-200 pt-2"
          data-testid="network-mapping-legends"
          aria-live="polite"
        >
          <div
            v-for="legend in legends"
            :key="legend.channel"
            :data-channel="legend.channel"
            data-testid="network-mapping-legend"
          >
            <p class="font-medium">{{ name(legend.channel) }} · {{ legend.label }}</p>
            <p v-if="legend.unavailable" class="text-amber-800">
              No usable values in this network. SBML style retained.
            </p>
            <template v-else-if="legend.domain">
              <div
                v-if="legend.palette"
                class="my-1 h-2 rounded-sm"
                :style="{
                  background:
                    legend.palette === 'viridis'
                      ? 'linear-gradient(to right,#440154,#3b528b,#21918c,#5ec962,#fde725)'
                      : 'linear-gradient(to right,#3b7eb7,#a2c6df,#e5e7eb,#e5a589,#c65e5e)',
                }"
              />
              <div class="flex justify-between gap-2 tabular-nums">
                <span>{{ format(legend.domain[0]) }}</span><span>{{
                  format(legend.domain[1])
                }}</span>
              </div>
              <p v-if="legend.range" class="text-gray-500">
                {{ legend.range[0] }}–{{ legend.range[1] }} px
              </p>
            </template>
            <ul v-else class="flex flex-wrap gap-x-3 gap-y-0.5">
              <li
                v-for="item in legend.items"
                :key="item.label"
                class="inline-flex min-w-0 max-w-full items-center gap-1"
              >
                <span
                  class="size-2 shrink-0 rounded-sm"
                  :style="{ backgroundColor: item.color }"
                /><span class="truncate" :title="item.label">{{ item.label }}</span>
              </li>
              <li
                v-if="legend.totalCategories && legend.totalCategories > 12"
                class="text-gray-500"
              >
                {{ legend.totalCategories - 12 }} more categories
              </li>
            </ul>
            <p v-if="legend.missing" class="text-gray-500">
              {{ legend.missing }} missing · SBML style retained
            </p>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.network-mappings-panel {
  margin: auto;
  max-height: min(38rem, calc(100dvh - 2rem));
  overflow-y: auto;
}
</style>
