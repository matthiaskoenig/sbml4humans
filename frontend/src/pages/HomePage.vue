<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";

import logo from "@/assets/logo.png";
import FileUpload from "@/components/input/FileUpload.vue";
import PasteInput from "@/components/input/PasteInput.vue";
import UrlInput from "@/components/input/UrlInput.vue";
import AppBar from "@/components/layout/AppBar.vue";
import AppFooter from "@/components/layout/AppFooter.vue";
import ErrorState from "@/components/layout/ErrorState.vue";
import LoadingState from "@/components/layout/LoadingState.vue";
import { useReportStore } from "@/stores/report";
import { isShareableModelUrl } from "@/report/sourceUrl";

type Tab = "upload" | "url" | "paste";
const TABS: { id: Tab; label: string }[] = [
  { id: "upload", label: "Upload" },
  { id: "url", label: "URL" },
  { id: "paste", label: "Paste" },
];

const router = useRouter();
const store = useReportStore();
const tab = ref<Tab>("upload");
let active = true;
onBeforeUnmount(() => {
  active = false;
});

async function submit(load: () => Promise<boolean>, route: { url?: string } = {}): Promise<void> {
  store.clear();
  const loaded = await load();
  if (active && loaded && !store.error)
    await router.push({
      name: "report",
      query: route.url && isShareableModelUrl(route.url) ? { url: route.url } : {},
    });
}
</script>

<template>
  <AppBar />
  <main class="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-10" data-testid="home-page">
    <h1 class="flex items-center gap-3 text-3xl font-semibold tracking-tight">
      <img :src="logo" alt="The logo of SBML4Humans" class="size-9" data-testid="app-logo" />
      SBML4Humans
    </h1>
    <p class="mt-2 text-gray-600">
      Interactive, human readable reports of
      <a href="https://sbml.org" class="text-link hover:underline">SBML</a> and
      <a href="https://www.cellml.org" class="text-link hover:underline">CellML</a> models.
    </p>

    <section
      class="mt-6 rounded-lg border border-gray-200 bg-gray-50 p-4"
      aria-labelledby="get-started"
    >
      <h2 id="get-started" class="text-base font-semibold text-gray-900">Get started</h2>
      <p class="mt-1 text-sm text-gray-600">
        Explore the Repressilator, a small gene regulation model, with linked network, tables and
        equations.
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <RouterLink
          :to="{ name: 'example', params: { id: 'BIOMD0000000012' } }"
          class="inline-flex min-h-9 items-center rounded bg-gray-900 px-3 py-1.5 font-medium text-white hover:bg-gray-800"
          data-testid="home-repressilator-link"
          >Explore the Repressilator</RouterLink
        >
        <RouterLink
          :to="{ name: 'examples' }"
          class="inline-flex min-h-9 items-center text-link hover:underline"
          data-testid="home-examples-link"
          >Browse examples</RouterLink
        >
      </div>
    </section>

    <div class="mt-8 flex gap-1 border-b border-gray-200" role="tablist">
      <button
        v-for="item in TABS"
        :key="item.id"
        type="button"
        role="tab"
        :aria-selected="tab === item.id"
        class="-mb-px border-b-2 px-3 py-2 text-sm font-medium"
        :class="
          tab === item.id
            ? 'border-gray-900 text-gray-900'
            : 'border-transparent text-gray-500 hover:text-gray-800'
        "
        :data-testid="`home-tab-${item.id}`"
        @click="tab = item.id"
      >
        {{ item.label }}
      </button>
    </div>

    <div class="mt-6">
      <div v-if="store.loading" class="flex flex-col items-center">
        <LoadingState :message="`Creating the report of ${store.source?.name ?? 'the model'}`" />
        <button
          type="button"
          class="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
          data-testid="load-cancel"
          @click="store.clear()"
        >
          Cancel
        </button>
      </div>
      <template v-else>
        <p v-if="tab !== 'url'" class="mb-3 text-sm text-gray-600">
          Reports are built in this browser. Server validation and code exports send the model to
          the server when requested.
        </p>
        <FileUpload
          v-if="tab === 'upload'"
          @submit="(file) => submit(() => store.loadFile(file))"
        />
        <UrlInput
          v-else-if="tab === 'url'"
          @submit="(url) => submit(() => store.loadUrl(url), { url })"
        />
        <PasteInput v-else @submit="(text) => submit(() => store.loadContent(text))" />
        <ErrorState v-if="store.error" :error="store.error" />
      </template>
    </div>

    <AppFooter />
  </main>
</template>
