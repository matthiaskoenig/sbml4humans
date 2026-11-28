import type { ValidationIssue } from "@/api/types";
import { conceptEntry } from "@/report/glossary";
import type { EquationOf, ReportIndex } from "@/report/index";
import type { InspectionTarget } from "@/report/inspection-navigation";

const GUIDANCE: Readonly<Record<string, string>> = {
  "sbml unit consistency": "validationUnitGuidance",
  "sbo term consistency": "validationSboGuidance",
  "overdetermined model": "validationEquationGuidance",
  "mathml consistency": "validationMathGuidance",
};

export function validationGuidance(issue: ValidationIssue): string | undefined {
  const key = GUIDANCE[issue.category.trim().toLowerCase()];
  return key ? conceptEntry(key)?.summary : undefined;
}

export function validationFormula(
  index: ReportIndex,
  pk: string,
): Extract<InspectionTarget, { kind: "equation" }> | null {
  const element = index.get(pk);
  if (!element) return null;
  let related: EquationOf | undefined;
  if (
    element.sbmlType === "AssignmentRule" ||
    element.sbmlType === "RateRule" ||
    element.sbmlType === "InitialAssignment"
  ) {
    const initial = element.sbmlType === "InitialAssignment";
    const origin = initial
      ? "initial_assignment"
      : element.sbmlType === "RateRule"
        ? "rate_rule"
        : "assignment_rule";
    const target = index
      .references(pk)
      .find((edge) => edge.kind === (initial ? "symbol" : "variable"));
    if (target)
      related = index.equationsOf(target.target).find((row) => row.equation.origin === origin);
  } else if (element.sbmlType === "KineticLaw") {
    const reaction = index.holderOf(pk);
    if (reaction) related = index.equationsOf(reaction).find((row) => row.section === "reactions");
  } else {
    related = index.equationsOf(pk)[0];
  }
  const variable = related?.equation.variable;
  return related && variable && index.has(variable)
    ? {
        kind: "equation",
        entry: index.location,
        pk: variable,
        field: related.section,
        position: related.position,
      }
    : null;
}
