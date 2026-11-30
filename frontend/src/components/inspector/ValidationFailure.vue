<script setup lang="ts">
import type { AppError } from "@/errors";

/** A browser validation failure, displayed beside the document. */
defineProps<{ error: AppError; compact?: boolean }>();
</script>

<template>
  <section :class="{ 'mb-3': !compact }" data-testid="validation-failure">
    <div
      class="rounded border border-gray-300 bg-gray-50 px-2 text-gray-700"
      :class="compact ? 'py-1 text-[13px] leading-4' : 'py-1.5 text-sm'"
    >
      <p data-testid="validation-failure-message">
        The validation failed: <span class="break-words">{{ error.message }}</span>
      </p>
    </div>
  </section>
</template>
