import { flushPromises } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref, shallowRef } from "vue";

import { searchReport, type SearchResults } from "@/report/global-search";
import { ReportIndex } from "@/report/index";
import { createReportSearch } from "@/report/search-state";

import { loadReport } from "./fixtures";

vi.mock("@/report/global-search", () => ({ searchReport: vi.fn() }));

describe("shared report search", () => {
  it("publishes only the latest complete scan and clears the filter immediately", async () => {
    const index = shallowRef(new ReportIndex(loadReport("repressilator")));
    const query = ref("PX");
    const enabled = ref(true);
    const pending: { signal?: AbortSignal; resolve: (result: SearchResults) => void }[] = [];
    vi.mocked(searchReport).mockImplementation(
      (_, _query, options) =>
        new Promise((resolve) => {
          pending.push({ signal: options?.signal, resolve });
        }),
    );
    const scope = effectScope();
    const state = scope.run(() => createReportSearch(index, query, enabled, ref([])))!;
    query.value = "PY";
    await nextTick();
    expect(pending[0]!.signal?.aborted).toBe(true);
    const matches = new Map([
      [
        index.value.location,
        {
          elements: new Set(["PY"]),
          rows: new Set(["PY"]),
          equations: new Map(),
        },
      ],
    ]);
    pending[1]!.resolve({ hits: [], total: 1, matches });
    await flushPromises();
    expect(state.filter.value).toBe(matches);
    expect(state.resultQuery.value).toBe("py");
    pending[0]!.resolve({ hits: [], total: 999, matches: new Map() });
    await flushPromises();
    expect(state.results.value.total).toBe(1);
    query.value = "";
    expect(state.filter.value).toBeNull();
    await nextTick();
    expect(state.pending.value).toBe(false);
    expect(state.results.value.total).toBe(0);
    scope.stop();
    vi.mocked(searchReport).mockReset();
  });
});
