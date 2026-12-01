import type { OdeFormat } from "@/api/client";
import type { Model } from "@/api/types";

export interface CodeReference {
  start: number;
  end: number;
  pk: string;
  role?: "initial" | "derivative";
}

export interface CodeBindings {
  lines: Map<number, CodeReference[]>;
  first: Map<string, number>;
}

type Names = Map<string, string | null>;
const IDENTIFIER = "[A-Za-z_][A-Za-z0-9_]*";
const IDENTIFIERS = /(?<![A-Za-z0-9_.])[A-Za-z_][A-Za-z0-9_]*/g;
const ARRAY_SLOT = /(?<![A-Za-z0-9_.])(dx|x|p)\[\[?(\d+)\]\]?/g;
const BINDING = new RegExp(`^\\s*(${IDENTIFIER})\\s*(?:=|<-)\\s*([xp])\\[\\[?(\\d+)\\]\\]?\\s*$`);
const ASSIGNMENT = new RegExp(`^\\s*(${IDENTIFIER})\\s*(?:=|<-)\\s*(.*)$`);
const MODEL_SCOPES = new Set(["initial_values", "f_dxdt", "f!", "f_y"]);

function identify(names: Names, name: string, value: string): void {
  const existing = names.get(name);
  names.set(name, existing === undefined || existing === value ? value : null);
}

function modelNames(model: Model): Names {
  const names: Names = new Map();
  for (const list of [
    model.listOfSpecies,
    model.listOfCompartments,
    model.listOfParameters,
    model.listOfReactions,
    model.listOfFunctionDefinitions,
    model.listOfEvents,
    ...(model.listOfReactions ?? []).flatMap((reaction) => [
      reaction.listOfReactants,
      reaction.listOfProducts,
    ]),
  ]) {
    for (const element of list ?? []) {
      if (element.id) identify(names, element.id, element.pk);
    }
  }
  return names;
}

function links(): CodeBindings {
  return { lines: new Map(), first: new Map() };
}

function add(
  references: CodeBindings,
  row: number,
  start: number,
  end: number,
  pk: string,
  role?: CodeReference["role"],
): void {
  const ref = role ? { start, end, pk, role } : { start, end, pk };
  const line = references.lines.get(row);
  if (line) line.push(ref);
  else references.lines.set(row, [ref]);
  if (!references.first.has(pk)) references.first.set(pk, row);
}

interface Slot {
  id: string;
  row: number;
  start: number;
}

type Inventories = Record<"X" | "P" | "Y", Slot[]>;

