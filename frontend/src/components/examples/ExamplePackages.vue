<script setup lang="ts">
defineProps<{ packages: string[] | null; format?: "OMEX" | "SBML" | "CellML" }>();
</script>

<template>
  <ul class="flex flex-wrap items-center gap-1 text-xs" aria-label="Model format and SBML packages">
    <li v-if="format" class="rounded bg-gray-100 px-1.5 py-0.5 text-gray-700">{{ format }}</li>
    <li
      v-for="pkg in packages ?? []"
      :key="pkg"
      class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-gray-700"
    >
      {{ pkg }}
    </li>
    <li
      v-if="packages?.length === 0 && format !== 'CellML'"
      class="rounded bg-gray-100 px-1.5 py-0.5 text-gray-700"
    >
      Core only
    </li>
    <li v-if="packages === null" class="text-gray-500">Packages unknown</li>
  </ul>
</template>
