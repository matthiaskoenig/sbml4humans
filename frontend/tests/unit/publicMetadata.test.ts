import { afterEach, describe, it, expect, vi } from "vitest";
import { getBioModelsModel, searchBioModels, getExamples } from "@/api/client";
const ID = "BIOMD0000000012";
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
describe("public provider contracts without an application API", () => {
  it("loads the frozen example index directly", async () => {
    const fetch = answer({ examples: [{ id: ID, name: "Repressilator", packages: [] }] });
    expect((await getExamples())[0]?.id).toBe(ID);
    expect(String(fetch.mock.calls[0]?.[0])).toContain("/data/examples.json");
    expect(String(fetch.mock.calls[0]?.[0])).not.toContain("/api/");
  });
  it("preserves provider search syntax, curation and canonical model identifiers", async () => {
    const fetch = answer({
      matches: 2,
      models: [
        { id: ID, name: "Repressilator", format: "SBML" },
        { id: "../../not-a-model", name: "bad" },
      ],
    });
    const result = await searchBioModels("GO:0006919 PMID:10659856", "non-curated", 20);
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.hostname).toBe("www.biomodels.org");
    expect(url.searchParams.get("query")).toBe(
      '(GO\\:0006919 10659856) AND curationstatus:"Non-curated"',
    );
    expect(result.models.map((item) => item.id)).toEqual([ID]);
    expect(result.offset).toBe(20);
  });
  it("browses curated ODE models with no text and a stable order beyond the first 50", async () => {
    const models = Array.from({ length: 1019 }, (_, i) => ({
      id: `BIOMD${String(i + 1).padStart(10, "0")}`,
      name: `ODE model ${i + 1}`,
    }));
    const fetch = answer({ models });
    const result = await searchBioModels("  ", "curated", 60, { odeOnly: true });
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/data/biomodels.json");
    expect(result.catalog).toBe(true);
    expect(result.models).toEqual(models.slice(60, 80));
    expect(result.total).toBe(1019);
    expect(result.offset).toBe(60);
    const last = await searchBioModels("", "curated", 1000, { odeOnly: true });
    expect(last.models).toEqual(models.slice(1000));
    const found = await searchBioModels("ODE model 1019", "curated", 0, { odeOnly: true });
    expect(found.models).toEqual([models.at(-1)]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("can browse all approaches and curation statuses without text", async () => {
    const fetch = answer({ matches: 0, models: [] });
    await searchBioModels("", "all", 0);
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("query")).toBe("*:*");
  });
  it("reads complete details from one provider response and preserves publication, annotations and files", async () => {
    const fetch = answer({
      publicationId: ID,
      name: "Repressilator",
      curationStatus: "CURATED",
      format: { name: "SBML", version: "L2V3" },
      description:
        "<p>Gene expression &amp; feedback.</p><img src=x onerror=alert(1)> Terms of use ignored",
      publication: {
        title: "A synthetic oscillatory network",
        journal: "Nature",
        year: 2000,
        type: "PubMed ID",
        accession: "10659856",
      },
      modelLevelAnnotations: [
        { resource: "GO", accession: "GO:0040029", name: "epigenetic regulation" },
      ],
      files: {
        main: [{ name: "model + main.xml", fileSize: "43901" }, { name: "../private.xml" }],
        additional: [{ name: "plot.xml" }, { name: "notes.pdf" }],
      },
    });
    const result = await getBioModelsModel(ID);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.formatVersion).toBe("L2V3");
    expect(result.curation).toBe("curated");
    expect(result.publication?.url).toBe("https://pubmed.ncbi.nlm.nih.gov/10659856/");
    expect(result.description).toBe("Gene expression & feedback.");
    expect(result.annotations[0]?.name).toBe("epigenetic regulation");
    expect(result.files.map((file) => file.name)).toEqual(["model + main.xml", "COMBINE archive"]);
    expect(result.files[0]?.url).toContain("filename=model+%2B+main.xml");
  });
  it("refuses metadata for an unrelated accession", async () => {
    answer({ publicationId: "BIOMD0000000001", name: "unrelated" });
    await expect(getBioModelsModel(ID)).rejects.toThrow("different model");
  });
  it("explains a browser CORS/network failure with a usable fallback", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(searchBioModels("repressilator", "all", 0)).rejects.toThrow(
      "download a model from BioModels and open it here",
    );
  });
});
