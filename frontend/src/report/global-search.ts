import { peekAnnotation } from "@/api/annotations";
import type { CVTerm, OdeEquation, OdeEvent, SBase, SbmlType, ValidationIssue } from "@/api/types";
import { isElementType } from "@/data/sbmlTypes";
import type { OdeSection, ReportIndex } from "@/report/index";
import { elementLabel } from "@/report/label";
import { mathTypography } from "@/report/mathTypography";
import { isConstraintModel } from "@/report/model-math";
import { matchesSearchText } from "@/report/search";
import { parseReportSearch } from "@/report/search-query";
import { reportScope, type ReportScope } from "@/report/search-scope";
import type { ValidationIndex } from "@/report/validationIndex";
import type { AnnotationResource } from "@/types/annotation";

export interface SearchHit {
  key: string;
  kind: "element" | "equation" | "validation";
  pk: string;
  entry: string | null;
  model: string | null;
  type: SbmlType | null;
  label: string;
  detail: string;
  reason: string;
  equation?: { field: OdeSection; position: number };
}

export interface SearchResults {
  hits: SearchHit[];
  total: number;
  matches?: Map<string | null, SearchEntryMatches>;
}

export interface SearchEntryMatches {
  elements: Set<string>;
  rows: Set<string>;
  /** The original positions in each section of the report's ODE system. */
  equations: Map<OdeSection, Set<number>>;
}

const metadata = new WeakMap<SBase, string>();
const annotationTexts = new WeakMap<Readonly<AnnotationResource>, string>();
const validationTexts = new WeakMap<ValidationIssue, string>();
const METADATA_FIELDS = new Set(["cvterms", "math", "fbc", "comp", "history"]);
const OMIT = new Set(["xml", "annotationXml", "mathml", "presentationMathml", "contentMathml"]);
const EQUATION_LINK = /\\htmlData\{pk=([^},]+)\}/g;

/** Drop internal link attributes while keeping the typeset symbol that follows each link. */
function withoutMathLinks(latex: string): string {
  return latex.replace(/\\htmlData\{[^}]*\}/g, "");
}