/** The exported ID vectors describe array slots before target-specific name sanitization. */
function inventories(lines: readonly string[]): Inventories {
  const result: Inventories = { X: [], P: [], Y: [] };
  for (let row = 0; row < lines.length; row++) {
    const header = /^(?:const )?([XPY])IDS\s*(?:=|<-)\s*(?:\[|c\()\s*$/.exec(lines[row]!);
    if (!header) continue;
    const kind = header[1] as keyof Inventories;
    const slots: Slot[] = [];
    for (row++; row < lines.length; row++) {
      const text = lines[row]!;
      if (/^\s*[\])]\s*$/.test(text)) {
        result[kind] = slots;
        break;
      }
      const entry = /^\s*"([A-Za-z_][A-Za-z0-9_]*)"\s*,?\s*(?:#.*)?$/.exec(text);
      if (!entry) break;
      slots.push({ id: entry[1]!, row, start: text.indexOf('"') + 1 });
    }
  }
  return result;
}

interface BodyLine {
  row: number;
  text: string;
  scope: string;
}

/** Hide strings and comments without changing the character positions of executable tokens. */
function bodyLines(lines: readonly string[], format: OdeFormat): BodyLine[] {
  const result: BodyLine[] = [];
  let scope = "";
  let quote = "";
  for (let row = 0; row < lines.length; row++) {
    const line = lines[row]!;
    if (!quote) {
      const header = /^(?:(?:def|function)\s+([\w!]+)\(|(\w+)\s*<-\s*function\()/.exec(line);
      if (header) {
        scope = header[1] ?? header[2] ?? "";
        continue;
      }
      if (/^(?:end\b|\})/.test(line)) scope = "";
    }
    if (!MODEL_SCOPES.has(scope)) continue;
    let visible = "";
    for (let offset = 0; offset < line.length; offset++) {
      const char = line[offset]!;
      if (quote) {
        if (char === "\\" && offset + 1 < line.length) {
          visible += "  ";
          offset++;
        } else if (line.startsWith(quote, offset)) {
          visible += " ".repeat(quote.length);
          offset += quote.length - 1;
          quote = "";
        } else visible += " ";
      } else {
        if (char === "#") break;
        if (char !== '"' && char !== "'") {
          visible += char;
          continue;
        }
        const triple = char.repeat(3);
        quote = format !== "r" && line.startsWith(triple, offset) ? triple : char;
        visible += " ".repeat(quote.length);
        offset += quote.length - 1;
      }
    }
    result.push({ row, text: visible, scope });
  }
  return result;
}

/** The output vectors expose the emitted names of the state and assigned variables. */
function vector(
  body: readonly BodyLine[],
  scope: string,
  opening: RegExp,
  slots: readonly Slot[],
  aliases: Names,
): void {
  for (let row = 0; row < body.length; row++) {
    const current = body[row]!;
    if (current.scope !== scope) continue;
    const start = opening.exec(current.text);
    if (!start) continue;
    let text = current.text.slice(start[0].length);
    const fragments: string[] = [];
    let end = text.search(/[\])]/);
    while (end < 0 && body[row + 1]?.scope === scope) {
      fragments.push(text);
      text = body[++row]!.text;
      end = text.search(/[\])]/);
    }
    if (end < 0) return;
    fragments.push(text.slice(0, end));
    const members = fragments
      .join("")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (members.length === slots.length && members.every((id) => /^\w+$/.test(id))) {
      members.forEach((member, pos) => identify(aliases, member, slots[pos]!.id));
    }
    return;
  }
}

/** Verify local parameter aliases against their use in the owning generated rate. */
function bindLocals(model: Model, body: readonly BodyLine[], aliases: Names, names: Names): void {
  const reactions = new Map(
    (model.listOfReactions ?? []).map((reaction) => [reaction.id, reaction]),
  );
  const used = new Map<string, Set<string>>();
  for (const line of body) {
    if (line.scope !== "f_y") continue;
    const assignment = ASSIGNMENT.exec(line.text);
    if (!assignment) continue;
    const id = aliases.get(assignment[1]!);
    if (!id || !reactions.has(id)) continue;
    const ids = used.get(id) ?? new Set<string>();
    for (const match of assignment[2]!.matchAll(IDENTIFIERS)) {
      const variable = aliases.get(match[0]);
      if (variable && !names.has(variable)) ids.add(variable);
    }
    used.set(id, ids);
  }
  for (const [id, reaction] of reactions) {
    if (!id) continue;
    const variables = used.get(id);
    if (!variables) continue;
    for (const local of reaction.kineticLaw?.listOfLocalParameters ?? []) {
      if (!local.id) continue;
      const prefix = `${id}_${local.id}`;
      const candidates = [...variables].filter(
        (candidate) => candidate.startsWith(prefix) && /^_*$/.test(candidate.slice(prefix.length)),
      );
      if (candidates.length === 1) identify(names, candidates[0]!, local.pk);
    }
  }
}

