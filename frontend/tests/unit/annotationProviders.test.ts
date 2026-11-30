import { afterEach, describe, it, expect, vi } from "vitest";
import { resolveAnnotation } from "@/api/annotationProviders";
afterEach(() => vi.unstubAllGlobals());
function answer(body: unknown) {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }),
    );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
describe("direct annotation providers", () => {
  it("preserves ontology descriptions, synonyms, cross references and offline collection metadata", async () => {
    const fetch = answer({
      _embedded: {
        terms: [
          {
            obo_id: "GO:0040029",
            iri: "http://purl.obolibrary.org/obo/GO_0040029",
            label: "epigenetic regulation",
            description: ["A heritable regulation of gene expression."],
            synonyms: ["epigenetics"],
            obo_xref: [
              {
                database: "Reactome",
                id: "R-HSA-212165",
                url: "https://reactome.org/content/detail/R-HSA-212165",
              },
            ],
          },
        ],
      },
    });
    const result = await resolveAnnotation("http://identifiers.org/go/GO:0040029");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.collection?.name).toBe("Gene Ontology");
    expect(result.identifier).toBe("GO:0040029");
    expect(result.providers?.length).toBeGreaterThan(0);
    expect(result.ontology?.description).toContain("heritable");
    expect(result.ontology?.synonyms).toEqual(["epigenetics"]);
    expect(result.ontology?.xrefs?.[0]?.url).toContain("reactome.org");
  });
  it("keeps UniProt protein names, functions, synonyms and organism fields", async () => {
    answer({
      uniProtkbId: "LACI_ECOLI",
      proteinDescription: {
        recommendedName: { fullName: { value: "Lactose operon repressor" } },
        alternativeNames: [{ fullName: { value: "Lac repressor" } }],
      },
      organism: { scientificName: "Escherichia coli" },
      genes: [{ geneName: { value: "lacI" } }],
      sequence: { length: 360 },
      comments: [{ commentType: "FUNCTION", texts: [{ value: "Represses the lactose operon." }] }],
    });
    const result = await resolveAnnotation("urn:miriam:uniprot:P03023");
    expect(result.collection?.name).toBe("UniProt Knowledgebase");
    expect(result.uniprot?.function).toContain("lactose operon");
    expect(result.uniprot?.genes).toEqual(["lacI"]);
    expect(result.ontology?.synonyms).toEqual(["Lac repressor"]);
  });
  it("normalizes embedded ChEBI identifiers and retains chemical properties", async () => {
    answer({
      _embedded: {
        terms: [
          {
            obo_id: "CHEBI:15377",
            iri: "http://purl.obolibrary.org/obo/CHEBI_15377",
            label: "water",
            annotation: { formula: ["H2O"], charge: ["0"], mass: ["18.015"] },
          },
        ],
      },
    });
    const result = await resolveAnnotation("urn:miriam:obo.chebi:CHEBI%3A15377");
    expect(result.identifier).toBe("CHEBI:15377");
    expect(result.chebi).toMatchObject({
      formula: "H2O",
      charge: 0,
      mass: "18.015",
      structure: true,
    });
  });
});
