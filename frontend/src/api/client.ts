import type {
  BioModelsCuration,
  BioModelsDetail,
  BioModelsResults,
  ExampleMetaData,
  ExampleRelease,
  ExampleRepository,
  ReportResponse,
  ValidationResponse,
} from "@/api/types";
import type { AnnotationResource } from "@/types/annotation";

const API_URL: string = import.meta.env.VITE_API_URL;

/** The status of a response which refuses a client beyond the limits of the proxy in front of
 * the backend (`nginx/`): the proxy answers it, outside the error contract of the backend. */
export const TOO_MANY_REQUESTS = 429;

/** A failure reported by the backend or a failure to reach it. `status` is the http status of a
 * response which is not the error contract (which always answers 200), null for the error
 * contract and where no response arrived. */
export class ApiError extends Error {
  readonly traceback: string | null;
  readonly warnings: string[];
  readonly status: number | null;

  constructor(
    message: string,
    traceback: string | null = null,
    warnings: string[] = [],
    status: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.traceback = traceback;
    this.warnings = warnings;
    this.status = status;
  }
}

/** Wrap an unknown thrown value into an ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) return new ApiError(error.message, error.stack ?? null);
  return new ApiError(String(error));
}

interface ErrorBody {
  errors: string[];
  warnings: string[];
  info: Record<string, string>;
}

/** The error contract: status 200 with a non-empty errors list and the info of the request. */
function isErrorBody(body: unknown): body is ErrorBody {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as Partial<ErrorBody>;
  return (
    Array.isArray(candidate.errors) &&
    candidate.errors.length > 0 &&
    typeof candidate.info === "object" &&
    candidate.info !== null
  );
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  observe?: (response: Response, body: T) => void,
): Promise<T> {
  const url = `${API_URL}${path}`;
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new ApiError(
      `The backend at ${API_URL} is not reachable`,
      error instanceof Error ? error.message : null,
    );
  }
  // the proxy answers a rate limit with a page of its own, which is not read
  if (response.status === TOO_MANY_REQUESTS) {
    throw new ApiError(
      "The server answered with status 429: too many requests from this address, try again later",
      null,
      [],
      response.status,
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiError(
      `The backend answered with status ${response.status} and no JSON body`,
      null,
      [],
      response.status,
    );
  }
  if (isErrorBody(body)) {
    throw new ApiError(body.errors[0] ?? "Unknown error", body.errors[1] ?? null, body.warnings);
  }
  if (!response.ok) {
    const detail =
      typeof body === "object" &&
      body !== null &&
      "detail" in body &&
      typeof body.detail === "string"
        ? body.detail
        : null;
    throw new ApiError(
      detail ?? `The backend answered with status ${response.status}`,
      null,
      [],
      response.status,
    );
  }
  observe?.(response, body as T);
  return body as T;
}

const sourceSnapshots = new WeakMap<ReportResponse, string>();

/** The opaque immutable source retained by the server for one URL report. */
export function getSourceSnapshot(report: ReportResponse): string | undefined {
  return sourceSnapshots.get(report);
}

/** The formats sbmlsim-core writes the differential equations of a model in, with the suffix of a
 * file of each. */
export const ODE_FORMATS = {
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

/** The name of the file in the `Content-Disposition` of a download, null without one. */
function filenameOf(response: Response): string | null {
  const disposition = response.headers.get("Content-Disposition") ?? "";
  return /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
}

/** A download of the backend: the file, or the error of the error contract, which answers with
 * JSON where the file would be. */
async function requestFile(
  path: string,
  format: OdeFormat,
  init: RequestInit = {},
): Promise<OdeDownloadFile> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, init);
  } catch (error) {
    throw new ApiError(
      `The backend at ${API_URL} is not reachable`,
      error instanceof Error ? error.message : null,
    );
  }
  // the proxy answers a rate limit with a page of its own, which is not read
  if (response.status === TOO_MANY_REQUESTS) {
    throw new ApiError(
      "The server answered with status 429: too many requests from this address, try again later",
      null,
      [],
      response.status,
    );
  }
  const type = response.headers.get("Content-Type") ?? "";
  if (type.startsWith("application/json") || !response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // a page of the proxy, a rate limit for example, is no error of the contract
    }
    if (isErrorBody(body)) {
      throw new ApiError(body.errors[0] ?? "Unknown error", body.errors[1] ?? null, body.warnings);
    }
    throw new ApiError(
      `The backend answered with status ${response.status}`,
      null,
      [],
      response.status,
    );
  }
  const filename = filenameOf(response) ?? `model${ODE_FORMATS[format]}`;
  return { filename, blob: await response.blob() };
}

