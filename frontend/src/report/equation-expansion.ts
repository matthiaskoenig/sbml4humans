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
type ExpansionChoices = Record<ExpandableSection, boolean>;
export interface ExpansionPosition {
  section: ExpandableSection;
  position: number;
}

interface ExpansionSettings {
  choices: Ref<ExpansionChoices>;
  overrides: Map<string, Partial<ExpansionChoices>>;
  variants: Map<string, ExpandedEquation | undefined>;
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

  return { choices, plan, available, override, set, reset, expandOne };
}
