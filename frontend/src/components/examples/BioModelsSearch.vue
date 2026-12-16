<script setup lang="ts">
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpRightIcon, SearchIcon } from "@lucide/vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { useRouter } from "vue-router";

import { getBioModelsModel, searchBioModels } from "@/api/client";
import { bioModelsCatalog } from "@/api/biomodelsCatalog";
import { toAppError } from "@/errors";
import type {
  BioModelsCuration,
  BioModelsDetail,
  BioModelsFile,
  BioModelsResults,
} from "@/api/types";
import SelectInput from "@/components/input/SelectInput.vue";
import logo from "@/assets/logo.png";

const props = defineProps<{ query: string }>();
const router = useRouter();
const choices: { label: string; value: BioModelsCuration }[] = [
  { label: "All BioModels", value: "all" },
  { label: "Curated", value: "curated" },
  { label: "Non-curated", value: "non-curated" },
];
const curation = ref<BioModelsCuration>("curated");
const approach = ref("ode");
const approaches = [
  { label: "ODE models", value: "ode" },
  { label: "All approaches", value: "all" },
];
const query = computed(() => props.query.trim());
const identifier = computed(() =>
  /^(?:BIOMD|MODEL)\d{10}$/i.test(query.value) ? query.value.toUpperCase() : null,
);
const result = shallowRef<BioModelsResults | null>(null);
const detail = shallowRef<BioModelsDetail | null>(null);
const previewId = ref<string | null>(null);
const searchError = ref("");
const detailError = ref("");
const searching = ref(false);
const inspecting = ref(false);
const requestedOffset = ref(0);
const preview = useTemplateRef<HTMLElement>("preview");
let searchRequest: AbortController | undefined;
let detailRequest: AbortController | undefined;

const busy = computed(() => searching.value || inspecting.value);
const pageEnd = computed(() =>
  result.value ? Math.min(result.value.offset + result.value.pageSize, result.value.total) : 0,
);

function clearPreview(): void {
  detailRequest?.abort();
  detailRequest = undefined;
  detail.value = null;
  previewId.value = null;
  detailError.value = "";
  inspecting.value = false;
}

function reset(): void {
  searchRequest?.abort();
  searchRequest = undefined;
  result.value = null;
  searchError.value = "";
  searching.value = false;
  clearPreview();
}

watch([query, curation, approach], reset);
onBeforeUnmount(reset);
onMounted(() => {
  if (!query.value) void submit();
});

function reportRoute(file: BioModelsFile) {
  return { name: "report", query: { url: file.url } };
}

async function inspect(id: string, open = false): Promise<void> {
  clearPreview();
  previewId.value = id;
  inspecting.value = true;
  const controller = new AbortController();
  detailRequest = controller;
  try {
    const local =
      result.value?.catalog || identifier.value
        ? (await bioModelsCatalog()).models.find((model) => model.id === id)
        : undefined;
    const next = local ?? (await getBioModelsModel(id, controller.signal));
    if (controller.signal.aborted) return;
    detail.value = next;
    const file = next.files[0];
    if (open && file) void router.push(reportRoute(file));
    else {
      await nextTick();
      if (!controller.signal.aborted) preview.value?.scrollIntoView?.({ block: "nearest" });
    }
  } catch (error) {
    if (!controller.signal.aborted) detailError.value = toAppError(error).message;
  } finally {
    if (detailRequest === controller) {
      detailRequest = undefined;
      inspecting.value = false;
    }
  }
}

async function submit(offset = 0): Promise<void> {
  reset();
  requestedOffset.value = offset;
  if (identifier.value) {
    await inspect(identifier.value, true);
    return;
  }
  searching.value = true;
  const controller = new AbortController();
  searchRequest = controller;
  try {
    const next = await searchBioModels(query.value, curation.value, offset, {
      signal: controller.signal,
      odeOnly: approach.value === "ode",
    });
    if (!controller.signal.aborted) result.value = next;
  } catch (error) {
    if (!controller.signal.aborted) searchError.value = toAppError(error).message;
  } finally {
    if (searchRequest === controller) {
      searchRequest = undefined;
      searching.value = false;
    }
  }
}

