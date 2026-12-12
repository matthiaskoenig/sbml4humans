import {
  computed,
  inject,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from "vue";

import type { ReportIndex } from "@/report/index";
import { isConstraintModel } from "@/report/model-math";
import { panelAnimationWindow, panelWindowRevision } from "@/components/layout/panelWindow";
import { checkSettings } from "@/simulation/protocol";
import type {
  SimulationControl,
  SimulationModel,
  SimulationObject,
  SimulationResult,
  SimulationScanRun,
  SimulationSettings,
} from "@/simulation/types";

export const MAX_SCAN_SAMPLES = 9;
const LIVE_RUN_DELAY_MS = 120;
const DEFAULT_SETTINGS: SimulationSettings = { start: 0, end: 10 };

/** Simulation is a private experiment over the retained source, never an edit to the report. */
export function createSimulation(
  index: Ref<ReportIndex | null>,
  source: () => File | string | null,
) {
  const opened = ref(false);
  const focused = ref(false);
  const status = ref<"idle" | "preparing" | "running" | "complete" | "error">("idle");
  const error = ref<string | null>(null);
  const model = shallowRef<SimulationModel | null>(null);
  const result = shallowRef<SimulationResult | null>(null);
  const overrides = shallowRef<Readonly<Record<string, number>>>(Object.create(null));
  const visibleKeys = shallowRef<ReadonlySet<string>>(new Set());
  const dirty = ref(false);
  const completedRuns = ref(0);
  const wallMs = ref(0);
  const defaultValuesByPk = shallowRef<ReadonlyMap<string, number>>(new Map());
  const frameIndex = ref(0);
  const playing = ref(false);
  const loop = ref(true);
  const speed = ref(1);
  const mapNodeSizes = ref(false);
  const mapEdgeWidths = ref(false);
  const settings = ref<SimulationSettings>({ ...DEFAULT_SETTINGS });
  const scanControl = shallowRef<SimulationControl | null>(null);
  const scanResults = shallowRef<readonly SimulationScanRun[]>([]);
  const scanProgress = shallowRef<{ done: number; total: number } | null>(null);
  const scanError = ref<string | null>(null);
  let request: AbortController | null = null;
  let runTimer: ReturnType<typeof setTimeout> | null = null;
  let defaultCancelled = false;
  const available = computed(
    () => !!index.value?.odeSystem?.odes?.length && !isConstraintModel(index.value.equationModel),
  );
  const unavailable = computed(() =>
    available.value ? "" : "Simulation is available for models with differential state equations.",
  );
  const controlsByPk = computed(() => {
    const map = new Map<string, SimulationControl>();
    for (const control of model.value?.controls ?? []) if (control.pk) map.set(control.pk, control);
    return map;
  });
  const seriesByPk = computed(() => {
    const map = new Map<string, string>();
    for (const series of model.value?.series ?? [])
      if (series.pk && series.kind === "state") map.set(series.pk, series.id);
    return map;
  });
  function initialValues(output: SimulationResult): Map<string, number> {
    const values = new Map(output.initialValues ?? []);
    const map = new Map<string, number>();
    for (const control of model.value?.controls ?? []) {
      if (!control.pk) continue;
      const value =
        values.get(control.id) ??
        output.series.find((series) => series.pk === control.pk && series.id === control.id)
          ?.values[0];
      if (value !== undefined && Number.isFinite(value)) map.set(control.pk, value);
    }
    return map;
  }
  const initialValuesByPk = computed(() =>
    result.value ? initialValues(result.value) : new Map<string, number>(),
  );
  const initialEquationValuesByPk = computed(() => {
    const output = result.value;
    const map = new Map<string, number>();
    if (!output) return map;
    const values = new Map(output.initialValues);
    for (const control of model.value?.controls ?? []) {
      const value = values.get(control.symbolId ?? control.id);
      if (control.pk && value !== undefined && Number.isFinite(value)) map.set(control.pk, value);
    }
    for (const series of output.series) {
      const value = values.get(series.id) ?? (output.time[0] === 0 ? series.values[0] : undefined);
      if (series.pk && value !== undefined && Number.isFinite(value)) map.set(series.pk, value);
    }
    return map;
  });
  /** The seed of the draws of distrib and the elements whose initial values the engine draws. */
  const drawSeed = computed(() => model.value?.draws?.seed);
  const drawnPks = computed<ReadonlySet<string>>(() => new Set(model.value?.draws?.pks));
  const valuesByPk = computed(() => {
    const output = result.value;
    const map = new Map<string, { value: number; time: number }>();
    if (!output) return map;
    const frame = Math.max(0, Math.min(output.time.length - 1, frameIndex.value));
    const time = output.time[frame];
    if (time === undefined) return map;
    for (const series of output.series) {
      if (!series.pk) continue;
      const value = series.values[frame];
      if (value !== undefined) map.set(series.pk, { value, time });
    }
    return map;
  });
  const plotResult = computed(() =>
    result.value
      ? {
          times: result.value.time,
          series: result.value.series
            .filter((series) => series.kind === "state")
            .map((series) => ({ ...series, key: series.id })),
          elapsedMs: wallMs.value,
          compileMs: result.value.compileMs,
          simulationMs: result.value.simulationMs,
          timeUnit: model.value?.timeUnit,
        }
      : null,
  );

  function stopWork(): void {
    if (runTimer !== null) clearTimeout(runTimer);
    runTimer = null;
    const active = request;
    request = null;
    active?.abort();
    playing.value = false;
  }
  function discardScan(): void {
    scanControl.value = null;
    scanResults.value = [];
    scanProgress.value = null;
    scanError.value = null;
  }
  function stopActiveRun(): void {
    stopWork();
    if (scanProgress.value) discardScan();
    status.value = result.value ? "complete" : "idle";
  }
  function cancel(): void {
    if (status.value === "preparing") defaultCancelled = true;
    stopActiveRun();
  }
  function clearScan(): void {
    if (scanProgress.value) stopActiveRun();
    else discardScan();
  }
  function reset(): void {
    stopWork();
    discardScan();
    defaultCancelled = false;
    model.value = null;
    result.value = null;
    overrides.value = Object.create(null);
    dirty.value = false;
    completedRuns.value = 0;
    wallMs.value = 0;
    defaultValuesByPk.value = new Map();
    status.value = "idle";
    error.value = null;
    visibleKeys.value = new Set();
    frameIndex.value = 0;
    mapNodeSizes.value = false;
    mapEdgeWidths.value = false;
    settings.value = { ...DEFAULT_SETTINGS };
    focused.value = false;
  }
  function queueRun(delay: number): void {
    status.value = model.value ? "running" : "preparing";
    runTimer = setTimeout(() => {
      runTimer = null;
      void run(settings.value);
    }, delay);
  }
  watch(
    [index, source, available],
    ([current, input, runnable]) => {
      reset();
      opened.value = !!(current && input && runnable);
      // The report index, retained source and scoped ODE system can arrive separately.
      if (opened.value) queueRun(0);
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    opened,
    (open) => {
      if (!open) {
        stopActiveRun();
        mapNodeSizes.value = false;
        mapEdgeWidths.value = false;
      }
    },
    { flush: "sync" },
  );

  function runScope() {
    const current = index.value;
    const input = source();
    const active = current?.equationModel;
    return available.value && current && input && active ? { current, input, active } : null;
  }
  type RunScope = NonNullable<ReturnType<typeof runScope>>;
  function isCurrent(controller: AbortController, { current, input }: RunScope): boolean {
    return request === controller && index.value === current && source() === input;
  }
  function simulationScope({ current, active }: RunScope) {
    const types = {
      Species: "species",
      Reaction: "reaction",
      Parameter: "parameter",
      Compartment: "compartment",
      LocalParameter: "localParameter",
    } as const;
    const objects: SimulationObject[] = [];
    for (const item of current.elements.values()) {
      const type = types[item.sbmlType as keyof typeof types];
      if (!type || !item.id || current.nodes.get(item.pk)?.model !== active.pk) continue;
      const holder = type === "localParameter" ? current.holderOf(item.pk) : null;
      objects.push({
        id: item.id,
        pk: item.pk,
        name: item.name,
        type,
        reactionId: holder ? (current.get(holder)?.id ?? undefined) : undefined,
      });
    }
    return {
      entry: current.location,
      model: active.pk,
      modelKind: active.kind,
      modelId: active.id ?? null,
      objects,
    };
  }
  async function open(): Promise<void> {
    if (!available.value) return;
    opened.value = true;
    focused.value = true;
    if (!defaultCancelled && !model.value && !request && status.value !== "error")
      await run(settings.value);
  }
  async function run(next: SimulationSettings): Promise<void> {
    const scope = runScope();
    if (!scope) return;
    try {
      if (next.start < 0) throw new Error("Enter a nonnegative start time.");
      checkSettings(next);
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : "Enter a valid time range.";
      return;
    }
    const started = performance.now();
    stopWork();
    discardScan();
    defaultCancelled = false;
    const controller = (request = new AbortController());
    if (next.start !== settings.value.start || next.end !== settings.value.end) {
      settings.value = { ...next };
      if (result.value) dirty.value = true;
    }
    status.value = model.value ? "running" : "preparing";
    error.value = null;
    const inputOverrides = overrides.value;
    try {
      const runtime = await import("@/simulation/runtime");
      if (!isCurrent(controller, scope)) return;
      if (!model.value) {
        const prepared = await runtime.inspectSimulation(
          scope.input,
          simulationScope(scope),
          controller.signal,
        );
        if (!isCurrent(controller, scope)) return;
        model.value = prepared;
        visibleKeys.value = new Set(
          prepared.series
            .filter((series) => series.kind === "state")
            .slice(0, 12)
            .map((series) => series.id),
        );
      }
      status.value = "running";
      const output = await runtime.runSimulation(
        model.value,
        next,
        inputOverrides,
        controller.signal,
      );
      if (!isCurrent(controller, scope)) return;
      if (!defaultValuesByPk.value.size && !Object.keys(inputOverrides).length)
        defaultValuesByPk.value = initialValues(output);
      result.value = output;
      wallMs.value = performance.now() - started;
      completedRuns.value++;
      frameIndex.value = 0;
      dirty.value = false;
      status.value = "complete";
    } catch (caught) {
      if (isCurrent(controller, scope)) {
        error.value = caught instanceof Error ? caught.message : "Simulation failed.";
        status.value = "error";
      }
    } finally {
      if (request === controller) request = null;
    }
  }
  async function scanParameter(id: string, values: readonly number[]): Promise<void> {
    const scope = runScope();
    const prepared = model.value;
    const control = prepared?.controls.find((c) => c.id === id && c.editable);
    const baseline =
      control?.value ?? (control?.pk ? defaultValuesByPk.value.get(control.pk) : undefined);
    if (!scope || !prepared || !control || baseline == null || !Number.isFinite(baseline)) return;
    const samples = values.length <= MAX_SCAN_SAMPLES ? [...values] : [];
    if (
      samples.length < 2 ||
      !samples.every((value) => Number.isFinite(value) && value >= 0) ||
      new Set(samples).size !== samples.length
    ) {
      scanError.value = `Enter 2 to ${MAX_SCAN_SAMPLES} distinct nonnegative finite values for the scan.`;
      return;
    }
    stopWork();
    discardScan();
    const controller = (request = new AbortController());
    const next = { ...settings.value };
    const inputOverrides = overrides.value;
    const runs: SimulationScanRun[] = [];
    scanControl.value = { ...control, value: baseline };
    scanProgress.value = { done: 0, total: samples.length };
    status.value = "running";
    error.value = null;
    try {
      const runtime = await import("@/simulation/runtime");
      if (!isCurrent(controller, scope)) return;
      for (const value of samples) {
        const started = performance.now();
        const sample = Object.assign(Object.create(null), inputOverrides, { [id]: value });
        const output = await runtime.runSimulation(prepared, next, sample, controller.signal);
        if (!isCurrent(controller, scope)) return;
        runs.push({ value, result: output, wallMs: performance.now() - started });
        scanResults.value = [...runs];
        scanProgress.value = { done: runs.length, total: samples.length };
      }
    } catch (caught) {
      if (isCurrent(controller, scope)) {
        scanError.value = caught instanceof Error ? caught.message : "The parameter scan failed.";
      }
    } finally {
      if (request === controller) {
        request = null;
        scanProgress.value = null;
        status.value = result.value ? "complete" : "idle";
      }
    }
  }
  function updateOverrides(next: Readonly<Record<string, number>>): void {
    stopWork();
    discardScan();
    overrides.value = next;
    dirty.value = true;
    error.value = null;
    queueRun(LIVE_RUN_DELAY_MS);
  }
  function setOverride(id: string, value: number): void {
    const control = model.value?.controls.find((c) => c.id === id && c.editable);
    if (!control || !Number.isFinite(value) || value < 0 || overrides.value[id] === value) return;
    if (value === control.value) {
      clearOverride(id);
      return;
    }
    updateOverrides(Object.assign(Object.create(null), overrides.value, { [id]: value }));
  }
  function clearOverride(id: string): void {
    if (!Object.hasOwn(overrides.value, id)) return;
    const next = Object.assign(Object.create(null), overrides.value);
    delete next[id];
    updateOverrides(next);
  }
  function resetOverrides(): void {
    if (Object.keys(overrides.value).length) updateOverrides(Object.create(null));
  }
  function toggleSeries(key: string, show: boolean): void {
    const next = new Set(visibleKeys.value);
    if (show) next.add(key);
    else next.delete(key);
    visibleKeys.value = next;
  }
  function setAllSeriesVisible(show: boolean): void {
    visibleKeys.value = new Set(
      show ? model.value?.series.filter((s) => s.kind === "state").map((s) => s.id) : [],
    );
  }
  function seek(position: number): void {
    const length = result.value?.time.length ?? 0;
    if (length && Number.isFinite(position))
      frameIndex.value = Math.max(0, Math.min(length - 1, Math.round(position)));
  }
  let animation = 0;
  const visibilityRevision = ref(0);
  let animationView: Window = window;
  function scheduleAnimation(callback: FrameRequestCallback): number {
    animationView = panelAnimationWindow();
    return animationView.requestAnimationFrame(callback);
  }
  watch(
    [playing, speed, loop, result, panelWindowRevision, visibilityRevision],
    ([active], _, cleanup) => {
      animationView.cancelAnimationFrame(animation);
      const count = result.value?.time.length ?? 0;
      if (!active || count < 2) return;
      if (frameIndex.value === count - 1) frameIndex.value = 0;
      const origin = performance.now();
      const times = result.value!.time;
      const first = times[0]!;
      const duration = times[count - 1]! - first;
      if (duration <= 0) return;
      const start = (times[frameIndex.value]! - first) / duration;
      let updated = 0;
      const advance = () => {
        const now = performance.now();
        const fraction = start + ((now - origin) / 10_000) * speed.value;
        if (now - updated >= 1000 / 30 || fraction >= 1) {
          const time = first + Math.min(1, loop.value ? fraction % 1 : fraction) * duration;
          let low = 0;
          let high = count;
          while (low < high) {
            const mid = (low + high) >>> 1;
            if (times[mid]! <= time) low = mid + 1;
            else high = mid;
          }
          seek(Math.max(0, low - 1));
          updated = now;
        }
        if (fraction >= 1 && !loop.value) {
          playing.value = false;
          return;
        }
        animation = scheduleAnimation(advance);
      };
      animation = scheduleAnimation(advance);
      cleanup(() => animationView.cancelAnimationFrame(animation));
    },
  );
  const pauseHidden = () => {
    visibilityRevision.value += 1;
    if (panelAnimationWindow().document.hidden) playing.value = false;
  };
  document.addEventListener("visibilitychange", pauseHidden);
  onScopeDispose(() => {
    stopActiveRun();
    animationView.cancelAnimationFrame(animation);
    document.removeEventListener("visibilitychange", pauseHidden);
  });
  return {
    index,
    opened,
    focused,
    status,
    error,
    model,
    result,
    overrides,
    visibleKeys,
    dirty,
    completedRuns,
    frameIndex,
    playing,
    loop,
    speed,
    mapNodeSizes,
    mapEdgeWidths,
    settings,
    available,
    unavailable,
    controlsByPk,
    seriesByPk,
    valuesByPk,
    initialValuesByPk,
    initialEquationValuesByPk,
    defaultValuesByPk,
    drawSeed,
    drawnPks,
    plotResult,
    scanControl,
    scanResults,
    scanProgress,
    scanError,
    open,
    run,
    cancel,
    scanParameter,
    clearScan,
    setOverride,
    clearOverride,
    resetOverrides,
    toggleSeries,
    setAllSeriesVisible,
    seek,
  };
}
export type SimulationContext = ReturnType<typeof createSimulation>;
export const SimulationKey: InjectionKey<SimulationContext> = Symbol("Simulation");
export const useSimulation = () => inject(SimulationKey, null);