/** Support LaTeX source as well as a search for the displayed text of its simple symbols. */
function presentedMath(latex: string): string {
  return mathTypography(latex)
    .replace(/\\(?:mathrm|mathit|mathsf|mathbf|boldsymbol|operatorname|text|mathord)\b/g, "")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\!/g, "")
    .replace(/\\_/g, "_")
    .replace(/\\(?:[,;:]|quad\b|qquad\b)/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Search displayed scalar attributes and annotations without duplicating whole model trees. */
function metadataText(element: SBase): string {
  const cached = metadata.get(element);
  if (cached !== undefined) return cached;
  const parts: string[] = [];
  function values(value: unknown, depth: number): void {
    if (depth > 8 || value === null || value === undefined) return;
    if (typeof value !== "object") {
      parts.push(String(value));
      return;
    }
    if (Array.isArray(value)) {
      for (const child of value) values(child, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (OMIT.has(key)) continue;
      parts.push(key);
      if (key === "latex" && typeof child === "string") {
        const latex = withoutMathLinks(child);
        parts.push(latex, presentedMath(latex));
      } else values(child, depth + 1);
    }
  }
  for (const [key, value] of Object.entries(element)) {
    if (OMIT.has(key)) continue;
    if (value !== null && typeof value !== "object") parts.push(key, String(value));
    else if (METADATA_FIELDS.has(key)) values(value, 0);
  }
  const text = parts.join(" ").toLowerCase();
  metadata.set(element, text);
  return text;
}

function annotationText(annotation: Readonly<AnnotationResource>): string {
  const cached = annotationTexts.get(annotation);
  if (cached !== undefined) return cached;
  const text = JSON.stringify(annotation).toLowerCase();
  annotationTexts.set(annotation, text);
  return text;
}

function validationText(issue: ValidationIssue): string {
  const cached = validationTexts.get(issue);
  if (cached !== undefined) return cached;
  const text = JSON.stringify(issue).toLowerCase();
  validationTexts.set(issue, text);
  return text;
}

/** Read resolved metadata separately from static element text so previous searches never hide a new resolve. */
function annotationMatches(terms: CVTerm[] | undefined, query: string): boolean {
  return (
    terms?.some(
      ({ qualifier, resources, nested }) =>
        qualifier.toLowerCase().includes(query) ||
        resources.some((uri) => {
          const annotation = peekAnnotation(uri);
          return (
            uri.toLowerCase().includes(query) ||
            (annotation !== undefined && annotationText(annotation).includes(query))
          );
        }) ||
        annotationMatches(nested, query),
    ) ?? false
  );
}

function termReason(index: ReportIndex, element: SBase, term: string): string | null {
  if (element.id?.toLowerCase().includes(term) || element.metaId?.toLowerCase().includes(term))
    return "ID";
  if (element.name?.toLowerCase().includes(term)) return "Name";
  if (annotationMatches(element.cvterms, term)) return "Annotation";
  if (matchesSearchText(element, term, index) || metadataText(element).includes(term))
    return "Field";
  return null;
}

function elementReason(index: ReportIndex, element: SBase, terms: string[]): string | null {
  if (!terms.length) return "Scope";
  if (terms.length === 1) return termReason(index, element, terms[0]!);
  const reasons = new Set<string>();
  for (const term of terms) {
    const reason = termReason(index, element, term);
    if (!reason) return null;
    reasons.add(reason);
  }
  return [...reasons].join(" + ");
}

function hit(
  index: ReportIndex,
  element: SBase,
  kind: SearchHit["kind"],
  reason: string,
  detail: string,
  suffix = "",
): SearchHit {
  return {
    key: JSON.stringify([index.location, element.pk, kind, suffix]),
    kind,
    pk: element.pk,
    entry: index.location,
    model: index.modelIdOf(element.pk),
    type: element.sbmlType ?? null,
    label: elementLabel(index, element.pk) ?? element.id ?? element.pk,
    detail,
    reason,
  };
}

/** A nested hit may be drawn directly in a full graph and still belongs to its owner's table row. */
function recordElement(index: ReportIndex, matches: SearchEntryMatches, pk: string): void {
  matches.elements.add(pk);
  const holder = index.holderOf(pk) ?? pk;
  matches.elements.add(holder);
  const type = index.get(holder)?.sbmlType;
  if (type && isElementType(type)) matches.rows.add(holder);
}

function equationSource(row: OdeEquation | OdeEvent): string {
  if ("lhs" in row) return `${row.lhs} = ${row.lines.join(" ")}`;
  return [
    row.label,
    row.trigger,
    row.delay,
    row.priority,
    ...(row.assignments ?? []).map(equationSource),
  ]
    .filter(Boolean)
    .join(" ");
}

function equationOwner(index: ReportIndex, row: OdeEquation | OdeEvent): SBase | undefined {
  if ("trigger" in row) return index.get(row.event ?? "");
  const owner = index.get(row.variable ?? "");
  if (owner) return owner;
  for (const match of row.lhs.matchAll(EQUATION_LINK)) {
    const linked = index.get(match[1]!);
    if (linked) return linked;
  }
  return undefined;
}

function equationUsesMatch(
  row: OdeEquation | OdeEvent,
  owner: SBase | undefined,
  source: string,
  direct: ReadonlySet<string>,
): boolean {
  if (owner && direct.has(owner.pk)) return true;
  if (
    "trigger" in row &&
    row.assignments?.some((assignment) => direct.has(assignment.variable ?? ""))
  )
    return true;
  for (const match of source.matchAll(EQUATION_LINK)) if (direct.has(match[1]!)) return true;
  return false;
}

function equationTextMatches(text: string, terms: string[]): boolean {
  const raw = text.toLowerCase();
  let visible: string | undefined;
  return terms.every((term) => {
    if (raw.includes(term)) return true;
    visible ??= presentedMath(text).toLowerCase();
    return visible.includes(term) || visible.includes(term.replace(/\s*:\s*/g, ":"));
  });
}

function hasScopedReference(index: ReportIndex, source: string, scope: ReportScope): boolean {
  for (const match of source.matchAll(EQUATION_LINK)) {
    const linked = index.get(match[1]!);
    if (linked && scope.matches(linked)) return true;
  }
  return false;
}

/** Results stay bounded; cooperative batches let a new keystroke cancel a large model search. */
export async function searchReport(
  index: ReportIndex,
  query: string,
  options: {
    signal?: AbortSignal;
    limit?: number;
    validation?: ValidationIndex | null;
    validations?: readonly ValidationIndex[];
    collectMatches?: boolean;
    yieldEvery?: number;
  } = {},
): Promise<SearchResults> {
  const { terms, scopes } = parseReportSearch(query);
  const q = terms.join(" ");
  const scoped = scopes.length > 0;
  const scopedObjects = scopes.some(({ kind }) => kind !== "model");
  const collected = options.collectMatches ? new Map<string | null, SearchEntryMatches>() : null;
  if (!q && !scoped)
    return collected ? { hits: [], total: 0, matches: collected } : { hits: [], total: 0 };
  const limit = Math.max(0, options.limit ?? 60);
  const quota = Math.ceil(limit / 3);
  const groups: Record<SearchHit["kind"], SearchHit[]> = {
    element: [],
    equation: [],
    validation: [],
  };
  let total = 0;
  let processed = 0;
  const entryScopes = new Map<ReportIndex, ReportScope>();
  function scopeFor(current: ReportIndex): ReportScope {
    let scope = entryScopes.get(current);
    if (!scope) {
      scope = reportScope(current, scopes);
      entryScopes.set(current, scope);
    }
    return scope;
  }

  function matchesFor(location: string | null): SearchEntryMatches | undefined {
    if (!collected) return undefined;
    let entry = collected.get(location);
    if (!entry) {
      entry = { elements: new Set(), rows: new Set(), equations: new Map() };
      collected.set(location, entry);
    }
    return entry;
  }

  function rank(result: SearchHit): number {
    if (!q) return 0;
    const label = result.label.toLowerCase();
    return label === q ? 2 : label.startsWith(q) ? 1 : 0;
  }
  function add(result: SearchHit): void {
    total++;
    if (!quota) return;
    const group = groups[result.kind];
    if (group.length >= quota && rank(result) <= rank(group[group.length - 1]!)) return;
    group.push(result);
    group.sort((a, b) => rank(b) - rank(a));
    if (group.length > quota) group.pop();
  }
  async function checkpoint(): Promise<void> {
    if (++processed % Math.max(1, options.yieldEvery ?? 400) === 0)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (options.signal?.aborted) throw new DOMException("Search cancelled", "AbortError");
  }
  if (options.signal?.aborted) throw new DOMException("Search cancelled", "AbortError");

  const validations = new Map(options.validations?.map((item) => [item.report.location, item]));
  if (options.validation) validations.set(options.validation.report.location, options.validation);
  const validationPks = new Map<string | null, Set<string>>();
  for (const [location, validation] of validations) {
    const entry = matchesFor(location);
    const scope = scopeFor(validation.report);
    const direct = entry ? new Set<string>() : undefined;
    if (direct) validationPks.set(location, direct);
    for (const [position, issue] of validation.issues.entries()) {
      const element = validation.report.get(issue.pk) ?? validation.report.document;
      if (scope.matches(element) && terms.every((term) => validationText(issue).includes(term))) {
        if (entry) recordElement(validation.report, entry, element.pk);
        direct?.add(element.pk);
        add(
          hit(
            validation.report,
            element,
            "validation",
            terms.length ? "Validation finding" : "Scope",
            `${issue.severity}: ${issue.message ?? ""}`.slice(0, 180),
            String(position),
          ),
        );
      }
      await checkpoint();
    }
  }

  for (const [location] of index.networkEntries()) {
    const current = location === index.location ? index : index.entry(location);
    if (!current) continue;
    const scope = scopeFor(current);
    const entry = matchesFor(location);
    // Keep this set separate from owners added later by a matching equation.
    const direct = entry ? (validationPks.get(location) ?? new Set<string>()) : undefined;
    for (const element of current.elements.values()) {
      const reason = scope.matches(element) ? elementReason(current, element, terms) : null;
      if (reason) {
        if (entry) recordElement(current, entry, element.pk);
        direct?.add(element.pk);
        add(hit(current, element, "element", reason, element.name ?? ""));
      }
      await checkpoint();
    }
    const system = current.odeSystem;
    if (
      !system ||
      !scope.matchesModel(current.equationModel) ||
      isConstraintModel(current.equationModel)
    )
      continue;
    for (const field of [
      "odes",
      "reactions",
      "assignments",
      "algebraic",
      "functions",
      "initial",
      "events",
    ] as const) {
      const positions = new Set<number>();
      for (const [position, row] of (system[field] ?? []).entries()) {
        const source = equationSource(row);
        const text = withoutMathLinks(source);
        const textual = equationTextMatches(text, terms);
        if (textual || direct?.size) {
          const owner = equationOwner(current, row);
          const ownerInScope = owner !== undefined && scope.matches(owner);
          const related = direct && equationUsesMatch(row, owner, source, direct);
          const inScope =
            !scopedObjects || ownerInScope || related || hasScopedReference(current, source, scope);
          if (entry && inScope && (textual || related)) {
            positions.add(position);
            if (owner && ownerInScope) recordElement(current, entry, owner.pk);
          }
          const element = owner ?? current.equationModel;
          if (textual && element && inScope && (terms.length || ownerInScope)) {
            add({
              ...hit(
                current,
                element,
                "equation",
                terms.length ? "Formula" : "Scope",
                text.slice(0, 180),
                `${field}:${position}`,
              ),
              equation: { field, position },
            });
          }
        }
        await checkpoint();
      }
      if (positions.size) entry?.equations.set(field, positions);
    }
  }
  const hits = Object.values(groups)
    .flat()
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, limit);
  return collected ? { hits, total, matches: collected } : { hits, total };
}