/** The query of a download: the format and the SBML entry of an archive. */
function odeQuery(
  format: OdeFormat,
  location?: string | null,
  extra?: Record<string, string>,
): string {
  const params = new URLSearchParams(extra);
  params.set("format", format);
  if (location) params.set("location", location);
  return params.toString();
}

export function getExampleOde(
  id: string,
  format: OdeFormat,
  location?: string | null,
): Promise<OdeDownloadFile> {
  return requestFile(
    `/ode/examples/${encodeURIComponent(id)}?${odeQuery(format, location)}`,
    format,
  );
}

export function getUrlOde(
  url: string,
  format: OdeFormat,
  location?: string | null,
  snapshot?: string,
): Promise<OdeDownloadFile> {
  return requestFile(
    `/ode/url?${odeQuery(format, location, snapshot ? { url, snapshot } : { url })}`,
    format,
  );
}

export function getUploadOde(
  id: string,
  format: OdeFormat,
  location?: string | null,
): Promise<OdeDownloadFile> {
  return requestFile(`/ode/upload/${encodeURIComponent(id)}?${odeQuery(format, location)}`, format);
}

export function getLocalOde(
  token: string,
  format: OdeFormat,
  location?: string | null,
): Promise<OdeDownloadFile> {
  return requestFile(
    `/local/ode/${encodeURIComponent(token)}?${odeQuery(format, location)}`,
    format,
  );
}

export function postFileOde(
  file: File,
  format: OdeFormat,
  location?: string | null,
): Promise<OdeDownloadFile> {
  const form = new FormData();
  form.append("source", file);
  return requestFile(`/ode/file?${odeQuery(format, location)}`, format, {
    method: "POST",
    body: form,
  });
}

export function postContentOde(
  text: string,
  format: OdeFormat,
  location?: string | null,
): Promise<OdeDownloadFile> {
  return requestFile(`/ode/content?${odeQuery(format, location)}`, format, {
    method: "POST",
    body: text,
  });
}

/** Fetch the metadata of the examples the backend ships. */
export async function getExamples(): Promise<ExampleMetaData[]> {
  const body = await request<{ examples: ExampleMetaData[] }>("/examples");
  return body.examples;
}

/** Read the registered research models independently of the bundled examples. */
export async function getExampleCatalog(): Promise<ExampleRepository[]> {
  const body = await request<{ repositories: ExampleRepository[] }>("/example-catalog");
  return body.repositories;
}

/** Resolve immutable OMEX assets from the latest stable release of a registered model. */
export function getExampleRelease(id: string): Promise<ExampleRelease> {
  return request<ExampleRelease>(`/example-catalog/${encodeURIComponent(id)}/latest`);
}

export function searchBioModels(
  q: string,
  curation: BioModelsCuration,
  offset: number,
  signal?: AbortSignal,
): Promise<BioModelsResults> {
  const query = new URLSearchParams({ q, curation, offset: String(offset) });
  return request<BioModelsResults>(`/biomodels/search?${query}`, { signal });
}

export function getBioModelsModel(id: string, signal?: AbortSignal): Promise<BioModelsDetail> {
  return request<BioModelsDetail>(`/biomodels/${encodeURIComponent(id)}`, { signal });
}

/** Fetch the report of one example by its id. */
export function getExample(id: string, signal?: AbortSignal): Promise<ReportResponse> {
  return request<ReportResponse>(`/examples/${encodeURIComponent(id)}`, { signal });
}

/** Download and report the SBML (or COMBINE archive) at a url. */
export function getUrl(url: string, signal?: AbortSignal): Promise<ReportResponse> {
  return request<ReportResponse>(
    `/url?url=${encodeURIComponent(url)}`,
    { signal },
    (response, body) => {
      const snapshot = response.headers.get("X-SBML4Humans-Source");
      if (snapshot && /^[A-Za-z0-9_-]{22}$/.test(snapshot) && body && typeof body === "object")
        sourceSnapshots.set(body, snapshot);
    },
  );
}

