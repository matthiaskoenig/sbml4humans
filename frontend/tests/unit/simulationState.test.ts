import { effectScope, shallowRef } from "vue";
import { describe, expect, it, vi } from "vitest";
import { createSimulation } from "@/report/simulation";
import { ReportIndex } from "@/report/index";
import { loadReport } from "./fixtures";
import type { SimulationModel, SimulationResult } from "@/simulation/types";
const fake = vi.hoisted(() => ({ inspectSimulation: vi.fn(), runSimulation: vi.fn() }));
vi.mock("@/simulation/runtime", () => fake);
const prepared: SimulationModel = {
  controls: [{ id: "__proto__", pk: "p", label: "p", kind: "parameter", value: 2, editable: true }],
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
function setup() {
  fake.inspectSimulation.mockReset().mockResolvedValue(prepared);
  fake.runSimulation.mockReset().mockResolvedValue(output);
  const scope = effectScope();
  const index = shallowRef<ReportIndex | null>(new ReportIndex(loadReport("repressilator")));
  const state = scope.run(() => createSimulation(index, () => "<sbml/>"))!;
  return { scope, index, state };
}
describe("simulation experiment state", () => {
  it("rejects a late trajectory after the active model changes", async () => {
    const { scope, index, state } = setup();
    await state.open();
    let finish!: (value: SimulationResult) => void;
    fake.runSimulation.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const running = state.run({ start: 0, end: 10, points: 2 });
    await vi.waitFor(() => expect(fake.runSimulation).toHaveBeenCalledOnce());
    index.value = new ReportIndex(loadReport("repressilator"));
    finish(output);
    await running;
    expect(state.result.value).toBeNull();
    expect(state.model.value).toBeNull();
    scope.stop();
  });
  it("supports legal prototype-shaped SIDs without inheriting or changing properties", async () => {
    const { scope, state } = setup();
    await state.open();
    expect(state.overrides.value.__proto__).toBeUndefined();
    state.setOverride("__proto__", 3);
    expect(state.overrides.value.__proto__).toBe(3);
    expect(Object.getPrototypeOf(state.overrides.value)).toBeNull();
    state.resetOverrides();
    expect(state.overrides.value.__proto__).toBeUndefined();
    scope.stop();
  });
  it("marks retained results as stale after a changed run fails", async () => {
    const { scope, state } = setup();
    await state.run({ start: 0, end: 10, points: 2 });
    fake.runSimulation.mockRejectedValue(new Error("integration failed"));
    await state.run({ start: 0, end: 20, points: 2 });
    expect(state.result.value?.time[1]).toBe(10);
    expect(state.dirty.value).toBe(true);
    expect(state.status.value).toBe("error");
    scope.stop();
  });
});
