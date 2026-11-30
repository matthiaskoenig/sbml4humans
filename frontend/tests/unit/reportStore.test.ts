import { Blob as NodeBlob } from "node:buffer";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises } from "@vue/test-utils";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import * as reader from "@/parsing/reader";
import * as sources from "@/parsing/sources";
import * as services from "@/parsing/services";
import { useReportStore } from "@/stores/report";
import { loadFixture, loadValidationFixture } from "./fixtures";
vi.mock("@/parsing/reader", () => ({
  readSource: vi.fn(),
  readScopedMath: vi.fn(),
  exportSource: vi.fn(),
}));
vi.mock("@/parsing/sources", () => ({
  preferredSourceEntry: vi.fn(),
  exampleSource: vi.fn(),
  fetchModelSource: vi.fn(),
}));
vi.mock("@/parsing/services", () => ({ validateSource: vi.fn(), antimonySource: vi.fn() }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const model = new File(["SBML"], "model.xml");
describe("browser report ownership", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.resetAllMocks();
    vi.stubGlobal("Blob", NodeBlob);
    vi.mocked(reader.readSource).mockResolvedValue(loadFixture("repressilator"));
    vi.mocked(sources.exampleSource).mockResolvedValue(model);
    vi.mocked(sources.fetchModelSource).mockResolvedValue(model);
    vi.mocked(services.validateSource).mockReturnValue(new Promise(() => {}));
  });
  afterEach(() => vi.unstubAllGlobals());
  it("builds indexes from an example with no report HTTP request", async () => {
    const store = useReportStore();
    expect(await store.loadExample("BIOMD0000000012")).toBe(true);
    expect(store.defaultEntry).toBe("./BIOMD0000000012_url.xml");
    expect(store.indexFor(store.defaultEntry!)?.mainModel).toBeTruthy();
    expect(reader.readSource).toHaveBeenCalledWith(model, expect.any(AbortSignal));
    expect(store.validationState).toBe("pending");
    await store.loadExample("BIOMD0000000012");
    expect(sources.exampleSource).toHaveBeenCalledTimes(1);
  });
  it("ignores an old parse completing after a newer source", async () => {
    const old = deferred<ReturnType<typeof loadFixture>>();
    vi.mocked(reader.readSource).mockReturnValueOnce(old.promise);
    const store = useReportStore();
    const pending = store.loadFile(model);
    await flushPromises();
    const signal = vi.mocked(reader.readSource).mock.calls[0]![1];
    await store.loadContent("new");
    expect(signal.aborted).toBe(true);
    old.resolve(loadFixture("validation"));
    expect(await pending).toBe(false);
    expect(store.source?.kind).toBe("content");
    expect(store.entries).toEqual(["./BIOMD0000000012_url.xml"]);
  });
  it("clearing cancels the parser and cannot publish a late report", async () => {
    const pending = deferred<ReturnType<typeof loadFixture>>();
    vi.mocked(reader.readSource).mockReturnValue(pending.promise);
    const store = useReportStore();
    const loading = store.loadFile(model);
    await flushPromises();
    store.clear();
    expect(vi.mocked(reader.readSource).mock.calls[0]![1].aborted).toBe(true);
    pending.resolve(loadFixture("validation"));
    expect(await loading).toBe(false);
    expect(store.response).toBeNull();
  });
  it("keeps file validation local and on demand", async () => {
    const store = useReportStore();
    await store.loadFile(model);
    expect(store.validationState).toBe("not-requested");
    expect(services.validateSource).not.toHaveBeenCalled();
    vi.mocked(services.validateSource).mockResolvedValue(loadValidationFixture("repressilator"));
    await store.validateCurrent();
    expect(services.validateSource).toHaveBeenCalledWith(model, expect.any(AbortSignal));
    expect(store.validationState).toBe("done");
    expect(store.validationFor(store.defaultEntry!)).not.toBeNull();
  });
  it("retains partial validation results with a timeout for unreached entries", async () => {
    vi.mocked(reader.readSource).mockResolvedValue(loadFixture("comp_models"));
    vi.mocked(services.validateSource).mockResolvedValue({
      entries: { "./models/omex_comp.xml": { issues: [], skipped: null } },
      skipped: "timeout",
    });
    const store = useReportStore();
    await store.loadExample("CompModels");
    await flushPromises();
    expect(store.validationState).toBe("done");
    expect(store.validationFor("./models/omex_comp.xml")).not.toBeNull();
    expect(store.validationFor("./models/omex_minimal.xml")).not.toBeNull();
  });
  it("shows parser and validation errors without losing a loaded report", async () => {
    const store = useReportStore();
    vi.mocked(services.validateSource).mockRejectedValue(new Error("worker failed"));
    await store.loadExample("x");
    await flushPromises();
    expect(store.response).not.toBeNull();
    expect(store.validationError?.message).toBe("worker failed");
    vi.mocked(reader.readSource).mockRejectedValue(new Error("bad source"));
    expect(await store.loadFile(model)).toBe(false);
    expect(store.error?.message).toBe("bad source");
  });
  it("downloads a URL once and uses those exact bytes for validation, math and exports", async () => {
    const store = useReportStore();
    await store.loadUrl("https://example.org/model.xml");
    vi.mocked(reader.exportSource).mockResolvedValue({ filename: "m.py", content: "dxdt" });
    const location = store.defaultEntry!;
    expect(await store.odeCode("python", location)).toEqual({ filename: "m.py", text: "dxdt" });
    expect(reader.exportSource).toHaveBeenCalledWith(
      model,
      "python",
      location,
      undefined,
      undefined,
    );
    expect(services.validateSource).toHaveBeenCalledWith(model, expect.any(AbortSignal));
    expect(sources.fetchModelSource).toHaveBeenCalledTimes(1);
  });
  it("caches code by model scope and retries a failed export", async () => {
    const store = useReportStore();
    await store.loadFile(model);
    const entry = store.defaultEntry!;
    vi.mocked(reader.exportSource)
      .mockRejectedValueOnce(new Error("failed"))
      .mockResolvedValue({ filename: "m.py", content: "x" });
    await expect(store.odeCode("python", entry, "model/a")).rejects.toThrow("failed");
    await store.odeCode("python", entry, "model/a");
    await store.odeCode("python", entry, "model/a");
    await store.odeCode("python", entry, "model/b");
    expect(reader.exportSource).toHaveBeenCalledTimes(3);
  });
  it("uses the complete-model Antimony worker for Antimony reports", async () => {
    const store = useReportStore();
    await store.loadFile(model);
    vi.mocked(services.antimonySource).mockResolvedValue({
      filename: "m.ant",
      content: "model m()\nend",
    });
    expect(
      (await store.odeCode("antimony", store.defaultEntry!, "model/definition")).text,
    ).toContain("model m()");
    expect(reader.exportSource).not.toHaveBeenCalled();
  });
  it("caches scoped model math and preserves the stable report index", async () => {
    const store = useReportStore();
    await store.loadFile(model);
    const entry = store.defaultEntry!;
    const pk = store.indexFor(entry)!.mainModel!.pk;
    vi.mocked(reader.readScopedMath).mockResolvedValue({
      modelPk: pk,
      odeSystem: null,
      odeError: null,
    });
    await store.loadModelMath(entry, pk);
    await store.loadModelMath(entry, pk);
    expect(reader.readScopedMath).toHaveBeenCalledTimes(1);
    expect(reader.readScopedMath).toHaveBeenCalledWith(model, entry, pk, expect.any(AbortSignal));
  });
  it("cancels the previous validation when another model is opened", async () => {
    const store = useReportStore();
    await store.loadExample("one");
    const signal = vi.mocked(services.validateSource).mock.calls[0]![1];
    await store.loadContent("next");
    expect(signal.aborted).toBe(true);
    expect(store.validationState).toBe("not-requested");
  });
});
