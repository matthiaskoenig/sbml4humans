<script setup lang="ts">
import { computed } from "vue";
import { sampleLabel } from "@/components/simulation/timecourse";

const props = defineProps<{
  label: string;
  value: number;
  time?: number;
  initial?: boolean;
  compact?: boolean;
}>();
const symbol = computed(() => `${props.label}${props.initial ? "(0)" : ""}`);
const description = computed(() =>
  props.initial
    ? `${symbol.value} = ${props.value} (initialized at t = 0)`
    : props.time === undefined
      ? `${symbol.value} = ${props.value} (fixed for this experiment)`
      : `${symbol.value} = ${props.value} at t = ${props.time}`,
);
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-gray-100 px-1.5 font-mono leading-none text-gray-700 tabular-nums"
    :class="compact ? 'py-0 text-[0.625rem]' : 'py-0.5 text-[0.6875rem]'"
    :title="description"
    data-testid="equation-live-value"
  >
    <span class="max-w-[12ch] truncate">{{ symbol }}</span> =
    <span class="w-[10ch] text-right">{{ sampleLabel(value) }}</span>
  </span>
</template>