/** Upload a file for its report, as the multipart field the backend expects. */
export function postFile(file: File): Promise<ReportResponse> {
  const form = new FormData();
  form.append("source", file, file.name);
  return request<ReportResponse>("/file", { method: "POST", body: form });
}

/** Report raw SBML content posted as the request body. */
export function postContent(text: string): Promise<ReportResponse> {
  return request<ReportResponse>("/content", {
    method: "POST",
    body: text,
    headers: { "Content-Type": "application/xml" },
  });
}

/** The report the local server of `sbml4humans.show` holds under a token. */
export function getLocal(token: string, signal?: AbortSignal): Promise<ReportResponse> {
  return request<ReportResponse>(`/local/reports/${encodeURIComponent(token)}`, { signal });
}

/** The report of a model another tool uploaded (`POST /api/upload`), which the backend keeps
 * for 24 hours under its id. */
export function getUpload(id: string, signal?: AbortSignal): Promise<ReportResponse> {
  return request<ReportResponse>(`/upload/${encodeURIComponent(id)}`, { signal });
}

/** The validation of the source of a report, which every report request has a twin of: the
 * backend keeps no state between the two, so the source is sent again. The validation runs apart
 * from the report and may take a minute, a newer report aborts it by the signal. */
export function getExampleValidation(
  id: string,
  signal?: AbortSignal,
): Promise<ValidationResponse> {
  return request<ValidationResponse>(`/validation/examples/${encodeURIComponent(id)}`, {
    signal,
  });
}

/** The validation of the SBML (or COMBINE archive) at a url, downloaded again. */
export function getUrlValidation(
  url: string,
  signal?: AbortSignal,
  snapshot?: string,
): Promise<ValidationResponse> {
  return request<ValidationResponse>(
    `/validation/url?url=${encodeURIComponent(url)}${snapshot ? `&snapshot=${encodeURIComponent(snapshot)}` : ""}`,
    {
      signal,
    },
  );
}

/** The validation of a file, uploaded again. */
export function postFileValidation(file: File, signal?: AbortSignal): Promise<ValidationResponse> {
  const form = new FormData();
  form.append("source", file, file.name);
  return request<ValidationResponse>("/validation/file", { method: "POST", body: form, signal });
}

/** The validation of raw SBML content, posted again. */
export function postContentValidation(
  text: string,
  signal?: AbortSignal,
): Promise<ValidationResponse> {
  return request<ValidationResponse>("/validation/content", {
    method: "POST",
    body: text,
    headers: { "Content-Type": "application/xml" },
    signal,
  });
}

/** The validation of the file the local server of `sbml4humans.show` holds under a token, which
 * it reads again. */
export function getLocalValidation(
  token: string,
  signal?: AbortSignal,
): Promise<ValidationResponse> {
  return request<ValidationResponse>(`/local/validation/${encodeURIComponent(token)}`, {
    signal,
  });
}

/** The validation of a model another tool uploaded. */
export function getUploadValidation(id: string, signal?: AbortSignal): Promise<ValidationResponse> {
  return request<ValidationResponse>(`/validation/upload/${encodeURIComponent(id)}`, { signal });
}

/** Tell the local server that a report of it is still open: it ends itself when it is idle. */
export async function pingLocal(): Promise<void> {
  await request<{ version: string }>("/local/ping", { signal: AbortSignal.timeout(15_000) });
}

/** Resolve an annotation resource (identifiers.org and similar) via pymetadata. Aborts after 15
 * seconds, so a request the annotation service never answers still fails like any other error
 * instead of holding its resolve queue slot forever. */
export function getAnnotationResource(resource: string): Promise<AnnotationResource> {
  return request<AnnotationResource>(
    `/annotation_resource?resource=${encodeURIComponent(resource)}`,
    {
      signal: AbortSignal.timeout(15_000),
    },
  );
}

/** The url of the structure of a ChEBI compound, the source of an `<img>`. */
export function annotationStructureUrl(chebi: string): string {
  return `${API_URL}/annotation_structure/${encodeURIComponent(chebi)}`;
}
