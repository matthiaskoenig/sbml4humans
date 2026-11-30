import type {
  BioModelsCuration,
  BioModelsDetail,
  BioModelsResults,
  ExampleMetaData,
  ExampleRelease,
  ExampleRepository,
} from "@/api/types";
import type { AnnotationResource } from "@/types/annotation";

import { publicJson } from "./publicJson";
import { staticUrl } from "@/parsing/sources";
import { resolveAnnotation } from "@/api/annotationProviders";

/** A model or public data provider could not complete a browser request. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly traceback: string | null = null,
    readonly warnings: string[] = [],
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
export function toApiError(error: unknown): ApiError {
  return error instanceof ApiError
    ? error
    : new ApiError(error instanceof Error ? error.message : String(error));
}

/** Model export formats and their file suffixes. Antimony represents the complete model;
 * sbmlsim-core writes the ODE code and mathematical documents. */
export const ODE_FORMATS = {
  antimony: ".ant",
  python: ".py",
  diffrax: ".py",
  julia: ".jl",
  r: ".R",
  latex: ".tex",
  typst: ".typ",
  markdown: ".md",
} as const;
export type OdeFormat = keyof typeof ODE_FORMATS;

/** Whether a string is a format of sbmlsim-core, e.g. a value of the query. */
export function isOdeFormat(value: string): value is OdeFormat {
  return Object.hasOwn(ODE_FORMATS, value);
}

/** The differential equations of a model in a format, a file to save. */
export interface OdeDownloadFile {
  filename: string;
  blob: Blob;
}

export type OdeRequestFormat = OdeFormat | "math";

async function data<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await publicJson(staticUrl(path), signal)) as T;
}
/** Versioned public example and research model catalogs, served alongside the app. */
export async function getExamples(): Promise<ExampleMetaData[]> {
  return (await data<{ examples: ExampleMetaData[] }>("data/examples.json")).examples;
}
export function getExampleCatalog(): Promise<ExampleRepository[]> {
  return data("data/repositories.json");
}
export async function getExampleRelease(id: string): Promise<ExampleRelease> {
  const repository = (await getExampleCatalog()).find((item) => item.id === id);
  if (!repository?.release) throw new ApiError("This repository has no indexed release.");
  return repository.release;
}

