<script setup lang="ts">
import { computed } from "vue";
import { useSimulation } from "@/report/simulation";
const props = defineProps<{ pk: string }>();
const simulation = useSimulation();
const control = computed(() => simulation?.controlsByPk.value.get(props.pk));
const value = computed(() =>
  control.value ? (simulation?.overrides.value[control.value.id] ?? control.value.value ?? 0) : 0,
);
const range = computed(() => {
  const baseline = control.value?.value ?? 0;
  return {
    min: Math.min(0, baseline * 2, value.value),
    max: Math.max(Math.abs(baseline) * 2, baseline === 0 ? 10 : 0, value.value),
    step: Math.abs(baseline) > 0 ? Math.abs(baseline) / 100 : 0.1,
  };
});
function update(event: Event) {
  if (control.value)
    simulation?.setOverride(control.value.id, (event.target as HTMLInputElement).valueAsNumber);
}
</script>
<template>
  <div
    v-if="simulation && control"
    class="flex min-w-44 items-center gap-1"
    :title="
      control.reason ??
      `${control.kind === 'initial' ? 'Initial value' : 'Parameter'} for the next run`
    "
    @click.stop
  >
    <template v-if="control.editable">
      <input
        type="range"
        class="h-4 w-20 min-w-0 accent-link"
        :aria-label="`Adjust ${control.label}`"
        :min="range.min"
        :max="range.max"
        :step="range.step"
        :value="value"
        :data-testid="'simulation-slider'"
        @input="update"
      />
      <input
        type="number"
        step="any"
        class="h-6 w-20 min-w-0 rounded border border-gray-300 bg-white px-1 font-mono text-[11px]"
        :class="{ 'border-amber-500': simulation.overrides.value[control.id] !== undefined }"
        :aria-label="`Simulation ${control.label}`"
        :value="
          control.value === null && simulation.overrides.value[control.id] === undefined
            ? ''
            : value
        "
        placeholder="unspecified"
        data-testid="simulation-input"
        @change="update"
      />
      <span class="text-[10px] text-gray-500">{{
        control.kind === "initial" ? "t₀" : control.unit
      }}</span>
    </template>
    <span v-else class="max-w-44 truncate text-[11px] text-gray-500">{{
      control.reason ?? "Defined by the model"
    }}</span>
  </div>
</template>
