import { defineStore } from "pinia";
import { ref } from "vue";

import { getExampleCatalog, getExamples } from "@/api/client";
import { AppError, toAppError } from "@/errors";
import type { ExampleMetaData, ExampleRelease, ExampleRepository } from "@/api/types";

export const useExamplesStore = defineStore("examples", () => {
  const examples = ref<ExampleMetaData[]>([]);
  const repositories = ref<ExampleRepository[]>([]);
  const loading = ref(false);
  const catalogLoading = ref(false);
  const error = ref<AppError | null>(null);
  const catalogError = ref<AppError | null>(null);
  let examplesLoaded = false;
  let catalogLoaded = false;
  let examplesRequest: Promise<void> | null = null;
  let catalogRequest: Promise<void> | null = null;

  function loadBundled(): Promise<void> {
    if (examplesLoaded) return Promise.resolve();
    if (examplesRequest) return examplesRequest;
    loading.value = true;
    error.value = null;
    examplesRequest = (async () => {
      try {
        examples.value = await getExamples();
        examplesLoaded = true;
      } catch (caught) {
        error.value = toAppError(caught);
      } finally {
        loading.value = false;
        examplesRequest = null;
      }
    })();
    return examplesRequest;
  }

  function loadCatalog(): Promise<void> {
    if (catalogLoaded) return Promise.resolve();
    if (catalogRequest) return catalogRequest;
    catalogLoading.value = true;
    catalogError.value = null;
    catalogRequest = (async () => {
      try {
        repositories.value = await getExampleCatalog();
        catalogLoaded = true;
      } catch (caught) {
        catalogError.value = toAppError(caught);
      } finally {
        catalogLoading.value = false;
        catalogRequest = null;
      }
    })();
    return catalogRequest;
  }

  /** Cached bundled examples stay usable while the independent catalog loads or retries. */
  async function loadExamples(): Promise<void> {
    await Promise.all([loadBundled(), loadCatalog()]);
  }

  async function resolveRepository(id: string): Promise<ExampleRelease> {
    await loadCatalog();
    const release = repositories.value.find((row) => row.id === id)?.release;
    if (!release)
      throw catalogError.value ?? new AppError("This repository has no indexed release.");
    return release;
  }

  return {
    examples,
    repositories,
    loading,
    catalogLoading,
    error,
    catalogError,
    loadExamples,
    resolveRepository,
  };
});
