import { afterEach, describe, expect, it, vi } from "vitest";

import { resetAnnotationCache, resolveAnnotation } from "@/api/annotations";
import * as client from "@/api/client";
import { searchReport } from "@/report/global-search";
import { ReportIndex } from "@/report/index";
import { matches } from "@/report/search";
import { ValidationIndex } from "@/report/validationIndex";

import { loadReport, withIssues } from "./fixtures";

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof client>()),
  getAnnotationResource: vi.fn(),
}));

afterEach(() => {
  resetAnnotationCache();
  vi.mocked(client.getAnnotationResource).mockReset();
});

describe("global report search", () => {
  it("finds numeric attributes and annotation resources as well as identifiers", async () => {
    const report = loadReport("repressilator");
    const species = report.models![0]!.listOfSpecies![0]!;
    species.initialAmount = 9876.543;
    const index = new ReportIndex(report);
    const numeric = await searchReport(index, "9876.543");
    expect(numeric.hits.some((hit) => hit.pk === species.pk && hit.kind === "element")).toBe(true);
    const annotation = await searchReport(index, "P03023");
    expect(annotation.hits.some((hit) => hit.pk.endsWith("Species:PX"))).toBe(true);
    const exact = await searchReport(index, "PX", { limit: 3 });
    expect(exact.hits[0]?.label).toBe("PX");
  });

  it("finds previously resolved annotation text without fetching any resources during search", async () => {
    const report = loadReport("repressilator");
    const species = report.models![0]!.listOfSpecies![0]!;
    const resource = "urn:cached-annotation";
    species.cvterms = [
      {
        qualifier: "BQB_IS",
        resources: ["urn:unresolved-annotation"],
        nested: [{ qualifier: "BQB_IS_DESCRIBED_BY", resources: [resource] }],
      },
    ];
    const index = new ReportIndex(report);
    const label = "distinctive ontology label";
    const description = "distinctive annotation description";
    const synonym = "distinctive ontology synonym";
    const proteinFunction = "distinctive protein function";
    expect((await searchReport(index, label)).hits).toHaveLength(0);
    expect(client.getAnnotationResource).not.toHaveBeenCalled();

    vi.mocked(client.getAnnotationResource).mockResolvedValue({
      resource,
      ontology: { label, description, synonyms: [synonym] },
      uniprot: { function: proteinFunction },
    });
    await resolveAnnotation(resource);

    for (const query of [label, description, synonym, proteinFunction]) {
      const found = await searchReport(index, query, { collectMatches: true });
      expect(found.hits).toMatchObject([{ pk: species.pk, kind: "element" }]);
      expect(found.matches?.get(null)?.rows.has(species.pk)).toBe(true);
    }
    expect(client.getAnnotationResource).toHaveBeenCalledTimes(1);
  });

  it("locates an anonymous equation by content without requiring an element identifier", async () => {
    const report = loadReport("repressilator");
    report.odeSystem = {
      functions: [
        { variable: null, lhs: "f(x)", lines: ["unique_formula_needle"], origin: "function" },
      ],
    };
    const index = new ReportIndex(report, "model.xml");
    const found = await searchReport(index, "unique_formula_needle");
    expect(found.hits).toHaveLength(1);
    expect(found.hits[0]).toMatchObject({
      kind: "equation",
      pk: index.mainModel!.pk,
      entry: "model.xml",
      equation: { field: "functions", position: 0 },
    });
  });

  it("searches every supplied archive entry and validation messages", async () => {
    const first = loadReport("repressilator");
    const second = loadReport("repressilator");
    second.models![0]!.listOfSpecies![0]!.name = "unique_companion_name";
    const indexes = ReportIndex.forEntries({
      "main.xml": { report: first },
      "companion.xml": { report: second },
    });
    const main = indexes.get("main.xml")!;
    const companion = await searchReport(main, "unique_companion_name");
    expect(companion.hits.some((hit) => hit.entry === "companion.xml")).toBe(true);
    const validation = new ValidationIndex(
      main,
      withIssues([
        { pk: main.mainModel!.pk, severity: "warning", message: "unique_validation_message" },
      ]),
    );
    const issues = await searchReport(main, "unique_validation_message", { validation });
    expect(issues.hits[0]).toMatchObject({ kind: "validation", pk: main.mainModel!.pk });
  });

  it("bounds rendered results while counting matches and keeps equations discoverable", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    const found = await searchReport(index, "reaction", { limit: 6 });
    expect(found.total).toBeGreaterThan(found.hits.length);
    expect(found.hits.length).toBeLessThanOrEqual(6);
    expect(found.hits.some((hit) => hit.kind === "element")).toBe(true);
    expect(found.hits.some((hit) => hit.kind === "equation")).toBe(true);
  });

  it("collects relevant equation positions and owners independently of the popup quota", async () => {
    const report = loadReport("repressilator");
    const [first, derived, unrelated] = report.models![0]!.listOfSpecies!;
    const query = "unique selected attribute";
    first!.name = query;
    report.odeSystem = {
      odes: [
        {
          variable: derived!.pk,
          lhs: "dy/dt",
          lines: [`\\htmlData{pk=${first!.pk}}{x}`],
          origin: "reactions",
        },
        {
          variable: unrelated!.pk,
          lhs: "dz/dt",
          lines: [`\\htmlData{pk=${derived!.pk}}{y}`],
          origin: "reactions",
        },
        { variable: first!.pk, lhs: "dx/dt", lines: ["0"], origin: "reactions" },
      ],
    };
    const index = new ReportIndex(report);
    const found = await searchReport(index, query, { collectMatches: true, limit: 0 });
    expect(found.hits).toEqual([]);
    expect(found.total).toBe(1);
    const all = found.matches?.get(null);
    expect(all?.equations.get("odes")).toEqual(new Set([0, 2]));
    expect(all?.rows).toEqual(new Set([first!.pk, derived!.pk]));
    expect(all?.elements).toEqual(all?.rows);
    expect(await searchReport(index, query, { limit: 0 })).toEqual({ hits: [], total: 1 });
  });

  it("folds nested matches onto their own archive entry's table row", async () => {
    const first = loadReport("repressilator");
    const second = loadReport("repressilator");
    const reaction = second.models![0]!.listOfReactions![0]!;
    const nested = reaction.kineticLaw!;
    nested.cvterms = [{ qualifier: "BQB_IS", resources: ["urn:companion-only-term"] }];
    const indexes = ReportIndex.forEntries({
      "main.xml": { report: first },
      "companion.xml": { report: second },
    });
    const main = indexes.get("main.xml")!;
    const companion = indexes.get("companion.xml")!;
    const needle = "marker for companion kinetic law";
    const validation = new ValidationIndex(
      companion,
      withIssues([{ pk: nested.pk, severity: "warning", message: needle }]),
    );
    const otherValidation = new ValidationIndex(
      main,
      withIssues([{ pk: nested.pk, severity: "warning", message: "unrelated warning" }]),
    );
    const term = await searchReport(main, "urn:companion-only-term", { collectMatches: true });
    const issue = await searchReport(main, needle, {
      collectMatches: true,
      validations: [otherValidation, validation],
      validation,
    });
    expect(term.hits).toMatchObject([{ kind: "element", entry: "companion.xml", pk: nested.pk }]);
    expect(issue.hits).toMatchObject([
      { kind: "validation", entry: "companion.xml", pk: nested.pk },
    ]);
    expect(issue.total).toBe(1);
    for (const found of [term, issue]) {
      expect(found.matches?.get("main.xml")?.rows).toEqual(new Set());
      expect(found.matches?.get("companion.xml")?.elements).toEqual(
        new Set([nested.pk, reaction.pk]),
      );
      expect(found.matches?.get("companion.xml")?.rows).toEqual(new Set([reaction.pk]));
    }
  });

  it("matches the visible math symbols and event labels without matching link attributes", async () => {
    const report = loadReport("repressilator");
    const reaction = report.models![0]!.listOfReactions![0]!;
    reaction.kineticLaw!.math = {
      formula: "raw_formula_marker",
      latex: "\\mathrm{authored} \\mathrm{math}",
    };
    report.odeSystem = {
      reactions: [
        {
          variable: reaction.pk,
          lhs: "v",
          lines: ["\\htmlData{pk=private_navigation_key}{\\mathrm{displayed}\\,\\mathrm{math}}"],
          origin: "reaction",
        },
      ],
      events: [
        {
          label: "event label sentinel",
          trigger: "t > 10",
          initialValue: false,
          persistent: true,
          useValuesFromTriggerTime: true,
        },
      ],
    };
    const index = new ReportIndex(report);
    for (const term of ["raw_formula_marker", "authored math", "displayed math"]) {
      const found = await searchReport(index, term, { collectMatches: true });
      expect(found.matches?.get(null)?.rows).toEqual(new Set([reaction.pk]));
    }
    const event = await searchReport(index, "event label sentinel", { collectMatches: true });
    expect(event.hits).toMatchObject([
      { kind: "equation", equation: { field: "events", position: 0 } },
    ]);
    expect(event.matches?.get(null)?.rows.size).toBe(0);
    expect(await searchReport(index, "private_navigation_key")).toEqual({ hits: [], total: 0 });
  });

  it("cancels a superseded search between cooperative batches", async () => {
    const controller = new AbortController();
    const pending = searchReport(new ReportIndex(loadReport("repressilator")), "species", {
      signal: controller.signal,
      yieldEvery: 1,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("finds displayed qualified names in anonymous equations", async () => {
    const report = loadReport("repressilator");
    report.odeSystem = {
      odes: [
        {
          variable: null,
          lhs: String.raw`\mathrm{LI}_{\mathrm{\_icg\_bi}}`,
          lines: ["0"],
          origin: "reactions",
        },
      ],
    };
    const index = new ReportIndex(report);
    for (const query of ["LI:icg", "LI: icg_bi"]) {
      const found = await searchReport(index, query, { collectMatches: true });
      expect(found.hits).toMatchObject([
        { kind: "equation", pk: index.mainModel!.pk, equation: { field: "odes", position: 0 } },
      ]);
      expect(found.matches?.get(null)?.equations.get("odes")).toEqual(new Set([0]));
      expect(found.matches?.get(null)?.elements.size).toBe(0);
    }
  });

  it("does not advertise zero-rate ODEs as equations of a constraint-based model", async () => {
    const index = new ReportIndex(loadReport("fbc_constraints_v3"));
    const lhs = index.odeSystem!.reactions![0]!.lhs;
    const found = await searchReport(index, lhs);
    expect(found.hits.some((hit) => hit.kind === "equation")).toBe(false);
  });

  it("combines scoped terms and reports their actual match reasons", async () => {
    const report = loadReport("repressilator");
    const model = report.models![0]!;
    const compartment = model.listOfCompartments![0]!;
    compartment.name = "Reaction vessel";
    const px = model.listOfSpecies!.find((item) => item.id === "PX")!;
    px.initialAmount = 9876.543;
    const index = new ReportIndex(report);
    const scope = 'type:species compartment:"Reaction vessel" model:BIOMD0000000012';
    const found = await searchReport(index, `${scope} PX 9876.543`, { collectMatches: true });
    expect(found.hits).toMatchObject([{ kind: "element", pk: px.pk, reason: "ID + Field" }]);
    expect(found.matches?.get(null)?.rows).toEqual(new Set([px.pk]));
    expect(found.matches?.get(null)?.equations.get("odes")?.size).toBeGreaterThan(0);
    expect(matches(px, `${scope} PX "LacI protein"`, index)).toBe(true);
    const annotation = await searchReport(index, `${scope} http://identifiers.org/uniprot/P03023`);
    expect(annotation.hits).toContainEqual(
      expect.objectContaining({ kind: "element", pk: px.pk, reason: "Annotation" }),
    );
  });

  it("keeps case-distinct compartment IDs separate and uses actual reaction participants", async () => {
    const report = loadReport("repressilator");
    const model = report.models![0]!;
    const lower = model.listOfCompartments![0]!;
    model.listOfCompartments!.push({ ...lower, id: "Cell", pk: `${model.id}/Compartment:Cell` });
    const upper = model.listOfSpecies!.find((item) => item.id === "PZ")!;
    upper.compartment = "Cell";
    const index = new ReportIndex(report);
    const lowerRows = await searchReport(index, "type:species compartment:cell", {
      collectMatches: true,
      limit: 1,
    });
    const upperRows = await searchReport(index, "type:species compartment:Cell", {
      collectMatches: true,
    });
    expect(lowerRows.hits).toHaveLength(1);
    expect(lowerRows.matches?.get(null)?.rows.size).toBe(5);
    expect(lowerRows.matches?.get(null)?.rows.has(upper.pk)).toBe(false);
    expect(upperRows.matches?.get(null)?.rows).toEqual(new Set([upper.pk]));
    expect(upperRows.hits.find((result) => result.kind === "element")?.reason).toBe("Scope");
    const rates = await searchReport(index, "type:reaction compartment:cell Reaction1", {
      collectMatches: true,
    });
    expect(rates.matches?.get(null)?.rows.has(`${model.id}/Reaction:Reaction1`)).toBe(true);
  });

  it("does not give the main model's equations to a scoped model definition", async () => {
    const report = loadReport("model_definitions");
    const child = report.models!.find((item) => item.id === "m1")!;
    const species = child.listOfSpecies![0]!;
    report.odeSystem = { odes: [{ lhs: "synthetic", lines: ["0"], origin: "reaction" }] };
    const index = new ReportIndex(report);
    const main = await searchReport(index, "model:model_definitions synthetic", {
      collectMatches: true,
    });
    expect(main.matches?.get(null)?.equations.get("odes")).toEqual(new Set([0]));
    const sub = await searchReport(index, "model:m1 type:species", { collectMatches: true });
    expect(sub.matches?.get(null)?.rows).toEqual(new Set([species.pk]));
    expect(sub.matches?.get(null)?.equations.size).toBe(0);
  });
});
