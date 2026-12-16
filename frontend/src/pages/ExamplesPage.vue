<script setup lang="ts">
import { ArrowUpRightIcon, SearchIcon, XIcon } from "@lucide/vue";
import { computed, onMounted, ref, useTemplateRef, watch } from "vue";

import BioModelsSearch from "@/components/examples/BioModelsSearch.vue";
import ExamplePackages from "@/components/examples/ExamplePackages.vue";
import PhysiomeExampleCard from "@/components/examples/PhysiomeExampleCard.vue";
import physiome from "@/data/physiome.json";
import RepositoryExampleCard from "@/components/examples/RepositoryExampleCard.vue";
import SelectInput from "@/components/input/SelectInput.vue";
import AppBar from "@/components/layout/AppBar.vue";
import AppFooter from "@/components/layout/AppFooter.vue";
import ErrorState from "@/components/layout/ErrorState.vue";
import { useExamplesStore } from "@/stores/examples";
import logo from "@/assets/logo.png";

const PHYSIOME_FEATURED = ["2a6", "3c", "4d", "48"];

const CATEGORIES = [
  {
    value: "pbpk",
    label: "PBPK",
    title: "PBPK models",
    summary: "Whole-body models of drug distribution, metabolism and clearance.",
  },
  {
    value: "tissue",
    label: "Tissue",
    title: "Tissue models",
    summary: "Organ-specific and metabolic models, including glucose regulation.",
  },
  {
    value: "biomodels",
    label: "BioModels",
    title: "Bundled BioModels examples",
    summary: "Selected SBML examples from the complete curated ODE collection.",
  },
  {
    value: "physiome",
    label: "Physiome / CellML",
    title: "Physiome models",
    summary:
      "Original CellML models from the SBML2CellML collection, pinned to their source commits.",
  },
  {
    value: "sbml",
    label: "SBML examples",
    title: "SBML examples",
    summary: "Bundled reports for exploring SBML features, packages and validation.",
  },
] as const;
type Category = (typeof CATEGORIES)[number]["value"];

// The bundled list predates the repository catalog and has no category metadata.
const PBPK_EXAMPLES = new Set([
  "icg_model",
  "icg_body",
  "icg_liver",
  "omeprazole_model",
  "dex_body",
  "dex_intestine",
  "dex_kidney",
  "dex_liver",
  "cyp2d6",
  "spt_body",
  "spt_liver",
  "spt_intestine",
  "spt_kidney",
]);
const TITLES: Record<string, string> = {
  BIOMD0000000206: "Jana Wolf: Glycolytic oscillations (2000)",
  icg_model: "Indocyanine green PBPK",
  omeprazole_model: "Omeprazole PBPK",
  Hepatic_glucose_3: "Hepatic glucose metabolism",
  CompModels: "Model composition archive",
  CombineArchiveShowCase: "COMBINE archive showcase",
  e_coli_core: "E. coli core metabolism",
};
// This bundled identifier variant is the same Repressilator as the curated BioModels entry.
const ALIASES: Readonly<Record<string, string>> = {
  "BIOMD0000000012 (BIOMD0000000012_urn.xml)": "BIOMD0000000012",
};

const store = useExamplesStore();
const heading = useTemplateRef("heading");
const searchField = useTemplateRef<HTMLInputElement>("searchField");
const bioModelsSearch = useTemplateRef<InstanceType<typeof BioModelsSearch>>("bioModelsSearch");
const filter = ref("");
const category = ref<Category | "all">("all");
const packageFilter = ref("all");
const formatFilter = ref("all");
const formatOptions = [
  { label: "All formats", value: "all" },
  { label: "SBML", value: "SBML" },
  { label: "CellML", value: "CellML" },
  { label: "OMEX", value: "OMEX" },
];
function matchesFormat(format: string): boolean {
  return formatFilter.value === "all" || formatFilter.value === format;
}

onMounted(() => {
  searchField.value?.focus({ preventScroll: true });
  void store.loadExamples();
});

function categoryOf(id: string): Category {
  if (/^BIOMD\d+$/i.test(id)) return "biomodels";
  if (PBPK_EXAMPLES.has(id)) return "pbpk";
  if (id === "Hepatic_glucose_3") return "tissue";
  return "sbml";
}

