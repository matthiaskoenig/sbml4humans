import { defineStore } from "pinia";
import { ref } from "vue";

import {
  type ApiError,
  getExampleCatalog,
  getExampleRelease,
  getExamples,
  toApiError,
} from "@/api/client";
import type { ExampleMetaData, ExampleRelease, ExampleRepository } from "@/api/types";

export const useExamplesStore = defineStore("examples", () => {
  const examples = ref<ExampleMetaData[]>([]);
  const repositories = ref<ExampleRepository[]>([]);
  const loading = ref(false);
  const catalogLoading = ref(false);
  const error = ref<ApiError | null>(null);
  const catalogError = ref<ApiError | null>(null);
  let examplesLoaded = false;
  let catalogLoaded = false;
  let examplesRequest: Promise<void> | null = null;
  let catalogRequest: Promise<void> | null = null;
  const releases = new Map<string, Promise<ExampleRelease>>();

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
        error.value = toApiError(caught);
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
        catalogError.value = toApiError(caught);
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

  function resolveRepository(id: string): Promise<ExampleRelease> {
    const current = releases.get(id);
    if (current) return current;
    const pending = getExampleRelease(id)
      .catch((caught: unknown) => {
        throw toApiError(caught);
      })
      .finally(() => releases.delete(id));
    releases.set(id, pending);
    return pending;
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
