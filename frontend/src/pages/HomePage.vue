<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";

import logo from "@/assets/logo.png";
import SimulationDemo from "@/components/home/SimulationDemo.vue";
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
  { id: "upload", label: "Open file" },
  { id: "url", label: "URL" },
  { id: "paste", label: "Paste" },
];

const router = useRouter();
const store = useReportStore();
const tab = ref<Tab>("upload");
const tabButtons = ref<HTMLButtonElement[]>([]);
const hosted = import.meta.env.MODE !== "portable";
async function tabKeydown(event: KeyboardEvent, index: number): Promise<void> {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const last = TABS.length - 1;
  const next = {
    ArrowRight: index === last ? 0 : index + 1,
    ArrowLeft: index === 0 ? last : index - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tab.value = TABS[next]!.id;
  await nextTick();
  tabButtons.value[next]?.focus();
}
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
  <main
    class="mx-auto flex w-full flex-1 flex-col px-4 py-8"
    :class="hosted ? 'max-w-6xl' : 'max-w-3xl'"
    data-testid="home-page"
  >
    <h1 class="flex items-center gap-3 text-3xl font-semibold tracking-tight">
      <img :src="logo" alt="The logo of SBML4Humans" class="size-9" data-testid="app-logo" />
      SBML4Humans
    </h1>
    <p class="mt-2 text-gray-600">
      Explore
      <a href="https://sbml.org" class="text-link hover:underline">SBML</a> and
      <a href="https://www.cellml.org" class="text-link hover:underline">CellML</a> models with
      linked networks, tables, equations and browser simulations.
    </p>
    <div class="mt-6 grid items-start gap-6" :class="{ 'lg:grid-cols-2': hosted }">
      <div class="min-w-0">
        <section
          class="rounded-lg border border-gray-200 bg-gray-50 p-4"
          aria-labelledby="get-started"
        >
          <h2 id="get-started" class="text-base font-semibold text-gray-900">Get started</h2>
          <p class="mt-1 text-sm text-gray-600">
            Explore the Repressilator, a small gene regulation model, with linked network, tables
            and equations. Its ODE preview runs automatically. Adjust a table input, then play the
            response.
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

        <h2 class="mt-6 text-base font-semibold text-gray-900">Open your model</h2>
        <div
          class="mt-2 flex gap-1 border-b border-gray-200"
          role="tablist"
          aria-label="Model source"
        >
          <button
            v-for="(item, index) in TABS"
            :id="`home-input-tab-${item.id}`"
            :key="item.id"
            :ref="(element) => (tabButtons[index] = element as HTMLButtonElement)"
            type="button"
            role="tab"
            aria-controls="home-input-panel"
            :aria-selected="tab === item.id"
            :tabindex="tab === item.id ? 0 : -1"
            class="-mb-px border-b-2 px-3 py-2 text-sm font-medium"
            :class="
              tab === item.id
                ? 'border-gray-900 text-gray-900'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            "
            :data-testid="`home-tab-${item.id}`"
            @click="tab = item.id"
            @keydown="tabKeydown($event, index)"
          >
            {{ item.label }}
          </button>
        </div>

        <div
          id="home-input-panel"
          class="mt-4"
          role="tabpanel"
          :aria-labelledby="`home-input-tab-${tab}`"
        >
          <div v-if="store.loading" class="flex flex-col items-center">
            <LoadingState
              :message="`Creating the report of ${store.source?.name ?? 'the model'}`"
            />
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
              Reports, simulation, validation and exports run in this browser. Model files stay on
              your device.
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
      </div>
      <SimulationDemo v-if="hosted" />
    </div>

    <AppFooter />
  </main>
</template>