function descriptionOf(description: string | null, title: string): string {
  const text = (description ?? "")
    .replace(/<[^>]+>/g, " ")
    .split(/\bTerms of use\b/i)[0]!
    .replace(/\s+/g, " ")
    .trim();
  const body = text.toLowerCase().startsWith(title.toLowerCase())
    ? text.slice(title.length).trim()
    : text;
  return body.replace(/^description\s*:?\s+/i, "");
}

const bundled = computed(() => {
  const ids = new Set(store.examples.map((example) => example.id));
  return store.examples
    .filter((example) => {
      const canonical = ALIASES[example.id];
      return !canonical || !ids.has(canonical);
    })
    .map((example) => {
      const id = example.id.split(" (")[0]!;
      const name = example.name?.trim();
      const friendlyId = id.replace(/([a-z\d])([A-Z])/g, "$1 $2").replaceAll("_", " ");
      const title = Object.hasOwn(TITLES, id)
        ? TITLES[id]!
        : name && name !== id
          ? name
          : friendlyId;
      const packages = example.packages.filter((pkg) => pkg.toLowerCase() !== "omex");
      const archive = packages.length !== example.packages.length;
      return {
        id: example.id,
        category: categoryOf(id),
        title,
        sourceName: example.name,
        description: descriptionOf(example.description, title),
        repository:
          id === "Hepatic_glucose_3" ? "https://github.com/matthiaskoenig/glucose-liver" : null,
        packages: archive && packages.length === 0 ? null : packages,
        archive,
      };
    });
});

const availablePackages = computed(() => [
  ...bundled.value.map(({ packages }) => packages),
  ...store.repositories.map(({ packages }) => packages),
]);
const packageOptions = computed(() => [
  { label: "All SBML packages", value: "all" },
  ...(availablePackages.value.some((packages) => packages?.length === 0)
    ? [{ label: "Core only", value: "core" }]
    : []),
  ...[...new Set(availablePackages.value.flatMap((packages) => packages ?? []))]
    .sort()
    .map((pkg) => ({
      label: pkg,
      value: `package:${pkg}`,
    })),
  ...(availablePackages.value.includes(null)
    ? [{ label: "Packages unknown", value: "unknown" }]
    : []),
]);

const queryTerms = computed(() => filter.value.trim().toLowerCase().split(/\s+/).filter(Boolean));
function matches(packages: string[] | null, ...fields: (string | null)[]): boolean {
  const selected = packageFilter.value;
  if (selected === "core" && packages?.length !== 0) return false;
  if (selected === "unknown" && packages !== null) return false;
  if (selected.startsWith("package:") && !packages?.includes(selected.slice("package:".length)))
    return false;
  const text = [...fields, ...(packages ?? [])].join(" ").toLowerCase();
  return queryTerms.value.every((term) => text.includes(term));
}

const groups = computed(() =>
  CATEGORIES.map((section) => {
    const examples = bundled.value.filter(
      (entry) =>
        entry.category === section.value &&
        matchesFormat(entry.archive ? "OMEX" : "SBML") &&
        matches(
          entry.packages,
          entry.id,
          entry.title,
          entry.sourceName,
          entry.description,
          entry.repository,
          entry.archive ? "OMEX archive" : null,
        ),
    );
    const repositories = store.repositories.filter(
      (model) =>
        model.category === section.value &&
        matchesFormat(
          model.release?.assets.length &&
            model.release.assets.every(({ name }) => /\.omex$/i.test(name))
            ? "OMEX"
            : "SBML",
        ) &&
        matches(
          model.packages,
          model.id,
          model.title,
          model.summary,
          model.repository,
          model.website,
          model.release?.assets.map(({ name }) => name).join(" ") ?? null,
        ),
    );
    const cellml =
      section.value === "physiome" && matchesFormat("CellML") && packageFilter.value === "all"
        ? physiome.models.filter((model) =>
            matches(null, model.id, model.title, "Physiome CellML", model.version),
          )
        : [];
    return {
      ...section,
      examples,
      repositories,
      cellml: cellml
        .filter(({ available }) => available)
        .sort((a, b) => {
          const rank = (id: string) => {
            const position = PHYSIOME_FEATURED.indexOf(id);
            return position < 0 ? PHYSIOME_FEATURED.length : position;
          };
          return (
            rank(a.id) - rank(b.id) || Number(a.warnings.length > 0) - Number(b.warnings.length > 0)
          );
        }),
      unavailable: cellml.filter(({ available }) => !available),
      count: examples.length + repositories.length + cellml.length,
    };
  }),
);
const allCount = computed(() => groups.value.reduce((count, section) => count + section.count, 0));
const visibleGroups = computed(() =>
  groups.value.filter(
    (section) =>
      section.count > 0 && (category.value === "all" || section.value === category.value),
  ),
);
const showsCatalogStatus = computed(
  () => category.value === "all" || category.value === "pbpk" || category.value === "tissue",
);
const pending = computed(() => store.loading || (showsCatalogStatus.value && store.catalogLoading));
const filtered = computed(() =>
  Boolean(
    filter.value ||
    category.value !== "all" ||
    packageFilter.value !== "all" ||
    formatFilter.value !== "all",
  ),
);

