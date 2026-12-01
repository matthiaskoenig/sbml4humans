<script setup lang="ts">
import { applicationFilesFailed, reloadApplication } from "@/deployment";
import { startupError } from "@/startup";
import ErrorState from "@/components/layout/ErrorState.vue";
</script>

<template>
  <div class="flex h-full flex-col">
    <div
      v-if="applicationFilesFailed"
      role="status"
      class="flex shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-gray-50 px-3 py-2 text-sm"
      data-testid="application-files-failed"
    >
      <p>
        Some application files could not be loaded. Reload to try again. Local files and pasted
        models may need to be reopened.
      </p>
      <button
        type="button"
        class="shrink-0 rounded border border-gray-300 px-2 py-1 text-link hover:bg-gray-100"
        data-testid="application-reload"
        @click="reloadApplication"
      >
        Reload app
      </button>
    </div>
    <ErrorState v-if="startupError" :error="startupError" />
    <RouterView v-else />
  </div>
</template>
