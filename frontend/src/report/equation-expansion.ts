import { computed, ref, shallowReactive, toRaw, type Ref } from "vue";

import type { OdeEquation } from "@/api/types";
import {
  expandEquations,
  type EquationExpansionOptions,
  type ExpandedEquation,
} from "@/parsing/reader";
import type { OdeSection, ReportIndex } from "@/report/index";

/** The worker accepts one batch of at most 24 original rows. */
export const EXPANSION_BATCH_SIZE = 24;
export type ExpandableSection = EquationExpansionOptions["section"];
export type ExpansionChoices = Record<ExpandableSection, boolean>;
export interface ExpansionPosition {
  section: ExpandableSection;
  position: number;
}

interface ExpansionSettings {
  choices: Ref<ExpansionChoices>;
  overrides: Map<string, Partial<ExpansionChoices>>;
  variants: Map<string, ExpandedEquation | undefined>;
  batches: Map<string, ExpandedEquation[]>;
  pending: Map<string, SharedBatch>;
}

interface SharedBatch {
  controller: AbortController;
  promise: Promise<ExpandedEquation[]>;
  consumers: number;
  done: boolean;
}

const queued: (() => void)[] = [];
let activeBatches = 0;
function drain(): void {
  while (activeBatches < 2 && queued.length) queued.shift()!();
}
function abortError(): DOMException {
  return new DOMException("Equation expansion was cancelled", "AbortError");
}

/** Visible table cells share at most two workers, including while scrolling or changing options. */
function boundedExpansion(
  plan: string,
  options: EquationExpansionOptions,
  signal: AbortSignal,
): Promise<ExpandedEquation[]> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      const position = queued.indexOf(run);
      if (position >= 0) queued.splice(position, 1);
      reject(abortError());
    };
    const run = () => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      activeBatches++;
      Promise.resolve()
        .then(() => expandEquations(plan, options, signal))
        .then(resolve, reject)
        .finally(() => {
          activeBatches--;
          drain();
        });
    };
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    signal.addEventListener("abort", cancel, { once: true });
    queued.push(run);
    drain();
  });
}

const defaults: Readonly<ExpansionChoices> = { odes: false, reactions: false };
const settings = new WeakMap<ReportIndex, ExpansionSettings>();

function location({ section, position }: ExpansionPosition): string {
  return `${section}:${position}`;
}

export function expandable(section: OdeSection): section is ExpandableSection {
  return section === "odes" || section === "reactions";
}

export function expansionBatchStart(position: number): number {
  return Math.floor(position / EXPANSION_BATCH_SIZE) * EXPANSION_BATCH_SIZE;
}

export function expansionPosition(
  equation: OdeEquation,
  section: OdeSection,
  position: number,
): ExpansionPosition | undefined {
  return section === "reactions" || (section === "odes" && equation.origin === "reactions")
    ? { section, position }
    : undefined;
}

