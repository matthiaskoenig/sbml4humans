<script setup lang="ts">
import { FunnelIcon, LoaderCircleIcon, SearchIcon, XIcon } from "@lucide/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from "vue-router";

import TypeMark from "@/components/misc/TypeMark.vue";
import type { SearchHit } from "@/report/global-search";
import { createReportSearch, useReportSearch } from "@/report/search-state";
import type { ReportIndex } from "@/report/index";
import type { ValidationIndex } from "@/report/validationIndex";
import { useReportView } from "@/report/view";
import { parseReportSearch, searchQueryKey } from "@/report/search-query";

const props = defineProps<{
  index?: ReportIndex | null;
  validation?: ValidationIndex | null;
  autofocus?: boolean;
}>();
const emit = defineEmits<{ select: [hit: SearchHit] }>();
const view = useReportView();
const route = useRoute();
const router = useRouter();
const text = ref(view.state.value.q);
const root = ref<HTMLElement | null>(null);
const input = ref<HTMLInputElement | null>(null);
const opened = ref(false);
const active = ref(0);
const navigating = ref(false);
const filtering = computed(() => view.state.value.filter === true);
const query = computed(() => view.state.value.q);
const scopes = computed(() => parseReportSearch(text.value).scopes);
const scopeLabels = { type: "Type", compartment: "Compartment", model: "Model" } as const;
const shared =
  useReportSearch() ??
  createReportSearch(
    computed(() => props.index),
    query,
    filtering,
    computed(() => (props.validation ? [props.validation] : [])),
  );
const resultQuery = shared.resultQuery;
const searching = computed(
  () => shared.pending.value || searchQueryKey(query.value) !== searchQueryKey(text.value),
);
const results = computed(() =>
  resultQuery.value === searchQueryKey(text.value) ? shared.results.value : { hits: [], total: 0 },
);
let timer: ReturnType<typeof setTimeout> | undefined;

watch(
  () => view.state.value.q,
  (q) => {
    if (q !== text.value) text.value = q;
  },
);
watch(
  text,
  (value) => {
    clearTimeout(timer);
    navigating.value = false;
    active.value = 0;
    if (value.trim()) opened.value = true;
    else opened.value = false;
    timer = setTimeout(() => void view.setSearch(value), 150);
  },
  { flush: "sync" },
);
watch(shared.results, () => {
  active.value = 0;
});

async function toggleFilter(): Promise<void> {
  clearTimeout(timer);
  await view.setFilter(!filtering.value, text.value);
  input.value?.focus();
  opened.value = false;
}
function clearSearch(): void {
  text.value = "";
  clearTimeout(timer);
  void view.setSearch("");
  input.value?.focus();
}

async function choose(hit: SearchHit): Promise<void> {
  if (searching.value || resultQuery.value !== searchQueryKey(text.value)) return;
  opened.value = false;
  clearTimeout(timer);
  const target = hit.entry === props.index?.location ? props.index : props.index?.entry(hit.entry);
  const failure = await router.push({
    path: route.path,
    query: {
      ...route.query,
      pk: hit.pk,
      q: filtering.value ? text.value || undefined : undefined,
      types: filtering.value ? route.query.types : undefined,
      help: undefined,
      entry: hit.entry === props.index?.location ? route.query.entry : (hit.entry ?? undefined),
      model: hit.model === target?.mainModel?.id ? undefined : (hit.model ?? undefined),
      code: hit.kind === "equation" ? undefined : route.query.code,
      view:
        hit.kind === "equation" && route.query.view !== "equations" ? undefined : route.query.view,
    },
  });
  if (failure && !isNavigationFailure(failure, NavigationFailureType.duplicated)) return;
  emit("select", hit);
  opened.value = false;
  input.value?.focus();
}
async function onKeydown(event: KeyboardEvent): Promise<void> {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (opened.value) opened.value = false;
    else clearSearch();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    opened.value = true;
    navigating.value = true;
    const count = results.value.hits.length;
    if (!count) return;
    active.value = (active.value + (event.key === "ArrowDown" ? 1 : -1) + count) % count;
    await nextTick();
    document
      .getElementById(`global-search-hit-${active.value}`)
      ?.scrollIntoView?.({ block: "nearest" });
  } else if (event.key === "Enter" && filtering.value && !navigating.value) {
    event.preventDefault();
    clearTimeout(timer);
    await view.setSearch(text.value);
    opened.value = false;
  } else if (event.key === "Enter" && opened.value && results.value.hits[active.value]) {
    event.preventDefault();
    await choose(results.value.hits[active.value]!);
  }
}
function onOutside(event: PointerEvent): void {
  if (!root.value?.contains(event.target as Node)) opened.value = false;
}
function shortcut(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    input.value?.focus();
    input.value?.select();
    opened.value = !!text.value.trim();
  }
}
onMounted(async () => {
  document.addEventListener("pointerdown", onOutside);
  document.addEventListener("keydown", shortcut);
  await nextTick();
  if (props.autofocus && document.activeElement === document.body)
    input.value?.focus({ preventScroll: true });
});
watch(
  () => props.autofocus,
  async (enabled, previous) => {
    if (enabled && !previous) {
      await nextTick();
      input.value?.focus({ preventScroll: true });
    }
  },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  document.removeEventListener("pointerdown", onOutside);
  document.removeEventListener("keydown", shortcut);
});
</script>

