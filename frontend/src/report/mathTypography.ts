/** Presentation of generated SBML identifiers. A double underscore is shown as a namespace
 * separator, without inferring a tissue, changing an ID, or manufacturing an element link. */
const TEXT = String.raw`(?:[A-Za-z0-9_]|\\_)+`;
const GREEK = [
  "alpha",
  "beta",
  "gamma",
  "delta",
  "epsilon",
  "zeta",
  "eta",
  "theta",
  "iota",
  "kappa",
  "lambda",
  "mu",
  "nu",
  "xi",
  "pi",
  "rho",
  "sigma",
  "tau",
  "upsilon",
  "phi",
  "chi",
  "psi",
  "omega",
  "Gamma",
  "Delta",
  "Theta",
  "Lambda",
  "Xi",
  "Pi",
  "Sigma",
  "Upsilon",
  "Phi",
  "Psi",
  "Omega",
];
const greekCommands = new Map(GREEK.map((name) => [name, `\\${name}`]));
greekCommands.set("epsilon", "\\varepsilon");
greekCommands.set("phi", "\\varphi");
greekCommands.set("omicron", "o");
const greekNames = new Map(
  [...greekCommands]
    .filter(([, command]) => command.startsWith("\\"))
    .map(([name, command]) => [command, name]),
);

const nativeSymbol = new RegExp(
  String.raw`(\\(?:mathrm|mathit)\{${TEXT}\}|\\(?:${[...greekNames.keys()].map((name) => name.slice(1)).join("|")})|[A-Za-z])_\{\\(?:mathrm|mathit)\{(${TEXT})\}\}`,
  "g",
);
const textSymbol = new RegExp(String.raw`\\(?:mathrm|mathit)\{(${TEXT})\}`, "g");

function text(value: string): string {
  return `\\mathrm{${value.replaceAll("_", "\\_")}}`;
}
function decode(value: string): string {
  return value.replaceAll("\\_", "_");
}

function localSymbol(id: string): string {
  // Preserve literal local names. Greek or trailing-digit shorthand could collapse two
  // distinct IDs, such as LI__omicron / LI__o or LI__S2 / LI__S_2.
  const split = id.indexOf("_");
  const base = split < 0 ? id : id.slice(0, split);
  const suffix = split < 0 ? null : id.slice(split + 1);
  if (!base || suffix === "") return text(id);
  const symbol = text(base);
  return suffix === null ? symbol : `${symbol}_{${text(suffix)}}`;
}

function qualified(id: string, renderLocal = localSymbol): string | null {
  if (!id.includes("__") || id.includes("___")) return null;
  const parts = id.split("__");
  if (parts.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part))) return null;
  const local = parts.pop()!;
  // A namespace separator is part of the identifier, not a relation. Negative spacing
  // around a relation colon overlaps letters in subscripts, where relation glue is absent.
  return `\\mathord{${[...parts.map(text), renderLocal(local)].join("\\mathord{:}")}}`;
}

export function mathTypography(latex: string): string {
  // The core normally splits an identifier at its first underscore, e.g.
  // LI__icg_bi becomes \mathrm{LI}_{\mathrm{\_icg\_bi}}. Recombine that atom first.
  const symbols = latex.replace(nativeSymbol, (original, base: string, suffix: string) => {
    // A generated rate uses v_{FULL_REACTION_ID}. Keep that rate wrapper and format its
    // text argument below; moving the prefix outside it would require reaction provenance.
    if (base === "v" && !decode(suffix).startsWith("_")) return original;
    const name =
      base.startsWith("\\mathrm{") || base.startsWith("\\mathit{")
        ? decode(base.slice(base.indexOf("{") + 1, -1))
        : (greekNames.get(base) ?? base);
    return qualified(`${name}_${decode(suffix)}`) ?? original;
  });
  return symbols
    .replace(textSymbol, (original, id: string) => qualified(decode(id), text) ?? original)
    .replaceAll("\\mathit{", "\\mathrm{");
}
