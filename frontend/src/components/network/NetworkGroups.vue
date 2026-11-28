<script setup lang="ts">
import { ChevronDownIcon, ChevronRightIcon, ExternalLinkIcon } from "@lucide/vue";
import { computed, ref, watch } from "vue";

import type { NetworkGroup } from "@/report/network-scope";

const props = defineProps<{
  groups: NetworkGroup[];
  collapsed: ReadonlySet<string>;
  busy: boolean;
}>();
const emit = defineEmits<{ toggle: [id: string]; reference: [group: NetworkGroup]; reset: [] }>();
const page = ref(0);
const pageSize = 40;
const ordered = computed(() => {
  const branches = new Map<string | null, NetworkGroup[]>();
  const ids = new Set(props.groups.map(({ id }) => id));
  for (const group of props.groups) {
    const parent = group.parent && ids.has(group.parent) ? group.parent : null;
    const siblings = branches.get(parent);
    if (siblings) siblings.push(group);
    else branches.set(parent, [group]);
  }
  const rows: { group: NetworkGroup; depth: number }[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const group of branches.get(parent) ?? []) {
      rows.push({ group, depth });
      add(group.id, depth + 1);
    }
  };
  add(null, 0);
  return rows;
});
const pages = computed(() => Math.ceil(ordered.value.length / pageSize));
const rows = computed(() =>
  ordered.value.slice(page.value * pageSize, (page.value + 1) * pageSize),
);
watch(pages, (count) => (page.value = Math.max(0, Math.min(page.value, count - 1))));
</script>

<template>
  <aside
    class="flex w-60 shrink-0 flex-col border-r border-gray-200 bg-white text-xs max-md:w-44"
    aria-label="Network groups"
    data-testid="network-groups"
  >
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-2 py-1.5"
    >
      <span class="font-medium">Groups</span>
      <button
        v-if="collapsed.size"
        type="button"
        class="rounded px-1 text-link hover:bg-gray-100"
        :disabled="busy"
        @click="emit('reset')"
      >
        Expand all
      </button>
    </div>
    <ul class="min-h-0 flex-1 overflow-auto">
      <li
        v-for="{ group, depth } in rows"
        :key="group.id"
        class="border-b border-gray-100 px-1"
        :style="{ paddingInlineStart: `${0.25 + depth * 0.75}rem` }"
      >
        <button
          v-if="group.count"
          type="button"
          class="flex w-full items-center gap-1 rounded px-1 py-1.5 text-left hover:bg-gray-100"
          :data-group="group.id"
          data-testid="network-group-toggle"
          :aria-expanded="!collapsed.has(group.id)"
          :aria-label="`${group.kind} ${group.label}, ${group.count} objects`"
          :disabled="busy"
          @click="emit('toggle', group.id)"
        >
          <component
            :is="collapsed.has(group.id) ? ChevronRightIcon : ChevronDownIcon"
            class="size-3 shrink-0"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1" :title="`${group.kind} ${group.label}`">{{
            group.label
          }}</span>
          <span class="shrink-0 tabular-nums text-gray-500">{{ group.count }}</span>
        </button>
        <span v-else class="block px-1 pt-1.5 font-medium">{{ group.label }}</span>
        <button
          v-if="group.reference"
          type="button"
          data-testid="network-group-reference"
          class="flex w-full items-center gap-1 rounded px-1 pb-1.5 text-left text-link hover:bg-gray-100"
          :aria-label="`Open referenced model ${group.reference.label}`"
          @click="emit('reference', group)"
        >
          <ExternalLinkIcon class="size-3 shrink-0" aria-hidden="true" />
          <span class="min-w-0 truncate" :title="group.reference.label">{{
            group.reference.label
          }}</span>
        </button>
      </li>
    </ul>
    <div
      v-if="pages > 1"
      class="flex shrink-0 items-center justify-between gap-1 border-t border-gray-200 px-2 py-1"
    >
      <button
        type="button"
        class="rounded px-1 hover:bg-gray-100 disabled:opacity-50"
        :disabled="page === 0"
        @click="page--"
      >
        Previous
      </button>
      <span class="tabular-nums">{{ page + 1 }} / {{ pages }}</span>
      <button
        type="button"
        class="rounded px-1 hover:bg-gray-100 disabled:opacity-50"
        :disabled="page + 1 >= pages"
        @click="page++"
      >
        Next
      </button>
    </div>
  </aside>
</template>
