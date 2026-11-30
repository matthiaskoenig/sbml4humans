import type { ValidationIssue } from "@/api/types";
import { conceptEntry } from "@/report/glossary";
import type { ReportIndex } from "@/report/index";
import { equationsFor } from "@/report/element-equations";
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
  const related = equationsFor(index, pk)[0];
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