/** The selected report entry owns its choices across the inspector and full math view. */
export function useEquationExpansion(index: () => ReportIndex | null) {
  const state = computed(() => {
    const current = index();
    if (!current) return null;
    const key = toRaw(current);
    let entry = settings.get(key);
    if (!entry) {
      entry = {
        choices: ref({ ...defaults }),
        overrides: shallowReactive(new Map()),
        variants: new Map(),
        batches: new Map(),
        pending: new Map(),
      };
      settings.set(key, entry);
    }
    return entry;
  });
  const choices = computed<Readonly<ExpansionChoices>>(
    () => state.value?.choices.value ?? defaults,
  );
  const plan = computed(() => {
    const system = index()?.odeSystem;
    if (!system || !("expansionPlan" in system)) return undefined;
    return typeof system.expansionPlan === "string" ? system.expansionPlan : null;
  });
  const available = computed(() => {
    const system = index()?.odeSystem;
    return {
      odes: !!system?.odes?.length && !!system.reactions?.length,
      reactions:
        !!system?.reactions?.length &&
        !!system.assignments?.some((row) => row.origin === "assignment_rule"),
    };
  });
  function override(row: ExpansionPosition | undefined): Partial<ExpansionChoices> | undefined {
    return row ? state.value?.overrides.get(location(row)) : undefined;
  }
  function set(section: ExpandableSection, enabled: boolean, row?: ExpansionPosition): void {
    const entry = state.value;
    if (!entry) return;
    if (row) entry.overrides.set(location(row), { ...override(row), [section]: enabled });
    else entry.choices.value[section] = enabled;
  }
  function reset(row: ExpansionPosition): void {
    state.value?.overrides.delete(location(row));
  }

  async function expandOne(
    row: ExpansionPosition,
    options: Readonly<ExpansionChoices>,
    signal: AbortSignal,
  ): Promise<ExpandedEquation | undefined> {
    const entry = state.value;
    const source = plan.value;
    if (!entry || !source) return undefined;
    const { section, position } = row;
    const key = `${location(row)}:${options.odes}:${options.reactions}`;
    if (entry.variants.has(key)) {
      const hit = entry.variants.get(key);
      entry.variants.delete(key);
      entry.variants.set(key, hit);
      return hit;
    }
    const answer = await expandEquations(
      source,
      {
        section,
        start: position,
        count: 1,
        inlineRates: section === "odes" && options.odes,
        inlineAssignments: options.reactions,
      },
      signal,
    );
    const variant = answer.find((item) => item.position === position);
    if (!signal.aborted) {
      entry.variants.set(key, variant);
      if (entry.variants.size > 64) entry.variants.delete(entry.variants.keys().next().value!);
    }
    return variant;
  }

  /** Coalesce cells and Details by original batch position; cancellation retains other readers. */
  function expandFormula(
    row: ExpansionPosition,
    options: Readonly<ExpansionChoices>,
    signal: AbortSignal,
  ): Promise<ExpandedEquation | undefined> {
    if (signal.aborted) return Promise.reject(abortError());
    const entry = state.value;
    const source = plan.value;
    const count = index()?.odeSystem?.[row.section]?.length ?? 0;
    if (!entry || !source || row.position >= count) return Promise.resolve(undefined);
    const start = expansionBatchStart(row.position);
    const inlineRates = row.section === "odes" && options.odes;
    const key = `${row.section}:${start}:${inlineRates}:${options.reactions}`;
    const cached = entry.batches.get(key);
    if (cached) {
      entry.batches.delete(key);
      entry.batches.set(key, cached);
      return Promise.resolve(cached.find((item) => item.position === row.position));
    }
    let batch = entry.pending.get(key);
    if (!batch) {
      const controller = new AbortController();
      const created: SharedBatch = {
        controller,
        consumers: 0,
        done: false,
        promise: Promise.resolve([]),
      };
      created.promise = boundedExpansion(
        source,
        {
          section: row.section,
          start,
          count: Math.min(EXPANSION_BATCH_SIZE, count - start),
          inlineRates,
          inlineAssignments: options.reactions,
        },
        controller.signal,
      )
        .then(
          (answer) => {
            created.done = true;
            if (!controller.signal.aborted) {
              entry.batches.set(key, answer);
              if (entry.batches.size > 32) entry.batches.delete(entry.batches.keys().next().value!);
            }
            return answer;
          },
          (error: unknown) => {
            created.done = true;
            throw error;
          },
        )
        .finally(() => {
          if (entry.pending.get(key) === created) entry.pending.delete(key);
        });
      entry.pending.set(key, created);
      batch = created;
    }
    const shared = batch;
    shared.consumers++;
    return new Promise((resolve, reject) => {
      let finished = false;
      const release = () => {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", cancel);
        shared.consumers--;
        if (!shared.consumers && !shared.done) {
          if (entry.pending.get(key) === shared) entry.pending.delete(key);
          shared.controller.abort();
        }
      };
      const cancel = () => {
        release();
        reject(abortError());
      };
      signal.addEventListener("abort", cancel, { once: true });
      shared.promise.then(
        (answer) => {
          if (finished) return;
          release();
          resolve(answer.find((item) => item.position === row.position));
        },
        (error: unknown) => {
          if (!finished) {
            release();
            reject(error);
          }
        },
      );
    });
  }

  return { choices, plan, available, override, set, reset, expandOne, expandFormula };
}
