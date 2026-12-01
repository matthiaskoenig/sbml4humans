<script setup lang="ts">
import { ref } from "vue";

import { rememberedModelUrl, rememberModelUrl } from "@/report/sourceUrl";

const emit = defineEmits<{ submit: [url: string] }>();
const url = ref(rememberedModelUrl());

function submit(): void {
  const value = url.value.trim();
  if (!value) return;
  rememberModelUrl(value);
  emit("submit", value);
}
</script>

<template>
  <form class="flex gap-2" @submit.prevent="submit">
    <input
      v-model="url"
      type="url"
      autocomplete="off"
      :spellcheck="false"
      required
      aria-label="Model URL"
      placeholder="https://example.org/model.xml"
      class="min-w-0 flex-1 rounded border border-gray-300 px-3 py-1.5 text-sm focus:border-link focus:outline-none"
      data-testid="url-input"
    />
    <button
      type="submit"
      class="rounded bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700"
      data-testid="url-submit"
    >
      Load
    </button>
  </form>
</template>
