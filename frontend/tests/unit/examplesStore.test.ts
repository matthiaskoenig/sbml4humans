import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getExampleCatalog, getExampleRelease, getExamples } from "@/api/client";
import type * as client from "@/api/client";
import type { ExampleMetaData, ExampleRelease, ExampleRepository } from "@/api/types";
import { useExamplesStore } from "@/stores/examples";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof client>()),
  getExamples: vi.fn(),
  getExampleCatalog: vi.fn(),
  getExampleRelease: vi.fn(),
}));

const example: ExampleMetaData = {
  id: "local-model",
  name: "Local model",
  description: null,
  packages: [],
};
const release: ExampleRelease = {
  releaseTag: "1.0",
  releaseUrl: "https://github.com/lab/model/releases/tag/1.0",
  publishedAt: "2026-01-01T00:00:00Z",
  assets: [
    {
      name: "model.omex",
      url: "https://github.com/lab/model/releases/download/1.0/model.omex",
      size: 1024,
    },
  ],
};
const repository: ExampleRepository = {
  id: "model",
  repository: "https://github.com/lab/model",
  category: "pbpk",
  title: "Model",
  summary: null,
  website: null,
  packages: null,
  release: null,
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe("examples catalog loading", () => {
  it("makes bundled examples available while catalog loading is pending", async () => {
    let complete!: (value: ExampleRepository[]) => void;
    vi.mocked(getExamples).mockResolvedValue([example]);
    vi.mocked(getExampleCatalog).mockReturnValue(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const store = useExamplesStore();
    const loading = store.loadExamples();
    await vi.waitFor(() => expect(store.loading).toBe(false));
    expect(store.examples).toEqual([example]);
    expect(store.catalogLoading).toBe(true);
    complete([repository]);
    await loading;
    expect(store.repositories).toEqual([repository]);
  });

  it("retries catalog failures without reloading usable bundled examples", async () => {
    vi.mocked(getExamples).mockResolvedValue([example]);
    vi.mocked(getExampleCatalog)
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce([repository]);
    const store = useExamplesStore();
    await store.loadExamples();
    expect(store.examples).toEqual([example]);
    expect(store.error).toBeNull();
    expect(store.catalogError?.message).toBe("Unavailable");
    await store.loadExamples();
    expect(getExamples).toHaveBeenCalledTimes(1);
    expect(getExampleCatalog).toHaveBeenCalledTimes(2);
    expect(store.catalogError).toBeNull();
    expect(store.repositories).toEqual([repository]);
  });

  it("coalesces double clicks and resolves a fresh release on the next open", async () => {
    let complete!: (value: ExampleRelease) => void;
    vi.mocked(getExampleRelease)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      )
      .mockResolvedValueOnce({ ...release, releaseTag: "2.0" });
    const store = useExamplesStore();
    const first = store.resolveRepository("model");
    const second = store.resolveRepository("model");
    expect(getExampleRelease).toHaveBeenCalledTimes(1);
    complete(release);
    expect(await Promise.all([first, second])).toEqual([release, release]);
    expect((await store.resolveRepository("model")).releaseTag).toBe("2.0");
  });
});
