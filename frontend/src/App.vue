<script setup lang="ts">
import { startupError } from "@/startup";
import ErrorState from "@/components/layout/ErrorState.vue";
</script>

<template>
  <div class="flex h-full flex-col">
    <ErrorState v-if="startupError" :error="startupError" />
    <RouterView v-else />
  </div>
</template>
