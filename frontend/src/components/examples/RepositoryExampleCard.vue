<script setup lang="ts">
import { ArrowUpRightIcon, LoaderCircleIcon } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, shallowRef, useId } from "vue";
import { useRouter } from "vue-router";

import { toApiError } from "@/api/client";
import type { ExampleRelease, ExampleRepository } from "@/api/types";
import logo from "@/assets/logo.png";
import ExamplePackages from "@/components/examples/ExamplePackages.vue";

const props = defineProps<{
  model: ExampleRepository;
  resolveRelease: (id: string) => Promise<ExampleRelease>;
}>();

const router = useRouter();
const chooserId = useId();
const latest = shallowRef<ExampleRelease | null>(null);
const chooser = shallowRef<ExampleRelease | null>(null);
const release = computed(() => latest.value ?? props.model.release);
const packages = computed(() => {
  const resolved = latest.value;
  if (!resolved) return props.model.packages;
  const snapshot = props.model.release;
  if (!snapshot || snapshot.releaseTag !== resolved.releaseTag) return null;

  const assetKey = ({ name, url, size }: ExampleRelease["assets"][number]) =>
    JSON.stringify([name, url, size]);
  const catalogAssets = new Set(snapshot.assets.map(assetKey));
  const resolvedAssets = new Set(resolved.assets.map(assetKey));
  const sameAssets =
    catalogAssets.size === resolvedAssets.size &&
    [...resolvedAssets].every((asset) => catalogAssets.has(asset));
  return sameAssets ? props.model.packages : null;
});
const format = computed(() => {
  const assets = release.value?.assets;
  if (assets?.length && assets.every(({ name }) => /\.omex$/i.test(name))) return "OMEX";
  if (assets?.length && assets.every(({ name }) => /\.(?:xml|sbml)$/i.test(name))) return "SBML";
  return undefined;
});
const releaseFile = computed(() => (format.value === "OMEX" ? "an archive" : "a model file"));
const loading = ref(false);
const problem = ref("");
let mounted = true;
onBeforeUnmount(() => (mounted = false));

function reportRoute(url: string) {
  return { name: "report", query: { url } };
}

async function openModel(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  problem.value = "";
  chooser.value = null;
  try {
    const resolved = await props.resolveRelease(props.model.id);
    if (!mounted) return;
    latest.value = resolved;
    if (!resolved.assets.length) problem.value = "This release has no model files.";
    else if (resolved.stale || resolved.assets.length > 1) chooser.value = resolved;
    else await router.push(reportRoute(resolved.assets[0]!.url));
  } catch (error) {
    if (mounted) problem.value = toApiError(error).message;
  } finally {
    if (mounted) loading.value = false;
  }
}
</script>

<template>
  <article
    class="flex h-full min-w-0 flex-col gap-2 rounded-lg border border-gray-200 bg-white p-3.5 hover:border-gray-400"
    :data-repository="model.id"
    data-testid="repository-card"
  >
    <h3 class="text-base leading-5 font-semibold wrap-anywhere text-gray-900">{{ model.title }}</h3>
    <p v-if="model.summary" class="text-sm leading-5 wrap-anywhere text-gray-600">
      {{ model.summary }}
    </p>
    <ExamplePackages :packages="packages" :format="format" />
    <div class="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
      <a
        :href="model.repository"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-0.5 hover:text-link hover:underline"
        >Repository <ArrowUpRightIcon class="size-3" aria-hidden="true"
      /></a>
      <a
        v-if="model.website"
        :href="model.website"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-0.5 hover:text-link hover:underline"
        >Project site <ArrowUpRightIcon class="size-3" aria-hidden="true"
      /></a>
      <a
        :href="release?.releaseUrl ?? `${model.repository.replace(/\/$/, '')}/releases/latest`"
        target="_blank"
        rel="noopener"
        class="inline-flex min-w-0 items-center gap-0.5 wrap-anywhere hover:text-link hover:underline"
        data-testid="repository-release"
        ><template v-if="release">
          {{ release.stale ? "Cached release" : "Release" }} {{ release.releaseTag }}
        </template>
        <template v-else>Latest release</template>
        <ArrowUpRightIcon class="size-3 shrink-0" aria-hidden="true"
      /></a>
    </div>

    <button
      type="button"
      class="inline-flex w-fit items-center gap-1.5 rounded border border-gray-300 px-2 py-1 text-sm font-medium text-link hover:bg-gray-50 disabled:cursor-wait disabled:opacity-60"
      :disabled="loading"
      :aria-expanded="chooser ? true : undefined"
      :aria-controls="chooser ? chooserId : undefined"
      data-testid="repository-open"
      @click="openModel"
    >
      <img :src="logo" alt="" class="size-4 shrink-0" aria-hidden="true" />
      {{ loading ? "Checking latest release…" : "Open model" }}
      <LoaderCircleIcon v-if="loading" class="size-3.5 animate-spin" aria-hidden="true" />
    </button>

    <p
      v-if="problem"
      role="alert"
      class="text-xs wrap-anywhere text-red-700"
      data-testid="repository-error"
    >
      {{ problem }}
    </p>
    <div
      v-if="chooser"
      :id="chooserId"
      class="border-t border-gray-200 pt-2"
      data-testid="repository-assets"
    >
      <p class="mb-1 text-xs text-gray-600">
        {{
          chooser.stale
            ? `Latest release unavailable. Choose ${releaseFile} from cached release ${chooser.releaseTag}.`
            : `Choose ${releaseFile} from ${chooser.releaseTag}.`
        }}
      </p>
      <ul class="max-h-44 space-y-1 overflow-y-auto" aria-label="Release files">
        <li v-for="asset in chooser.assets" :key="asset.url">
          <RouterLink
            :to="reportRoute(asset.url)"
            class="block rounded px-1.5 py-1 text-xs wrap-anywhere text-link hover:bg-gray-50 hover:underline"
            data-testid="repository-asset"
          >
            {{ asset.name }}
          </RouterLink>
        </li>
      </ul>
    </div>
  </article>
</template>
