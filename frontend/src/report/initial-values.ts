import type { OdeEquation, OdeSystem } from "@/api/types";

export type InitialValue =
  | { kind: "literal"; value: string }
  | { kind: "expression"; equation: OdeEquation }
  | { kind: "missing" };

interface InitialRows {
  states: Map<string, boolean>;
  rows: Map<string, OdeEquation | null>;
}

const initialRows = new WeakMap<OdeSystem, InitialRows>();
const initialValues = new WeakMap<OdeEquation, InitialValue>();
const missing: InitialValue = { kind: "missing" };

function indexInitialRows(system: OdeSystem): InitialRows {
  const cached = initialRows.get(system);
  if (cached) return cached;
  const states = new Map<string, boolean>();
  for (const { variable } of system.odes ?? []) {
    if (variable) states.set(variable, !states.has(variable));
  }
  const rows = new Map<string, OdeEquation | null>();
  for (const row of system.initial ?? []) {
    const pk = row.variable;
    if (!pk) continue;
    const previous = rows.get(pk);
    if (previous === null) continue;
    // Flattened instances can share a source key. Conflicting symbols cannot be disambiguated
    // by their source identity, while an assignment overrides a value for the same symbol.
    if (previous && (previous.lhs !== row.lhs || previous.origin === row.origin)) {
      rows.set(pk, null);
    } else if (!previous || row.origin === "initial_assignment") {
      rows.set(pk, row);
    }
  }
  const indexed = { states, rows };
  initialRows.set(system, indexed);
  return indexed;
}

/** Recognize the native LaTeX number spellings without evaluating or rounding the formula. */
function literalValue(equation: OdeEquation): string | undefined {
  if (equation.origin !== "initial_value" || equation.lines.length !== 1) return;
  const latex = equation.lines[0]!;
  if (latex.length > 64) return;
  if (/^-?\d+(?:\.\d+)?$/.test(latex)) return latex;
  if (latex === "\\mathrm{NaN}") return "NaN";
  if (latex === "\\infty" || latex === "-\\infty") return latex.startsWith("-") ? "-∞" : "∞";
  const scientific = /^(-?\d+(?:\.\d+)?) \\times 10\^\{(-?\d+)\}$/.exec(latex);
  if (scientific) return `${scientific[1]}e${scientific[2]}`;
  const powerOfTen = /^(-?)10\^\{(-?\d+)\}$/.exec(latex);
  if (powerOfTen) return `${powerOfTen[1]}1e${powerOfTen[2]}`;
}

/** Only native rows determine the value, including any unit or quantity conversions. A known,
 * unambiguous state with no row is unspecified. Unbound and ambiguous rows stay in Math. */
export function initialValueFor(
  system: OdeSystem | null,
  pk: string | null | undefined,
): InitialValue | undefined {
  if (!system || !pk) return;
  const { states, rows } = indexInitialRows(system);
  const uniqueState = states.get(pk);
  const equation = rows.get(pk);
  if (uniqueState === false || equation === null) return;
  if (!equation) return uniqueState ? missing : undefined;
  const cached = initialValues.get(equation);
  if (cached) return cached;
  const value = literalValue(equation);
  const result: InitialValue =
    value === undefined ? { kind: "expression", equation } : { kind: "literal", value };
  initialValues.set(equation, result);
  return result;
}

/** Initial expressions preview the source math. Keep the symbol formatting and remove links
 * because the compact hint is itself a button. Bound the total input before passing it to KaTeX. */
export function initialExpressionLatex(equation: OdeEquation, limit: number): string | undefined {
  let length = 0;
  for (const line of equation.lines) {
    length += line.length + 1;
    if (length > limit) return;
  }
  return equation.lines.join(" ").replaceAll(/\\htmlData\{pk=[^}]*\}/g, "");
}

export function equationLhs(equation: OdeEquation): string {
  return equation.origin === "initial_value" || equation.origin === "initial_assignment"
    ? `${equation.lhs}(0)`
    : equation.lhs;
}
