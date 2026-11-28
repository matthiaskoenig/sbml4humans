<script setup lang="ts">
import { CircleCheckIcon, CircleXIcon } from "@lucide/vue";

import MissingValue from "@/components/misc/MissingValue.vue";

// A boolean of the report has three states: true, false and an attribute the file does not set.
// Circled check and cross distinguish values by shape as well as color. False is neutral, not
// an error. Both icons have accessible text equivalents.
defineProps<{ value: boolean | null | undefined }>();
</script>

<template>
  <CircleCheckIcon
    v-if="value === true"
    class="inline-block size-4 align-[-3px] text-[var(--boolean-true)]"
    role="img"
    aria-label="true"
  />
  <CircleXIcon
    v-else-if="value === false"
    class="inline-block size-4 align-[-3px] text-gray-500"
    role="img"
    aria-label="false"
  />
  <MissingValue v-else />
</template>
