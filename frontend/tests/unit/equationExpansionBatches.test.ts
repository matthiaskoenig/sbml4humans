import { flushPromises } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import * as reader from "@/parsing/reader";
import { useEquationExpansion } from "@/report/equation-expansion";
import { ReportIndex } from "@/report/index";
import { loadReport } from "./fixtures";

vi.mock("@/parsing/reader", async (original) => ({
  ...(await original<typeof reader>()),
  expandEquations: vi.fn(),
}));
const options = { odes: true, reactions: false };
function index(count = 6) {
  const report = loadReport("repressilator");
  return new ReportIndex({
    ...report,
    odeSystem: {
      ...report.odeSystem!,
      expansionPlan: "plan",
      odes: Array.from({ length: count }, (_, i) => ({
        ...report.odeSystem!.odes![0]!,
        variable: `state${i}`,
      })),
    },
  });
}
beforeEach(() => {
  vi.mocked(reader.expandEquations).mockReset();
});

it("shares a batch between cells and Details and keeps other readers alive on cancellation", async () => {
  let resolve!: (rows: reader.ExpandedEquation[]) => void;
  vi.mocked(reader.expandEquations).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const service = useEquationExpansion(() => indexValue);
  const indexValue = index();
  const first = new AbortController(),
    second = new AbortController();
  const a = service.expandFormula({ section: "odes", position: 0 }, options, first.signal);
  const b = service.expandFormula({ section: "odes", position: 1 }, options, second.signal);
  await flushPromises();
  expect(reader.expandEquations).toHaveBeenCalledTimes(1);
  expect(vi.mocked(reader.expandEquations).mock.calls[0]?.[1]).toMatchObject({
    start: 0,
    count: 6,
    inlineRates: true,
  });
  const rejected = expect(a).rejects.toMatchObject({ name: "AbortError" });
  first.abort();
  await rejected;
  expect(vi.mocked(reader.expandEquations).mock.calls[0]?.[2].aborted).toBe(false);
  resolve([
    { position: 0, lines: ["a"] },
    { position: 1, lines: ["b"] },
  ]);
  expect((await b)?.lines).toEqual(["b"]);
  const cached = await service.expandFormula(
    { section: "odes", position: 0 },
    options,
    new AbortController().signal,
  );
  expect(cached?.lines).toEqual(["a"]);
  expect(reader.expandEquations).toHaveBeenCalledTimes(1);
});

it("limits expansion workers and drops batches cancelled before they start", async () => {
  const jobs: ((rows: reader.ExpandedEquation[]) => void)[] = [];
  vi.mocked(reader.expandEquations).mockImplementation(
    () => new Promise((resolve) => jobs.push(resolve)),
  );
  const model = index(60),
    service = useEquationExpansion(() => model);
  const a = service.expandFormula(
    { section: "odes", position: 0 },
    options,
    new AbortController().signal,
  );
  const b = service.expandFormula(
    { section: "odes", position: 24 },
    options,
    new AbortController().signal,
  );
  const controller = new AbortController();
  const c = service.expandFormula({ section: "odes", position: 48 }, options, controller.signal);
  await flushPromises();
  expect(reader.expandEquations).toHaveBeenCalledTimes(2);
  const cancelled = expect(c).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  await cancelled;
  for (const resolve of jobs) resolve([]);
  await Promise.all([a, b]);
  await flushPromises();
  expect(reader.expandEquations).toHaveBeenCalledTimes(2);
});
