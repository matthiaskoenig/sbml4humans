<script setup lang="ts">
import type { AppError } from "@/errors";

defineProps<{ error: AppError }>();
</script>

<template>
  <div
    class="m-4 rounded border border-red-200 bg-red-50 p-4 text-sm"
    data-testid="error-state"
    role="alert"
  >
    <p class="font-medium text-red-800" data-testid="error-message">{{ error.message }}</p>
  </div>
</template>