function executableBindings(
  lines: readonly string[],
  format: OdeFormat,
  model: Model,
  names: Names,
): CodeBindings {
  const slots = inventories(lines);
  const body = bodyLines(lines, format);
  const aliases: Names = new Map();
  const base = format === "julia" || format === "r" ? 1 : 0;
  for (const line of body) {
    const binding = BINDING.exec(line.text);
    if (!binding) continue;
    const slot = (binding[2] === "x" ? slots.X : slots.P)[Number(binding[3]) - base];
    if (slot) identify(aliases, binding[1]!, slot.id);
  }
  vector(
    body,
    "initial_values",
    /^\s*x0\s*(?:=|<-)\s*(?:(?:np|jnp)\.array\(\[|Float64\[|c\()/,
    slots.X,
    aliases,
  );
  vector(
    body,
    "f_y",
    /^\s*(?:return\s+(?:(?:np|jnp)\.array\(\[|Float64\[)|as\.numeric\(c\()/,
    slots.Y,
    aliases,
  );
  bindLocals(model, body, aliases, names);
  const references = links();
  for (const { row, text, scope } of body) {
    const role = scope === "initial_values" ? "initial" : undefined;
    for (const hit of text.matchAll(IDENTIFIERS)) {
      const start = hit.index;
      const end = start + hit[0].length;
      if (text[start - 1] === "." || text[end] === ".") continue;
      const id = aliases.get(hit[0]);
      const pk = id && names.get(id);
      if (pk) add(references, row, start, end, pk, role);
    }
    for (const hit of text.matchAll(ARRAY_SLOT)) {
      const slot = (hit[1] === "p" ? slots.P : slots.X)[Number(hit[2]) - base];
      const pk = slot && names.get(slot.id);
      if (pk)
        add(
          references,
          row,
          hit.index,
          hit.index + hit[0].length,
          pk,
          hit[1] === "dx" ? "derivative" : role,
        );
    }
    references.lines.get(row)?.sort((left, right) => left.start - right.start);
  }
  for (const slot of [...slots.X, ...slots.P, ...slots.Y]) {
    const pk = names.get(slot.id);
    if (pk) add(references, slot.row, slot.start, slot.start + slot.id.length, pk);
  }
  return references;
}

interface SymbolNode {
  children: Map<string, SymbolNode>;
  pk?: string | null;
}

function symbolTrie(symbols: Names): SymbolNode {
  const root: SymbolNode = { children: new Map() };
  for (const [symbol, pk] of symbols) {
    if (!pk) continue;
    let current = root;
    for (const char of symbol) {
      let child = current.children.get(char);
      if (!child) {
        child = { children: new Map() };
        current.children.set(char, child);
      }
      current = child;
    }
    current.pk = pk;
  }
  return root;
}

function bindMath(
  line: string,
  row: number,
  start: number,
  end: number,
  symbols: SymbolNode,
  references: CodeBindings,
  role: CodeReference["role"],
): void {
  const word = /[A-Za-z0-9_]/;
  for (let offset = start; offset < end; offset++) {
    const before = line[offset - 1] ?? "";
    if (offset > start && (word.test(before) || before === "\\")) continue;
    let node: SymbolNode | undefined = symbols;
    let match: { end: number; pk: string } | undefined;
    for (let cursor = offset; cursor < end; cursor++) {
      node = node.children.get(line[cursor]!);
      if (!node) break;
      if (node.pk && (cursor + 1 === end || !word.test(line[cursor + 1] ?? ""))) {
        match = { end: cursor + 1, pk: node.pk };
      }
    }
    if (match) {
      add(references, row, offset, match.end, match.pk, role);
      offset = match.end - 1;
    }
  }
}

/** Document formats print an explicit symbol and ID pair in generated model tables. */
const DOCUMENT_ROWS = {
  latex: /^\s*\$([^$]+)\$\s*&\s*\\texttt\{([A-Za-z0-9_\\]+)\}\s*&/,
  typst: /^\s*\[\$([^$]+)\$\],\s*\[`([A-Za-z0-9_]+)`\],/,
  markdown: /^\|\s*\$([^$]+)\$\s*\|\s*`([A-Za-z0-9_]+)`\s*\|/,
} as const;

function documentBindings(
  lines: readonly string[],
  format: keyof typeof DOCUMENT_ROWS,
  names: Names,
): CodeBindings {
  const symbols: Names = new Map();
  let firstTableRow = lines.length;
  for (let row = 0; row < lines.length; row++) {
    const binding = DOCUMENT_ROWS[format].exec(lines[row]!);
    if (!binding) continue;
    const id = binding[2]!.replaceAll("\\_", "_");
    const pk = names.get(id);
    if (!pk) continue;
    firstTableRow = Math.min(row, firstTableRow);
    identify(symbols, binding[1]!, pk);
  }
  const trie = symbolTrie(symbols);
  const references = links();
  let block: "$" | "$$" | "align" | "" = "";
  let functions = false;
  let initial = false;
  for (let row = firstTableRow; row < lines.length; row++) {
    const original = lines[row]!;
    const comment =
      format === "latex"
        ? original.search(/(?<!\\)%/)
        : format === "typst"
          ? original.indexOf("//")
          : -1;
    const line = comment < 0 ? original : original.slice(0, comment);
    const heading = /^(?:\\subsection\{([^}]+)\}|== (.+)|### (.+))$/.exec(line);
    if (heading) {
      functions = /^function/i.test(heading[1] ?? heading[2] ?? heading[3] ?? "");
      initial = false;
    }
    if (line.startsWith("The initial assignments set the values at ")) initial = true;
    if (line.startsWith("The assignment rules hold at every time ")) initial = false;
    const role = initial ? "initial" : undefined;
    if (functions || /^\s*(?:%|\/\/)/.test(line)) continue;
    if (format === "latex" && /\\begin\{align\*?\}/.test(line)) {
      block = "align";
      continue;
    }
    if (format === "latex" && /\\end\{align\*?\}/.test(line)) {
      block = "";
      continue;
    }
    if (block === "align") {
      bindMath(line, row, 0, line.length, trie, references, role);
      continue;
    }
    let start = 0;
    for (const token of line.matchAll(/(?<!\\)\$\$?/g)) {
      if (block) {
        if (token[0] !== block) continue;
        bindMath(line, row, start, token.index, trie, references, role);
        block = "";
      } else block = token[0] as "$" | "$$";
      start = token.index + token[0].length;
    }
    if (block) bindMath(line, row, start, line.length, trie, references, role);
  }
  return references;
}

export function bindCode(
  lines: readonly string[],
  format: OdeFormat,
  model: Model | null | undefined,
): CodeBindings {
  if (!model) return links();
  const names = modelNames(model);
  if (format === "antimony") return antimonyBindings(lines, model, names);
  return format === "latex" || format === "typst" || format === "markdown"
    ? documentBindings(lines, format, names)
    : executableBindings(lines, format, model, names);
}

/** Link only identifiers inside the verified main module, excluding metadata and child scopes. */
function antimonyBindings(lines: readonly string[], model: Model, names: Names): CodeBindings {
  const result = links();
  let main = false;
  let comment = false;
  for (let row = 0; row < lines.length; row++) {
    const source = lines[row]!;
    const characters = source.split("");
    let quoted = false;
    for (let i = 0; i < source.length; i++) {
      if (comment) {
        characters[i] = " ";
        if (source.startsWith("*/", i)) {
          characters[i + 1] = " ";
          i++;
          comment = false;
        }
      } else if (quoted) {
        characters[i] = " ";
        if (source[i] === "\\") {
          characters[++i] = " ";
        } else if (source[i] === '"') quoted = false;
      } else if (source.startsWith("//", i)) {
        characters.fill(" ", i);
        break;
      } else if (source.startsWith("/*", i)) {
        characters[i] = characters[i + 1] = " ";
        i++;
        comment = true;
      } else if (source[i] === '"') {
        characters[i] = " ";
        quoted = true;
      }
    }
    const text = characters.join("");
    const module = /^\s*model\s+(\*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(text);
    if (module) {
      main = module[1] === "*" && module[2] === model.id;
      continue;
    }
    if (/^\s*(?:end|function)\b/.test(text)) {
      main = false;
      continue;
    }
    if (!main) continue;
    let offset = 0;
    for (const statement of text.split(";")) {
      const role = ASSIGNMENT.test(statement) ? "initial" : undefined;
      for (const match of statement.matchAll(IDENTIFIERS)) {
        const pk = names.get(match[0]);
        const start = offset + match.index;
        if (pk) add(result, row, start, start + match[0].length, pk, role);
      }
      offset += statement.length + 1;
    }
  }
  return result;
}