function togglePreview(id: string): void {
  if (previewId.value === id) clearPreview();
  else void inspect(id);
}

defineExpose({ submit });
</script>

<template>
  <section
    class="mt-3 rounded-lg border border-gray-200 bg-white p-2.5"
    aria-labelledby="biomodels-search-heading"
    data-testid="biomodels-search"
  >
    <div class="flex min-w-0 flex-wrap items-center gap-2">
      <h2 id="biomodels-search-heading" class="mr-auto text-sm font-semibold">BioModels search</h2>
      <SelectInput
        v-model="approach"
        :options="approaches"
        :disabled="!!identifier"
        aria-label="BioModels modelling approach"
        data-testid="biomodels-approach"
      />
      <SelectInput
        v-model="curation"
        :options="choices"
        :disabled="!!identifier"
        aria-label="BioModels curation"
        data-testid="biomodels-curation"
      />
      <button
        type="button"
        class="inline-flex min-h-7 items-center gap-1 rounded border border-gray-300 px-2 text-xs font-medium text-link hover:bg-gray-100 disabled:opacity-50"
        :disabled="busy"
        data-testid="biomodels-submit"
        @click="submit()"
      >
        <img v-if="identifier" :src="logo" alt="" class="size-4 shrink-0" aria-hidden="true" />
        <SearchIcon v-else class="size-3.5" aria-hidden="true" />
        {{ identifier ? "Open model ID" : query ? "Search BioModels" : "Browse BioModels" }}
      </button>
    </div>

    <div v-if="searching" class="mt-2 text-xs text-gray-600" role="status">
      Searching BioModels…
    </div>
    <div
      v-else-if="searchError"
      class="mt-2 flex flex-wrap items-center gap-2 text-xs"
      role="status"
    >
      <span>{{ searchError }}</span>
      <button type="button" class="text-link hover:underline" @click="submit(requestedOffset)">
        Retry
      </button>
      <a
        class="text-link hover:underline"
        href="https://www.biomodels.org/"
        target="_blank"
        rel="noopener"
        >BioModels website</a
      >
    </div>
    <p v-else-if="result?.total === 0" class="mt-2 text-xs text-gray-600" role="status">
      No public BioModels entries match this search.
    </p>
    <template v-else-if="result">
      <p v-if="result.catalog" class="mt-2 text-xs text-gray-600">
        Curated ODE catalog. SBML models open without contacting BioModels.
      </p>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
        <p role="status" data-testid="biomodels-result-count">
          {{ result.offset + 1 }}–{{ pageEnd }} of {{ result.total.toLocaleString() }} public models
        </p>
        <div class="flex items-center gap-1">
          <button
            type="button"
            :disabled="result.offset === 0"
            class="inline-grid size-6 place-items-center rounded border border-gray-200 hover:bg-gray-100 disabled:opacity-50"
            aria-label="Previous BioModels page"
            @click="submit(Math.max(0, result.offset - result.pageSize))"
          >
            <ArrowLeftIcon class="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            :disabled="pageEnd >= result.total"
            class="inline-grid size-6 place-items-center rounded border border-gray-200 hover:bg-gray-100 disabled:opacity-50"
            aria-label="Next BioModels page"
            @click="submit(result.offset + result.pageSize)"
          >
            <ArrowRightIcon class="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
      <ul class="mt-1 divide-y divide-gray-200 text-xs" aria-label="BioModels results">
        <li
          v-for="model in result.models"
          :key="model.id"
          class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 py-1"
        >
          <div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <button
              type="button"
              :aria-expanded="previewId === model.id"
              :aria-controls="previewId === model.id ? 'biomodels-preview' : undefined"
              class="min-h-6 text-left font-medium break-words text-link hover:underline"
              data-testid="biomodels-result"
              @click="togglePreview(model.id)"
            >
              {{ model.name }}
            </button>
            <span class="font-mono text-gray-600">{{ model.id }}</span>
            <span v-if="model.format" class="text-gray-500">{{ model.format }}</span>
          </div>
          <a
            :href="model.url"
            :aria-label="`View ${model.id} on BioModels`"
            target="_blank"
            rel="noopener"
            class="inline-grid size-6 place-items-center self-start rounded text-link hover:bg-gray-100"
          >
            <ArrowUpRightIcon class="size-3.5" aria-hidden="true" />
          </a>
        </li>
      </ul>
    </template>

    <div
      v-if="previewId"
      id="biomodels-preview"
      ref="preview"
      class="mt-2 rounded border border-gray-200 bg-gray-50 p-2 text-xs"
      data-testid="biomodels-preview"
    >
      <p v-if="inspecting" role="status">Loading {{ previewId }}…</p>
      <div v-else-if="detailError" class="flex flex-wrap items-center gap-2" role="status">
        <span>{{ detailError }}</span>
        <button
          type="button"
          class="text-link hover:underline"
          @click="inspect(previewId, !!identifier)"
        >
          Retry
        </button>
        <a
          :href="`https://www.biomodels.org/${previewId}`"
          class="text-link hover:underline"
          target="_blank"
          rel="noopener"
          >BioModels entry</a
        >
      </div>
      <template v-else-if="detail">
        <div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <h3 class="text-sm font-semibold wrap-anywhere">{{ detail.name }}</h3>
          <span class="font-mono text-gray-600">{{ detail.id }}</span>
          <span v-if="detail.curation" class="first-letter:uppercase">{{ detail.curation }}</span>
          <span v-if="detail.format" class="text-gray-600"
            >{{ detail.format }} {{ detail.formatVersion }}</span
          >
        </div>
        <p v-if="detail.description" class="mt-1 wrap-anywhere text-gray-700">
          {{ detail.description }}
        </p>
        <p
          v-if="detail.publication"
          class="mt-1 flex min-w-0 flex-wrap gap-x-1 wrap-anywhere"
          data-testid="biomodels-publication"
        >
          <a
            v-if="detail.publication.url"
            :href="detail.publication.url"
            target="_blank"
            rel="noopener"
            class="text-link hover:underline"
          >
            {{ detail.publication.title ?? "Publication" }}
          </a>
          <span v-else-if="detail.publication.title">{{ detail.publication.title }}</span>
          <span class="text-gray-600"
            >{{ detail.publication.journal }} {{ detail.publication.year }}</span
          >
        </p>
        <ul
          v-if="detail.annotations.length"
          class="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-gray-600"
          aria-label="Model annotations"
        >
          <li
            v-for="annotation in detail.annotations"
            :key="`${annotation.resource}:${annotation.accession}`"
            :title="`${annotation.resource} ${annotation.accession}`"
            class="rounded border border-gray-200 px-1 wrap-anywhere"
          >
            {{ annotation.name ?? annotation.accession }}
          </li>
        </ul>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <RouterLink
            v-for="file in detail.files"
            :key="file.url"
            :to="reportRoute(file)"
            :title="file.name"
            class="inline-flex min-h-7 items-center gap-1 rounded border border-gray-300 bg-white px-2 text-link hover:bg-gray-100"
            data-testid="biomodels-open"
          >
            <img :src="logo" alt="" class="size-4 shrink-0" aria-hidden="true" /> Open
            {{ file.name }}
          </RouterLink>
          <span v-if="!detail.files.length" class="text-gray-600"
            >No local SBML or COMBINE file is available. See the BioModels entry.</span
          >
          <a :href="detail.url" target="_blank" rel="noopener" class="text-link hover:underline"
            >BioModels entry</a
          >
        </div>
      </template>
    </div>
  </section>
</template>
