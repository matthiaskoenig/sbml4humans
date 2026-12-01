import type { Math } from "@/api/types";
import { conceptEntry, typeEntry } from "@/report/glossary";
import type { EquationOf, ReportIndex } from "@/report/index";
import { equationLhs } from "@/report/initial-values";

/** Keep source rules and kinetic laws tied to the equations of their actual target/owner. */
export function equationsFor(index: ReportIndex, pk: string): EquationOf[] {
  const element = index.get(pk);
  if (!element) return [];
  if (["AssignmentRule", "RateRule", "InitialAssignment"].includes(element.sbmlType ?? "")) {
    const initial = element.sbmlType === "InitialAssignment";
    const origin = initial
      ? "initial_assignment"
      : element.sbmlType === "RateRule"
        ? "rate_rule"
        : "assignment_rule";
    const target = index
      .references(pk)
      .find((edge) => edge.kind === (initial ? "symbol" : "variable"));
    return target
      ? index.equationsOf(target.target).filter((row) => row.equation.origin === origin)
      : [];
  }
  if (element.sbmlType === "KineticLaw") {
    const reaction = index.holderOf(pk);
    return reaction ? index.equationsOf(reaction).filter((row) => row.section === "reactions") : [];
  }
  return index.equationsOf(pk);
}

export interface ElementFormula {
  key: string;
  label: string;
  latex?: string;
  math?: Math;
  source: string;
  definition?: EquationOf;
}
const CONCEPTS = {
  odes: "odeSystem",
  reactions: "reactionRates",
  assignments: "odeAssignments",
  algebraic: "odeAlgebraic",
  functions: "odeFunctions",
  initial: "odeInitial",
  events: "odeEvents",
} as const;
const cache = new WeakMap<
  ReportIndex,
  { system: ReportIndex["odeSystem"]; entries: Map<string, ElementFormula[]> }
>();

/** Authored math stays available for unsupported systems and non-main model definitions. */
export function elementFormulas(index: ReportIndex, pk: string): ElementFormula[] {
  let current = cache.get(index);
  const system = index.odeSystem;
  if (!current || current.system !== system) {
    current = { system, entries: new Map() };
    cache.set(index, current);
  }
  const entries = current.entries;
  const cached = entries.get(pk);
  if (cached) return cached;
  const element = index.get(pk);
  const authored =
    element?.sbmlType === "Reaction" && "kineticLaw" in element ? element.kineticLaw : element;
  const math = authored && "math" in authored ? (authored.math as Math | null) : null;
  const rows = equationsFor(index, pk);
  const result: ElementFormula[] = rows.map((definition, i) => ({
    key: `${definition.section}:${definition.position}:${i}`,
    label: conceptEntry(CONCEPTS[definition.section])?.label ?? definition.section,
    latex: `${equationLhs(definition.equation)} = ${definition.equation.lines.join(" ")}`,
    math: math ?? undefined,
    source: definition.equation.variable ?? pk,
    definition,
  }));
  if (!result.length) {
    const element = index.get(pk);
    const sources = [
      element,
      ...index
        .referencedBy(pk)
        .filter((edge) => edge.kind === "variable" || edge.kind === "symbol")
        .map((edge) => index.get(edge.source)),
    ];
    const seen = new Set<string>();
    for (const source of sources) {
      if (!source) continue;
      const owner =
        source.sbmlType === "Reaction" && "kineticLaw" in source ? source.kineticLaw : source;
      if (!owner || typeof owner !== "object" || !("pk" in owner) || !("math" in owner)) continue;
      const math = owner.math as Math | null | undefined;
      if (!math || seen.has(String(owner.pk))) continue;
      seen.add(String(owner.pk));
      result.push({
        key: String(owner.pk),
        label:
          typeEntry(source.sbmlType === "Reaction" ? "KineticLaw" : source.sbmlType!)?.label ?? "",
        math,
        source: source.pk,
      });
    }
  }
  entries.set(pk, result);
  return result;
}
