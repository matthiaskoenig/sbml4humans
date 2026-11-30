<script setup lang="ts">
import { ArrowUpRightIcon } from "@lucide/vue";
import logo from "@/assets/logo.png";
import ExamplePackages from "@/components/examples/ExamplePackages.vue";

defineProps<{
  model: {
    id: string;
    title: string;
    exposureUrl: string;
    sourceUrl: string;
    version: string;
    warnings: string[];
  };
}>();
</script>

<template>
  <article
    class="flex h-full min-w-0 flex-col gap-2 rounded-lg border border-gray-200 bg-white p-3.5 hover:border-gray-400"
    :data-physiome="model.id"
    data-testid="physiome-card"
  >
    <h3 class="text-sm leading-5 font-semibold wrap-anywhere text-gray-900">{{ model.title }}</h3>
    <ExamplePackages :packages="[]" format="CellML" />
    <p class="text-xs text-gray-500">
      Physiome {{ model.id }} · CellML {{ model.version
      }}<span v-if="model.warnings.length">
        · {{ model.warnings.length }} conversion
        {{ model.warnings.length === 1 ? "warning" : "warnings" }}</span
      >
    </p>
    <div class="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <a
        :href="model.exposureUrl"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-0.5 text-gray-600 hover:text-link hover:underline"
        >Source &amp; citation <ArrowUpRightIcon class="size-3" aria-hidden="true"
      /></a>
      <RouterLink
        :to="{ name: 'report', query: { url: model.sourceUrl } }"
        class="ml-auto inline-flex items-center gap-1.5 rounded border border-gray-300 px-2 py-1 font-medium text-gray-800 hover:border-gray-500 hover:bg-gray-100"
        data-testid="physiome-open"
        ><img :src="logo" alt="" class="size-4 shrink-0" aria-hidden="true" />Open model</RouterLink
      >
    </div>
  </article>
</template>
