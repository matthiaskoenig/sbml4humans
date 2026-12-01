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
import type {
  SimulationControl,
  SimulationModel,
  SimulationObject,
  SimulationResult,
  SimulationSettings,
} from "@/simulation/types";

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
  const frameIndex = ref(0);
  const playing = ref(false);
  const loop = ref(true);
  const speed = ref(1);
  const mapNodeSizes = ref(false);
  const mapEdgeWidths = ref(false);
  const settings = ref<SimulationSettings>({ start: 0, end: 1000, points: 1001 });
  let request: AbortController | null = null;
  let revision = 0;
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

  function cancel(): void {
    revision++;
    request?.abort();
    request = null;
    playing.value = false;
    status.value = result.value ? "complete" : "idle";
  }
  function reset(): void {
    cancel();
    model.value = null;
    result.value = null;
    overrides.value = Object.create(null);
    dirty.value = false;
    completedRuns.value = 0;
    error.value = null;
    visibleKeys.value = new Set();
    frameIndex.value = 0;
    mapNodeSizes.value = false;
    mapEdgeWidths.value = false;
  }
  watch(index, reset, { flush: "sync" });
  watch(opened, (open) => {
    if (!open) {
      cancel();
      mapNodeSizes.value = false;
      mapEdgeWidths.value = false;
    }
  });

  async function prepare(): Promise<boolean> {
    if (model.value) return true;
    const current = index.value;
    const input = source();
    const active = current?.equationModel;
    if (!available.value || !current || !active || !input) return false;
    cancel();
    const id = revision;
    const controller = (request = new AbortController());
    status.value = "preparing";
    error.value = null;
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
    try {
      const runtime = await import("@/simulation/runtime");
      const prepared = await runtime.inspectSimulation(
        input,
        {
          entry: current.location,
          model: active.pk,
          modelKind: active.kind,
          modelId: active.id ?? null,
          objects,
        },
        controller.signal,
      );
      if (id !== revision || controller.signal.aborted) return false;
      model.value = prepared;
      visibleKeys.value = new Set(
        prepared.series
          .filter((s) => s.kind === "state")
          .slice(0, 12)
          .map((s) => s.id),
      );
      status.value = "idle";
      return true;
    } catch (caught) {
      if (id === revision && !controller.signal.aborted) {
        error.value =
          caught instanceof Error ? caught.message : "Could not prepare this model for simulation.";
        status.value = "error";
      }
      return false;
    } finally {
      if (request === controller) request = null;
    }
  }
  async function open(): Promise<void> {
    opened.value = true;
    focused.value = true;
    await prepare();
  }
  async function run(next: SimulationSettings): Promise<void> {
    const started = performance.now();
    if (
      !Number.isFinite(next.start) ||
      !Number.isFinite(next.end) ||
      next.start < 0 ||
      next.end <= next.start ||
      !Number.isInteger(next.points) ||
      next.points < 2 ||
      next.points > 1001
    ) {
      error.value = "Use a nonnegative start, a later end, and 2–1001 output points.";
      return;
    }
    if (!(await prepare()) || !model.value) return;
    cancel();
    const id = revision;
    const controller = (request = new AbortController());
    if (
      result.value &&
      (next.start !== settings.value.start ||
        next.end !== settings.value.end ||
        next.points !== settings.value.points)
    )
      dirty.value = true;
    settings.value = { ...next };
    status.value = "running";
    error.value = null;
    const inputOverrides = overrides.value;
    try {
      const runtime = await import("@/simulation/runtime");
      const output = await runtime.runSimulation(
        model.value,
        next,
        inputOverrides,
        controller.signal,
      );
      if (id !== revision || controller.signal.aborted) return;
      result.value = output;
      wallMs.value = performance.now() - started;
      completedRuns.value++;
      frameIndex.value = 0;
      dirty.value = inputOverrides !== overrides.value;
      status.value = "complete";
    } catch (caught) {
      if (id === revision && !controller.signal.aborted) {
        error.value = caught instanceof Error ? caught.message : "Simulation failed.";
        status.value = "error";
      }
    } finally {
      if (request === controller) request = null;
    }
  }
  function setOverride(id: string, value: number): void {
    if (!Number.isFinite(value) || !model.value?.controls.some((c) => c.id === id && c.editable))
      return;
    overrides.value = Object.assign(Object.create(null), overrides.value, { [id]: value });
    dirty.value = true;
    playing.value = false;
  }
  function resetOverrides(): void {
    overrides.value = Object.create(null);
    dirty.value = !!result.value;
    playing.value = false;
  }
  function toggleSeries(key: string, show: boolean): void {
    const next = new Set(visibleKeys.value);
    if (show) next.add(key);
    else next.delete(key);
    visibleKeys.value = next;
  }
  function seek(position: number): void {
    const length = result.value?.time.length ?? 0;
    if (length && Number.isFinite(position))
      frameIndex.value = Math.max(0, Math.min(length - 1, Math.round(position)));
  }
  let animation = 0;
  watch([playing, speed, loop, result], ([active], _, cleanup) => {
    cancelAnimationFrame(animation);
    const count = result.value?.time.length ?? 0;
    if (!active || count < 2) return;
    if (frameIndex.value === count - 1) frameIndex.value = 0;
    const origin = performance.now();
    const start = frameIndex.value / (count - 1);
    let updated = 0;
    const advance = (now: number) => {
      const fraction = start + ((now - origin) / 10_000) * speed.value;
      if (now - updated >= 1000 / 30 || fraction >= 1) {
        seek(Math.min(1, loop.value ? fraction % 1 : fraction) * (count - 1));
        updated = now;
      }
      if (fraction >= 1 && !loop.value) {
        playing.value = false;
        return;
      }
      animation = requestAnimationFrame(advance);
    };
    animation = requestAnimationFrame(advance);
    cleanup(() => cancelAnimationFrame(animation));
  });
  const pauseHidden = () => {
    if (document.hidden) playing.value = false;
  };
  document.addEventListener("visibilitychange", pauseHidden);
  onScopeDispose(() => {
    cancel();
    cancelAnimationFrame(animation);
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
    plotResult,
    open,
    prepare,
    run,
    cancel,
    setOverride,
    resetOverrides,
    toggleSeries,
    seek,
  };
}
export type SimulationContext = ReturnType<typeof createSimulation>;
export const SimulationKey: InjectionKey<SimulationContext> = Symbol("Simulation");
export const useSimulation = () => inject(SimulationKey, null);
