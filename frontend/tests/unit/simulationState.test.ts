import { effectScope, shallowRef } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSimulation } from "@/report/simulation";
import { ReportIndex, type ScopedModelMath } from "@/report/index";
import { loadReport } from "./fixtures";
import type { SimulationModel, SimulationResult } from "@/simulation/types";
const fake = vi.hoisted(() => ({ inspectSimulation: vi.fn(), runSimulation: vi.fn() }));
vi.mock("@/simulation/runtime", () => fake);
const prepared: SimulationModel = {
  controls: [
    { id: "__proto__", pk: "p", label: "p", kind: "parameter", value: 2, editable: true },
    { id: "another", pk: "q", label: "q", kind: "parameter", value: 1, editable: true },
    { id: "initialS", label: "S", kind: "initial", value: 1, editable: true },
    { id: "initialUnknown", label: "T", kind: "initial", value: null, editable: true },
  ],
  series: [{ id: "S", label: "S", kind: "state" }],
  compileMs: 1,
  omittedControls: 0,
  omittedSeries: 0,
};
const output: SimulationResult = {
  time: new Float64Array([0, 10]),
  series: [{ id: "S", label: "S", kind: "state", values: new Float64Array([1, 0.1]) }],
  compileMs: 1,
  simulationMs: 2,
};
const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function deferredResult() {
  let resolve!: (result: SimulationResult) => void;
  const promise = new Promise<SimulationResult>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function setup(initialSource: string | null = "<sbml/>") {
  fake.inspectSimulation.mockReset().mockResolvedValue(prepared);
  fake.runSimulation.mockReset().mockResolvedValue(output);
  const scope = effectScope();
  scopes.push(scope);
  const index = shallowRef<ReportIndex | null>(new ReportIndex(loadReport("repressilator")));
  const source = shallowRef(initialSource);
  const state = scope.run(() => createSimulation(index, () => source.value))!;
  return { index, source, state };
}
describe("simulation experiment state", () => {
  it("runs the defaults as soon as the source is ready without taking focus", async () => {
    const { source, state } = setup(null);
    expect(state.opened.value).toBe(false);
    expect(fake.inspectSimulation).not.toHaveBeenCalled();
    source.value = "<sbml/>";
    expect(state.opened.value).toBe(true);
    expect(state.focused.value).toBe(false);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(1));
    expect(fake.runSimulation.mock.calls[0]?.[1]).toEqual({ start: 0, end: 10 });
    await state.open();
    expect(state.result.value).toBe(output);
    expect(fake.runSimulation).toHaveBeenCalledOnce();
  });

  it("waits for the selected scoped model's ODE system", async () => {
    const { index, state } = setup();
    const base = index.value!;
    const math = shallowRef<ScopedModelMath | null>(null);
    index.value = base.withModelMath(base.equationModel!, () => ({
      result: math.value,
      loading: math.value === null,
      error: null,
    }));
    expect(state.opened.value).toBe(false);
    expect(fake.inspectSimulation).not.toHaveBeenCalled();
    math.value = { modelPk: base.equationModel!.pk, odeSystem: base.odeSystem, odeError: null };
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(1));
    expect(fake.inspectSimulation).toHaveBeenCalledOnce();
    expect(state.focused.value).toBe(false);
  });

  it("closes and cannot reopen simulation when the selected model has no ODEs", async () => {
    const { index, state } = setup();
    await state.open();
    expect(state.completedRuns.value).toBe(1);
    const base = index.value!;
    index.value = base.withModelMath(base.equationModel!, () => ({
      result: {
        modelPk: base.equationModel!.pk,
        odeSystem: { ...base.odeSystem!, odes: [] },
        odeError: null,
      },
      loading: false,
      error: null,
    }));
    expect(state.available.value).toBe(false);
    expect(state.opened.value).toBe(false);
    expect(state.result.value).toBeNull();
    await state.open();
    expect(state.opened.value).toBe(false);
    expect(state.focused.value).toBe(false);
    expect(fake.inspectSimulation).toHaveBeenCalledOnce();
    expect(fake.runSimulation).toHaveBeenCalledOnce();
    index.value = base;
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(1));
    expect(state.opened.value).toBe(true);
    expect(fake.runSimulation).toHaveBeenCalledTimes(2);
  });

  it("rejects a late trajectory after the active model changes", async () => {
    const { index, state } = setup();
    await state.open();
    const previous = deferredResult();
    fake.runSimulation.mockReturnValueOnce(previous.promise);
    const running = state.run({ start: 0, end: 10 });
    await vi.waitFor(() => expect(fake.runSimulation).toHaveBeenCalledTimes(2));
    index.value = new ReportIndex(loadReport("repressilator"));
    previous.resolve(output);
    await running;
    expect(state.result.value).toBeNull();
    expect(state.model.value).toBeNull();
    expect(fake.runSimulation.mock.calls[1]?.[3].aborted).toBe(true);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(1));
    expect(state.settings.value.end).toBe(10);
  });

  it("coalesces slider edits, cancels stale runs and preserves plot and mapping switches", async () => {
    const { state } = setup();
    await state.open();
    state.toggleSeries("S", false);
    state.mapNodeSizes.value = true;
    const stale = deferredResult();
    fake.runSimulation.mockReturnValueOnce(stale.promise);
    state.setOverride("__proto__", 3);
    state.setOverride("__proto__", 4);
    await vi.waitFor(() => expect(fake.runSimulation).toHaveBeenCalledTimes(2));
    expect(fake.runSimulation.mock.calls[1]?.[2].__proto__).toBe(4);
    state.setOverride("__proto__", 5);
    expect(fake.runSimulation.mock.calls[1]?.[3].aborted).toBe(true);
    stale.resolve({ ...output, time: new Float64Array([0, 5]) });
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(2));
    expect(fake.runSimulation).toHaveBeenCalledTimes(3);
    expect(fake.runSimulation.mock.calls[2]?.[2].__proto__).toBe(5);
    expect(state.result.value).toBe(output);
    expect(state.visibleKeys.value.has("S")).toBe(false);
    expect(state.mapNodeSizes.value).toBe(true);
    expect(state.dirty.value).toBe(false);
  });

  it("cancels a queued rerun until the next edit", async () => {
    const { state } = setup();
    await state.open();
    vi.useFakeTimers();
    try {
      state.setOverride("__proto__", 3);
      state.cancel();
      await vi.advanceTimersByTimeAsync(500);
      expect(fake.runSimulation).toHaveBeenCalledOnce();
      expect(state.result.value).toBe(output);
      expect(state.dirty.value).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    state.setOverride("__proto__", 4);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(2));
  });

  it("keeps a cancelled default run stopped when opening the pane", async () => {
    const { state } = setup();
    state.cancel();
    await state.open();
    expect(fake.inspectSimulation).not.toHaveBeenCalled();
    await state.run(state.settings.value);
    expect(state.completedRuns.value).toBe(1);
  });

  it("clears experimental values without inheriting or changing source properties", async () => {
    const { state } = setup();
    await state.open();
    expect(state.overrides.value.__proto__).toBeUndefined();
    state.setOverride("__proto__", 3);
    state.setOverride("another", 9);
    expect(state.overrides.value.__proto__).toBe(3);
    expect(Object.getPrototypeOf(state.overrides.value)).toBeNull();
    state.setOverride("__proto__", 2);
    expect(state.overrides.value.__proto__).toBeUndefined();
    expect(state.overrides.value.another).toBe(9);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(2));
    state.clearOverride("another");
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(3));
    state.setOverride("__proto__", 4);
    state.resetOverrides();
    expect(state.overrides.value.__proto__).toBeUndefined();
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(4));
    expect(prepared.controls[0]?.value).toBe(2);
  });

  it("selects every state variable or clears all plot selections", async () => {
    const { state } = setup();
    await state.open();
    state.setAllSeriesVisible(false);
    expect(state.visibleKeys.value.size).toBe(0);
    state.setAllSeriesVisible(true);
    expect([...state.visibleKeys.value]).toEqual(["S"]);
  });

  it("keeps default initialized values while publishing calculated cursor values", async () => {
    const { state } = setup();
    const control = {
      id: "[B]",
      symbolId: "B",
      pk: "b",
      label: "B",
      kind: "initial" as const,
      value: null,
      editable: true,
    };
    fake.inspectSimulation.mockResolvedValue({
      ...prepared,
      controls: [...prepared.controls, control],
    });
    const calculated = {
      id: "a",
      pk: "a",
      label: "a",
      kind: "computed" as const,
      values: new Float64Array([3, 9]),
    };
    fake.runSimulation.mockResolvedValue({
      ...output,
      initialValues: [
        ["[B]", 4],
        ["B", 8],
      ],
      series: [...output.series, calculated],
    });
    await state.open();
    expect(state.initialValuesByPk.value.get("b")).toBe(4);
    expect(state.initialEquationValuesByPk.value.get("b")).toBe(8);
    expect(state.initialEquationValuesByPk.value.get("a")).toBe(3);
    expect(state.defaultValuesByPk.value.get("b")).toBe(4);
    state.seek(1);
    expect(state.valuesByPk.value.get("a")).toEqual({ value: 9, time: 10 });
    expect(state.initialEquationValuesByPk.value.get("a")).toBe(3);
    expect(state.plotResult.value?.series).toHaveLength(1);
    fake.runSimulation.mockResolvedValue({
      ...output,
      initialValues: [
        ["[B]", 6],
        ["B", 12],
      ],
      series: [...output.series, calculated],
    });
    state.setOverride("__proto__", 3);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(2));
    expect(state.initialValuesByPk.value.get("b")).toBe(6);
    expect(state.initialEquationValuesByPk.value.get("b")).toBe(12);
    expect(state.defaultValuesByPk.value.get("b")).toBe(4);
    await state.scanParameter("[B]", [3, 5]);
    expect(state.scanControl.value?.value).toBe(4);
    expect(state.scanResults.value).toHaveLength(2);
  });

  it("plays adaptive steps at physical model time and uses the last event row", async () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const { state } = setup();
    fake.runSimulation.mockResolvedValue({
      ...output,
      time: new Float64Array([0, 9, 9, 10]),
    });
    await state.open();
    state.playing.value = true;
    await vi.waitFor(() => expect(callbacks).toHaveLength(1));
    now.mockReturnValue(5000);
    callbacks.shift()!(5000);
    expect(state.frameIndex.value).toBe(0);
    now.mockReturnValue(9000);
    callbacks.shift()!(9000);
    expect(state.frameIndex.value).toBe(2);
  });

  it("rejects negative experimental inputs without starting a worker", async () => {
    const { state } = setup();
    await state.open();
    state.setOverride("initialS", -1);
    state.setOverride("__proto__", -1);
    expect(Object.keys(state.overrides.value)).toEqual([]);
    expect(state.status.value).toBe("complete");
    expect(fake.runSimulation).toHaveBeenCalledOnce();
  });

  it("marks retained results as stale after a changed run fails", async () => {
    const { state } = setup();
    await state.run({ start: 0, end: 10 });
    fake.runSimulation.mockRejectedValue(new Error("integration failed"));
    await state.run({ start: 0, end: 20 });
    expect(state.result.value?.time[1]).toBe(10);
    expect(state.dirty.value).toBe(true);
    expect(state.status.value).toBe("error");
  });

  it("keeps preparation failures visible until an explicit retry or source change", async () => {
    const { source, state } = setup();
    fake.inspectSimulation.mockRejectedValueOnce(new Error("unsupported equations"));
    await vi.waitFor(() => expect(state.status.value).toBe("error"));
    await state.open();
    expect(state.error.value).toBe("unsupported equations");
    expect(fake.inspectSimulation).toHaveBeenCalledOnce();
    expect(fake.runSimulation).not.toHaveBeenCalled();
    source.value = "<sbml id='new'/>";
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(1));
    expect(fake.inspectSimulation.mock.calls[1]?.[0]).toBe(source.value);
    expect(state.error.value).toBeNull();
  });

  it("scans a single control sequentially without changing the live experiment", async () => {
    const { state } = setup();
    await state.open();
    state.setOverride("another", 5);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(2));
    const sample = deferredResult();
    const second = deferredResult();
    fake.runSimulation.mockReturnValueOnce(sample.promise).mockReturnValueOnce(second.promise);
    const scanning = state.scanParameter("__proto__", [1, 3]);
    await vi.waitFor(() => expect(fake.runSimulation).toHaveBeenCalledTimes(3));
    expect(state.scanProgress.value).toEqual({ done: 0, total: 2 });
    expect(state.scanControl.value?.value).toBe(2);
    sample.resolve(output);
    await vi.waitFor(() => expect(fake.runSimulation).toHaveBeenCalledTimes(4));
    expect(state.scanProgress.value).toEqual({ done: 1, total: 2 });
    expect(state.scanResults.value.map(({ value }) => value)).toEqual([1]);
    second.resolve(output);
    await scanning;
    expect(fake.runSimulation.mock.calls.slice(2).map((call) => call[2].__proto__)).toEqual([1, 3]);
    expect(fake.runSimulation.mock.calls.slice(2).map((call) => call[2].another)).toEqual([5, 5]);
    expect(state.scanResults.value.map(({ value }) => value)).toEqual([1, 3]);
    expect(state.scanProgress.value).toBeNull();
    expect(state.result.value).toBe(output);
    expect(state.overrides.value.__proto__).toBeUndefined();
    expect(state.completedRuns.value).toBe(2);
  });

  it("scans initial conditions with finite source defaults", async () => {
    const { state } = setup();
    await state.open();
    await state.scanParameter("initialUnknown", [1, 2]);
    expect(fake.runSimulation).toHaveBeenCalledOnce();
    await state.scanParameter("initialS", [0, 2]);
    expect(fake.runSimulation.mock.calls.slice(1).map((call) => call[2].initialS)).toEqual([0, 2]);
    expect(state.scanResults.value).toHaveLength(2);
  });

  it("rejects nonfinite, duplicate or excessive scan values and cancels scans on live edits", async () => {
    const { state } = setup();
    await state.open();
    for (const values of [
      [2, Infinity],
      [-1, 2],
      [2, 2],
      Array.from({ length: 10 }, (_, i) => i),
    ]) {
      await state.scanParameter("__proto__", values);
      expect(state.scanError.value).toContain("distinct nonnegative finite values");
    }
    expect(fake.runSimulation).toHaveBeenCalledOnce();
    const sample = deferredResult();
    fake.runSimulation.mockReturnValueOnce(sample.promise);
    const scanning = state.scanParameter("__proto__", [1, 3]);
    await vi.waitFor(() => expect(fake.runSimulation).toHaveBeenCalledTimes(2));
    state.setOverride("__proto__", 5);
    expect(fake.runSimulation.mock.calls[1]?.[3].aborted).toBe(true);
    sample.resolve(output);
    await scanning;
    expect(state.scanControl.value).toBeNull();
    expect(state.scanResults.value).toEqual([]);
    await vi.waitFor(() => expect(state.completedRuns.value).toBe(2));
    expect(fake.runSimulation).toHaveBeenCalledTimes(3);
  });
});
