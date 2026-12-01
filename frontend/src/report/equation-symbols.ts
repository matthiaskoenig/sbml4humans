import type { ObjectDirective } from "vue";

import type { SBase } from "@/api/types";
import type { ReportIndex } from "@/report/index";
import { elementLabel } from "@/report/label";
import { hasUnitsLatex } from "@/report/units";

export const EQUATION_SYMBOL = ".katex-html [data-pk]";
const MAX_LINKS = 12;

function decorate(root: HTMLElement, index: ReportIndex | null | undefined): void {
  if (!index) return;
  const exposed = new Set<Element>();
  const visuals = root.querySelector(".katex-html");
  if (!visuals) return;
  for (const symbol of root.querySelectorAll<HTMLElement>(EQUATION_SYMBOL)) {
    const pk = symbol.dataset.pk;
    if (!pk || !index.has(pk)) continue;
    symbol.tabIndex = 0;
    symbol.setAttribute("role", "button");
    symbol.setAttribute("aria-label", `Select ${elementLabel(index, pk) ?? pk}`);
    symbol.setAttribute("aria-keyshortcuts", "ArrowDown");
    for (
      let parent: Element | null = symbol;
      parent && parent !== visuals;
      parent = parent.parentElement
    )
      exposed.add(parent);
  }
  if (!exposed.size) return;
  // KaTeX's MathML still carries the formula. Expose only the additional interactive paths
  // in the visual tree so assistive technologies do not read every token twice.
  visuals.removeAttribute("aria-hidden");
  for (const parent of [visuals, ...exposed])
    for (const child of parent.children) {
      if (exposed.has(child)) child.removeAttribute("aria-hidden");
      else {
        child.setAttribute("aria-hidden", "true");
        // KaTeX positions fraction lines and struts in boxes that extend over the numerator.
        if (parent.classList.contains("vlist") || child.matches(".pstrut, .katex-strut, .vlist-s"))
          child.classList.add("pointer-events-none");
      }
    }
}

export const vEquationSymbols: ObjectDirective<HTMLElement, ReportIndex | null | undefined> = {
  mounted: (root, { value }) => decorate(root, value),
  updated: (root, { value }) => decorate(root, value),
};

export function equationSymbol(target: EventTarget | null): HTMLElement | null {
  const element = target as Element | null;
  return element?.nodeType === 1 ? element.closest<HTMLElement>(EQUATION_SYMBOL) : null;
}

export function symbolFacts(element: SBase): { label: string; value: string; latex?: boolean }[] {
  const facts: { label: string; value: string; latex?: boolean }[] = [];
  function add(label: string, value: number | string | null | undefined): void {
    if (value !== null && value !== undefined && value !== "")
      facts.push({ label, value: String(value) });
  }
  add("Source ID", element.id);
  add("Name", element.name);
  if ("units" in element && typeof element.units === "string") add("Declared units", element.units);
  if ("substanceUnits" in element) add("Substance units", element.substanceUnits);
  if ("derivedUnits" in element && hasUnitsLatex(element.derivedUnits))
    facts.push({ label: "Derived units", value: element.derivedUnits!, latex: true });
  if (element.sbmlType === "Species") {
    add("Initial amount", element.initialAmount);
    add("Initial concentration", element.initialConcentration);
  } else if (element.sbmlType === "Compartment") {
    add("Declared size", element.size);
  } else if (element.sbmlType === "Parameter" || element.sbmlType === "LocalParameter") {
    add("Declared value", element.value);
  }
  return facts;
}

function boundedLinks(
  index: ReportIndex,
  candidates: Iterable<string>,
): { pks: string[]; more: boolean } {
  const pks = new Set<string>();
  for (const pk of candidates) {
    if (index.has(pk)) pks.add(pk);
    if (pks.size > MAX_LINKS) return { pks: [...pks].slice(0, MAX_LINKS), more: true };
  }
  return { pks: [...pks], more: false };
}

export function equationDependencies(index: ReportIndex, pk: string) {
  function* reads(): Generator<string> {
    for (const { equation } of index.equationsOf(pk)) {
      for (const line of equation.lines) {
        for (const match of line.matchAll(/\\htmlData\{pk=([^},]+)\}/g)) yield match[1]!;
      }
    }
    for (const edge of index.references(pk)) {
      if (edge.kind === "math") yield edge.target;
    }
  }

  function* readers(): Generator<string> {
    for (const edge of index.referencedBy(pk)) {
      if (edge.kind === "math") yield edge.source;
    }
  }
  return { reads: boundedLinks(index, reads()), readers: boundedLinks(index, readers()) };
}