<template>
  <div
    ref="root"
    class="global-search relative md:w-80"
    @focusout="
      (event) => {
        if (!root?.contains(event.relatedTarget as Node)) opened = false;
      }
    "
  >
    <div class="flex min-w-0 items-stretch gap-1">
      <div class="relative min-w-0 flex-1">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-gray-400"
          aria-hidden="true"
        />
        <input
          ref="input"
          v-model="text"
          type="search"
          role="combobox"
          aria-label="Search all model content"
          aria-autocomplete="list"
          :aria-controls="opened && index && text.trim() ? 'global-search-results' : undefined"
          :aria-describedby="scopes.length ? 'search-scopes' : undefined"
          :aria-expanded="opened && !!index && !!text.trim()"
          :aria-activedescendant="
            opened && index && text.trim() && !searching && results.hits.length
              ? `global-search-hit-${active}`
              : undefined
          "
          aria-keyshortcuts="Control+k Meta+k"
          class="w-full min-w-0 rounded border border-gray-300 bg-white py-1 pr-7 pl-7 text-sm focus:border-link focus:outline-none"
          data-testid="search-input"
          @keydown="onKeydown"
          @focus="opened = !!text.trim()"
          @click="opened = !!text.trim()"
        />
        <button
          v-if="text"
          type="button"
          class="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-gray-500 hover:bg-gray-100"
          aria-label="Clear search"
          data-testid="search-clear"
          @click="clearSearch"
        >
          <XIcon class="size-3" aria-hidden="true" />
        </button>
      </div>
      <button
        v-if="index"
        type="button"
        class="inline-flex shrink-0 items-center justify-center gap-1 rounded border border-gray-300 px-2 text-xs whitespace-nowrap hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-link"
        :class="filtering ? 'bg-selected font-medium text-link' : 'text-gray-500'"
        :aria-pressed="filtering"
        :aria-busy="filtering && shared.pending.value"
        :title="filtering ? 'Turn off view filtering' : 'Filter all views'"
        aria-label="Filter all views"
        data-testid="search-filter-toggle"
        @click="toggleFilter"
      >
        <LoaderCircleIcon
          v-if="filtering && shared.pending.value"
          class="size-3.5 animate-spin"
          aria-hidden="true"
        />
        <FunnelIcon v-else class="size-3.5" aria-hidden="true" />
        <span v-if="filtering">Filter on</span>
      </button>
    </div>
    <ul
      v-if="scopes.length"
      id="search-scopes"
      class="mt-1 flex min-w-0 gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:thin]"
      aria-label="Search scopes"
      data-testid="search-scopes"
    >
      <li
        v-for="({ kind, value }, position) in scopes"
        :key="position"
        :title="`${scopeLabels[kind]} ${value}`"
        class="max-w-40 shrink-0 truncate rounded bg-gray-100 px-1.5 text-xs text-gray-700"
      >
        <span class="text-gray-500">{{ scopeLabels[kind] }}</span> {{ value }}
      </li>
    </ul>
    <div
      v-if="opened && index && text.trim()"
      class="global-search-popup absolute top-full left-0 z-50 mt-1 overflow-hidden rounded border border-gray-300 bg-white shadow-xl max-lg:max-w-full"
      data-testid="global-search-results"
    >
      <div
        class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 text-xs text-gray-500"
        role="status"
        aria-live="polite"
      >
        <span
          >{{
            shared.error.value
              ? "Search could not finish."
              : searching
                ? filtering
                  ? "Filtering all views…"
                  : "Searching all model content…"
                : `${results.total} matches`
          }}<template v-if="!searching && results.total > results.hits.length">
            · showing {{ results.hits.length }}</template
          ></span
        ><span class="shrink-0">Esc to close</span>
      </div>
      <ul
        id="global-search-results"
        role="listbox"
        aria-label="Model search results"
        :aria-busy="searching"
        class="max-h-96 overflow-y-auto p-1"
      >
        <li v-for="(hit, position) in results.hits" :key="hit.key" role="presentation">
          <button
            :id="`global-search-hit-${position}`"
            type="button"
            role="option"
            :aria-selected="position === active"
            tabindex="-1"
            :disabled="searching"
            class="flex w-full min-w-0 items-start gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-gray-100"
            :class="position === active ? 'bg-selected' : ''"
            data-testid="global-search-result"
            :data-pk="hit.pk"
            :data-kind="hit.kind"
            :data-entry="hit.entry"
            @pointermove="active = position"
            @mousedown.prevent
            @click="choose(hit)"
          >
            <TypeMark v-if="hit.type" :type="hit.type" />
            <span class="min-w-0 flex-1"
              ><span class="flex min-w-0 items-center gap-2"
                ><span class="truncate font-mono font-semibold text-gray-900">{{ hit.label }}</span
                ><span class="ml-auto shrink-0 text-gray-500">{{
                  hit.kind === "element" ? hit.type : hit.kind
                }}</span></span
              ><span class="mt-0.5 flex min-w-0 items-baseline gap-1.5 text-gray-500"
                ><span
                  class="shrink-0 font-medium text-gray-700"
                  data-testid="global-search-reason"
                  >{{ hit.reason }}</span
                ><span v-if="hit.detail" class="min-w-0 truncate">{{ hit.detail }}</span></span
              ><span
                v-if="hit.entry && hit.entry !== index.location"
                class="block truncate text-gray-400"
                >{{ hit.entry }}</span
              ></span
            >
          </button>
        </li>
        <li
          v-if="!searching && !results.hits.length"
          role="presentation"
          class="px-2 py-4 text-center text-xs text-gray-500"
        >
          No matches. Try an identifier, attribute, formula, or annotation.
        </li>
      </ul>
    </div>
  </div>
</template>