/** BioModels remains a public data source; no application proxy is involved. */
const BIOMODELS = "https://www.biomodels.org";
async function bioData(path: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  try {
    return (await publicJson(`${BIOMODELS}${path}`, signal)) as Record<string, unknown>;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(
      "BioModels cannot be reached directly from this browser. Browse the bundled curated examples or download a model from BioModels and open it here.",
    );
  }
}
function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}
function items(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}
function text(value: unknown, limit = 600): string | null {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, limit) || null
    : null;
}
const MODEL_ID = /^(?:BIOMD|MODEL)\d{10}$/i;
export async function searchBioModels(
  q: string,
  curation: BioModelsCuration,
  offset: number,
  signal?: AbortSignal,
): Promise<BioModelsResults> {
  if (!q.trim() || q.length > 300)
    throw new ApiError("Enter a search term or a BioModels identifier.");
  let search = q
    .trim()
    .replace(/\b(?:PMID|PUBMED):\s*"?(\d{1,10})"?/gi, "$1")
    .replace(/\b(GO|CHEBI|SBO):(?=\d)/gi, "$1\\:");
  if (curation !== "all")
    search = `(${search}) AND curationstatus:"${curation === "curated" ? "Manually curated" : "Non-curated"}"`;
  const query = new URLSearchParams({
    query: search,
    offset: String(offset),
    numResults: "20",
    format: "json",
  });
  const body = await bioData(`/search?${query}`, signal);
  return {
    total: Number(body.matches ?? 0),
    offset,
    pageSize: 20,
    models: items(body.models)
      .slice(0, 20)
      .filter((item) => typeof item.id === "string" && MODEL_ID.test(item.id))
      .map((item) => ({
        id: String(item.id),
        name: text(item.name) ?? String(item.id),
        format: text(item.format),
        url: `${BIOMODELS}/${String(item.id)}`,
      })),
  };
}
export async function getBioModelsModel(
  id: string,
  signal?: AbortSignal,
): Promise<BioModelsDetail> {
  if (!MODEL_ID.test(id)) throw new ApiError("Invalid BioModels identifier.");
  id = id.toUpperCase();
  const body = await bioData(`/${id}?format=json`, signal);
  if (![body.submissionId, body.publicationId].includes(id))
    throw new ApiError(
      "BioModels returned metadata for a different model. Open the entry on BioModels.",
    );
  const format =
    typeof body.format === "string" ? text(body.format) : text(object(body.format).name);
  const fileData = object(body.files);
  const files: BioModelsDetail["files"] = [];
  for (const [group, main] of [
    [fileData.main, true],
    [fileData.additional, false],
  ] as const) {
    for (const item of items(group)) {
      const name = typeof item.name === "string" ? item.name : "";
      // Provider filenames are plain basenames, without controls or path separators.
      if (
        !/^[^/\\]{1,255}$/.test(name) ||
        [...name].some(
          (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
      )
        continue;
      const kind = /\.omex$/i.test(name)
        ? "OMEX"
        : /\.sbml(?:\.gz)?$/i.test(name) ||
            (main && format === "SBML" && /\.xml(?:\.gz)?$/i.test(name))
          ? "SBML"
          : null;
      if (!kind || files.some((file) => file.name === name) || files.length >= 20) continue;
      const size = /^\d{1,16}$/.test(String(item.fileSize ?? "")) ? Number(item.fileSize) : null;
      files.push({
        name,
        format: kind,
        url: `${BIOMODELS}/model/download/${id}?${new URLSearchParams({ filename: name })}`,
        size,
      });
    }
  }
  if (files.length && !files.some((file) => file.format === "OMEX"))
    files.push({
      name: "COMBINE archive",
      format: "OMEX",
      url: `${BIOMODELS}/model/download/${id}`,
      size: null,
    });
  const publication = object(body.publication);
  let publicationUrl: string | null = null;
  const accession = text(publication.accession);
  const provider = text(publication.type);
  if (provider === "PubMed ID" && accession && /^\d{1,10}$/.test(accession))
    publicationUrl = `https://pubmed.ncbi.nlm.nih.gov/${accession}/`;
  if (
    provider?.toLowerCase() === "doi" &&
    accession &&
    /^10\.\d{4,9}\/\S+$/.test(accession.replace(/^doi:/, ""))
  )
    publicationUrl = `https://doi.org/${encodeURI(accession.replace(/^doi:/, ""))}`;
  let description: string | null = null;
  if (typeof body.description === "string") {
    const { default: purify } = await import("dompurify");
    const element = document.createElement("textarea");
    element.innerHTML = purify.sanitize(body.description.slice(0, 32000), {
      ALLOWED_TAGS: [],
      ALLOWED_ATTR: [],
    });
    description = text(element.value.split(/\bTerms of use\b/i)[0], 1200);
  }
  return {
    id,
    name: text(body.name) ?? id,
    format,
    url: `${BIOMODELS}/${id}`,
    description,
    curation:
      body.curationStatus === "CURATED"
        ? "curated"
        : body.curationStatus === "NON_CURATED"
          ? "non-curated"
          : null,
    formatVersion: text(object(body.format).version),
    publication:
      text(publication.title) || text(publication.journal) || publicationUrl
        ? {
            title: text(publication.title),
            journal: text(publication.journal),
            year: typeof publication.year === "number" ? publication.year : null,
            url: publicationUrl,
          }
        : null,
    annotations: items(body.modelLevelAnnotations)
      .filter((item) => text(item.resource) && text(item.accession))
      .slice(0, 12)
      .map((item) => ({
        resource: text(item.resource)!,
        accession: text(item.accession)!,
        name: text(item.name),
      })),
    files,
  };
}
export function getAnnotationResource(resource: string): Promise<AnnotationResource> {
  return resolveAnnotation(resource);
}
export function annotationStructureUrl(chebi: string): string {
  return `https://www.ebi.ac.uk/chebi/displayImage.do?defaultImage=true&imageIndex=0&chebiId=${encodeURIComponent(chebi)}`;
}
