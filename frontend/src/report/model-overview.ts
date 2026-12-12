import type { Model } from "@/api/types";
import type { ReportIndex } from "@/report/index";
import { withoutDrawn } from "@/report/draws";
import { isConstraintModel } from "@/report/model-math";

export interface ModelOverview {
  kind: string;
  states: number | null;
  statesUnavailable: boolean;
  rateControlled: number;
  assigned: number;
  eventTargets: number;
  fixed: number;
  rules: number;
  events: number;
  missingKineticLaws: number;
  unsupported: string[];
  equationError: string | null;
}

/** Summarize declared quantities and their controls. The generated equations describe the
 * entry's main model, so an active model definition uses only its own declarations. The initial
 * values in `drawn`, which the simulation draws, are no unsupported constructs. */
export function modelOverview(
  index: ReportIndex,
  model: Model,
  drawn: ReadonlySet<string> = new Set(),
): ModelOverview {
  const constraint = isConstraintModel(model);
  const main = model.pk === index.mainModel?.pk;
  const reactions = model.listOfReactions ?? [];
  const rules = model.listOfRules ?? [];
  const events = model.listOfEvents ?? [];
  const kineticLaws = reactions.filter((reaction) => reaction.kineticLaw?.math).length;
  const qualitative = !!(model.listOfQualitativeSpecies?.length || model.listOfTransitions?.length);
  const quantitative = !!(kineticLaws || rules.length || events.length);
  const purelyQualitative = qualitative && !quantitative;
  const system = main && !constraint && !purelyQualitative ? index.odeSystem : null;
  let kind = "SBML model";
  if (constraint) kind = "Constraint-based model";
  else if (qualitative)
    kind = quantitative ? "Quantitative and qualitative model" : "Qualitative model";
  else if (kineticLaws) kind = "Kinetic model";
  else if (rules.length || events.length) kind = "Rule- or event-based model";
  else if (model.listOfSubmodels?.length) kind = "Composed model";

  const quantities = new Map<string, boolean>();
  const byId = new Map<string, string>();
  for (const list of [model.listOfCompartments, model.listOfSpecies, model.listOfParameters]) {
    for (const quantity of list ?? []) {
      quantities.set(quantity.pk, quantity.constant === true);
      if (quantity.id) byId.set(quantity.id, quantity.pk);
    }
  }
  const states = new Set<string>();
  const rateRules = new Set<string>();
  const assigned = new Set<string>();
  const targets = new Set<string>();
  const add = (set: Set<string>, pk: string | null | undefined) => {
    if (pk && quantities.has(pk)) set.add(pk);
  };
  for (const row of system?.odes ?? []) add(states, row.variable);
  for (const row of system?.assignments ?? []) {
    if (row.origin === "assignment_rule") add(assigned, row.variable);
  }
  for (const event of system?.events ?? []) {
    for (const assignment of event.assignments ?? []) add(targets, assignment.variable);
  }
  for (const rule of rules) {
    if (rule.sbmlType === "RateRule") add(rateRules, byId.get(rule.variable));
    if (rule.sbmlType === "AssignmentRule") add(assigned, byId.get(rule.variable));
  }
  for (const event of events) {
    for (const assignment of event.listOfEventAssignments ?? []) {
      add(targets, byId.get(assignment.variable));
    }
  }
  let fixed = 0;
  for (const [pk, constant] of quantities) {
    if (constant && !states.has(pk) && !rateRules.has(pk) && !assigned.has(pk) && !targets.has(pk))
      fixed++;
  }
  return {
    kind,
    // Generated rows include flattened states that have no authored reference in this entry.
    states: system ? (system.odes?.length ?? 0) : null,
    statesUnavailable:
      !system &&
      !constraint &&
      !purelyQualitative &&
      !!(kineticLaws || rateRules.size || model.listOfSubmodels?.length),
    rateControlled: rateRules.size,
    assigned: assigned.size,
    eventTargets: targets.size,
    fixed,
    rules: rules.length,
    events: events.length,
    missingKineticLaws: constraint || purelyQualitative ? 0 : reactions.length - kineticLaws,
    unsupported: [
      ...new Set(withoutDrawn(system?.unsupported ?? [], drawn).map(({ kind }) => kind)),
    ],
    equationError: main && !constraint ? index.odeError : null,
  };
}