function clearFilters(): void {
  filter.value = "";
  category.value = "all";
  packageFilter.value = "all";
  formatFilter.value = "all";
}

function searchRemote(event: KeyboardEvent): void {
  if (category.value !== "biomodels" || event.isComposing) return;
  event.preventDefault();
  void bioModelsSearch.value?.submit();
}

watch([filter, category, packageFilter, formatFilter], () => {
  const title = heading.value;
  if (title && title.getBoundingClientRect().top < 0) title.scrollIntoView?.({ block: "start" });
});
</script>

<template>
  <AppBar />
  <main class="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pt-5" data-testid="examples-page">
    <div ref="heading" class="pb-3">
      <h1 class="text-2xl font-semibold tracking-tight">Examples</h1>
    </div>

    <div
      class="sticky top-0 z-20 -mx-4 border-y border-gray-200 bg-white px-4 py-2 sm:mx-0 sm:rounded-lg sm:border sm:px-3"
      data-testid="examples-controls"
    >
      <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div class="relative min-w-0 flex-1">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-gray-500"
            aria-hidden="true"
          />
          <input
            ref="searchField"
            v-model="filter"
            type="search"
            aria-label="Search examples"
            :aria-description="
              category === 'biomodels'
                ? 'Press Enter to browse BioModels, search, or open an exact model ID.'
                : undefined
            "
            :maxlength="category === 'biomodels' ? 300 : undefined"
            class="w-full rounded border border-gray-300 bg-white py-1.5 pr-2 pl-8 text-sm focus:border-link focus:outline-none"
            data-testid="examples-filter"
            @keydown.enter="searchRemote"
          />
        </div>
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <SelectInput
            v-model="formatFilter"
            :options="formatOptions"
            aria-label="Filter model format"
            data-testid="examples-format"
          />
          <SelectInput
            v-model="packageFilter"
            :options="packageOptions"
            :aria-label="
              category === 'biomodels'
                ? 'Filter bundled examples by SBML package'
                : 'Filter by SBML package'
            "
            data-testid="examples-package-filter"
          />
          <button
            v-if="filtered"
            type="button"
            class="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            data-testid="examples-clear"
            @click="clearFilters"
          >
            <XIcon class="size-3.5" aria-hidden="true" />Clear filters
          </button>
        </div>
      </div>
      <nav class="mt-2 flex flex-wrap gap-1" aria-label="Example categories">
        <button
          v-for="section in [{ value: 'all' as const, label: 'All', count: allCount }, ...groups]"
          :key="section.value"
          type="button"
          class="inline-flex shrink-0 items-center gap-1.5 rounded px-2 py-1 text-xs font-medium whitespace-nowrap"
          :class="
            category === section.value
              ? 'bg-selected text-gray-900'
              : 'text-gray-600 hover:bg-gray-100'
          "
          :aria-pressed="category === section.value"
          :data-testid="`examples-category-${section.value}`"
          @click="category = section.value"
        >
          {{ section.label }}
          <span class="font-normal text-gray-500 tabular-nums">
            {{ section.count }}{{ section.value === "biomodels" ? " bundled" : "" }}
          </span>
        </button>
      </nav>
    </div>

    <BioModelsSearch
      v-if="category === 'biomodels' && matchesFormat('SBML')"
      ref="bioModelsSearch"
      :query="filter"
    />

    <ErrorState v-if="store.error" :error="store.error" />
    <div
      v-if="showsCatalogStatus && store.catalogError"
      class="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-600"
      role="status"
      data-testid="examples-catalog-unavailable"
    >
      Repository listings are temporarily unavailable.
      <button type="button" class="text-link hover:underline" @click="store.loadExamples()">
        Retry
      </button>
    </div>
    <p v-if="pending" role="status" class="mt-3 text-xs text-gray-600">
      {{ store.loading ? "Loading bundled examples…" : "Loading repository models…" }}
    </p>
    <p
      v-else-if="visibleGroups.length === 0 && !store.error"
      class="px-3 py-10 text-center text-sm text-gray-600"
      data-testid="examples-empty"
    >
      {{
        category === "biomodels"
          ? "No bundled models match your filters."
          : filtered
            ? "No models match your filters."
            : "No models are available."
      }}
    </p>

    <div class="mt-4 flex flex-col gap-6 pb-6" data-testid="examples-grid">
      <section
        v-for="section in visibleGroups"
        :key="section.value"
        :aria-labelledby="`examples-heading-${section.value}`"
        :data-testid="`examples-section-${section.value}`"
      >
        <div class="mb-2.5 border-b border-gray-200 pb-2">
          <h2
            :id="`examples-heading-${section.value}`"
            class="text-lg leading-6 font-semibold text-gray-900"
          >
            {{ section.title }}
          </h2>
          <p class="text-xs text-gray-600">{{ section.summary }}</p>
          <a
            v-if="section.value === 'physiome'"
            :href="physiome.collection"
            target="_blank"
            rel="noopener"
            class="text-xs text-link hover:underline"
            >SBML2CellML {{ physiome.release }} collection</a
          >
        </div>
        <ul class="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          <li v-for="model in section.cellml" :key="`physiome:${model.id}`" class="min-w-0">
            <PhysiomeExampleCard :model="model" />
          </li>
          <li v-for="model in section.repositories" :key="`repository:${model.id}`" class="min-w-0">
            <RepositoryExampleCard :model="model" :resolve-release="store.resolveRepository" />
          </li>
          <li
            v-for="example in section.examples"
            :key="example.id"
            class="flex min-w-0 flex-col rounded-lg border border-gray-200 bg-white hover:border-gray-400"
          >
            <RouterLink
              :to="{ name: 'example', params: { id: example.id } }"
              class="group flex min-w-0 flex-1 flex-col gap-1 rounded-lg p-3 hover:bg-gray-50"
              data-testid="example-card"
            >
              <h3
                class="flex min-w-0 items-start justify-between gap-2 text-sm font-semibold text-gray-900 group-hover:text-link"
              >
                <span class="wrap-anywhere first-letter:uppercase">{{ example.title }}</span>
                <img :src="logo" alt="" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              </h3>
              <span
                class="font-mono text-xs wrap-anywhere text-gray-500"
                data-testid="example-id"
                >{{ example.id }}</span
              >
              <p
                v-if="example.description"
                class="line-clamp-2 text-xs leading-4 wrap-anywhere text-gray-600"
                :title="example.description"
              >
                {{ example.description }}
              </p>
              <ExamplePackages
                class="mt-auto pt-1"
                :packages="example.packages"
                :format="example.archive ? 'OMEX' : undefined"
              />
            </RouterLink>
            <div v-if="example.repository" class="border-t border-gray-200 px-3 py-1.5 text-xs">
              <a
                :href="example.repository"
                target="_blank"
                rel="noopener"
                class="inline-flex items-center gap-0.5 text-gray-600 hover:text-link hover:underline"
              >
                Source repository <ArrowUpRightIcon class="size-3" aria-hidden="true" />
              </a>
            </div>
          </li>
        </ul>
        <details
          v-if="section.unavailable.length"
          class="mt-3 text-xs text-gray-600"
          data-testid="physiome-unavailable"
        >
          <summary class="cursor-pointer">
            {{ section.unavailable.length }} collection entries need additional conversion support
          </summary>
          <ul class="mt-2 space-y-2">
            <li v-for="model in section.unavailable" :key="model.id">
              <a
                :href="model.exposureUrl"
                target="_blank"
                rel="noopener"
                class="text-link hover:underline"
                >{{ model.title }}</a
              >
              <span class="ml-1 rounded bg-gray-100 px-1">CellML {{ model.version }}</span>
              <p>{{ model.reason }}</p>
            </li>
          </ul>
        </details>
      </section>
    </div>
    <AppFooter />
  </main>
</template>
