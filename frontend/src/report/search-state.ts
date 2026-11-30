import {
  computed,
  inject,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from "vue";

import { annotationRevision } from "@/api/annotations";
import { searchReport, type SearchEntryMatches, type SearchResults } from "@/report/global-search";
import type { ReportIndex } from "@/report/index";
import { searchQueryKey } from "@/report/search-query";
import type { ValidationIndex } from "@/report/validationIndex";

export type ReportFilter = Map<string | null, SearchEntryMatches>;

export interface ReportSearchState {
  results: Ref<SearchResults>;
  pending: Ref<boolean>;
  error: Ref<string | null>;
  resultQuery: Ref<string>;
  filter: ComputedRef<ReportFilter | null>;
}

/** One cooperative scan serves the popup and the three exploration panels. Only complete
 * results are published; cancellation cannot replace a newer query with stale matches. */
export function createReportSearch(
  index: Readonly<Ref<ReportIndex | null | undefined>>,
  query: Readonly<Ref<string>>,
  filtering: Readonly<Ref<boolean>>,
  validations: Readonly<Ref<readonly ValidationIndex[]>>,
): ReportSearchState {
  const results = shallowRef<SearchResults>({ hits: [], total: 0 });
  const pending = ref(false);
  const error = ref<string | null>(null);
  const resultQuery = ref("");
  const resultIndex = shallowRef<ReportIndex | null>(null);
  let controller: AbortController | null = null;
  const normalized = computed(() => searchQueryKey(query.value));

  watch(
    [index, normalized, filtering, validations, annotationRevision, () => index.value?.odeSystem],
    async ([current, text, collectMatches, available], _previous, onCleanup) => {
      controller?.abort();
      error.value = null;
      if (!current || !text) {
        results.value = { hits: [], total: 0 };
        resultQuery.value = "";
        resultIndex.value = current ?? null;
        pending.value = false;
        return;
      }
      const request = new AbortController();
      controller = request;
      onCleanup(() => request.abort());
      pending.value = true;
      if (resultIndex.value !== current) {
        results.value = { hits: [], total: 0 };
        resultQuery.value = "";
      }
      try {
        const found = await searchReport(current, text, {
          signal: request.signal,
          collectMatches,
          validations: available,
        });
        if (request.signal.aborted) return;
        results.value = found;
        resultQuery.value = text;
        resultIndex.value = current;
      } catch (failure) {
        if (!request.signal.aborted) {
          results.value = { hits: [], total: 0 };
          resultQuery.value = text;
          resultIndex.value = current;
          error.value = failure instanceof Error ? failure.message : "Search could not finish.";
        }
      } finally {
        if (!request.signal.aborted) pending.value = false;
      }
    },
    { immediate: true },
  );
  onScopeDispose(() => controller?.abort());

  const filter = computed(() => {
    if (!filtering.value || !normalized.value || resultIndex.value !== index.value) return null;
    // Retain the previous complete view during a new cooperative scan. The search control
    // announces the pending update. Clearing a query restores everything immediately.
    return results.value.matches ?? null;
  });
  return { results, pending, error, resultQuery, filter };
}

export const ReportSearchKey: InjectionKey<ReportSearchState> = Symbol("ReportSearch");
export const ReportFilterKey: InjectionKey<ComputedRef<ReportFilter | null>> =
  Symbol("ReportFilter");

export function useReportSearch(): ReportSearchState | null {
  return inject(ReportSearchKey, null);
}

export function useReportFilter(): ComputedRef<ReportFilter | null> {
  return inject(ReportFilterKey, () => computed(() => null), true);
}
