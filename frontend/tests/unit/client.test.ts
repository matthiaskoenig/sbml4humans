import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getLocal,
  getUrl,
  getUrlOde,
  getSourceSnapshot,
  getUpload,
  pingLocal,
  ApiError,
  getAnnotationResource,
  getExample,
  getExampleValidation,
  getExamples,
  getExampleRelease,
  getLocalValidation,
  getUploadValidation,
  getUrlValidation,
  postContent,
  postContentValidation,
  postFile,
  postFileValidation,
} from "@/api/client";

import { loadFixture } from "./fixtures";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("requests the examples from the api url", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ examples: [{ id: "a" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const examples = await getExamples();
    expect(examples).toEqual([{ id: "a" }]);
    expect(fetchMock).toHaveBeenCalledWith(
      `${import.meta.env.VITE_API_URL}/examples`,
      expect.anything(),
    );
  });

  it("encodes the example id", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ uid: "x", manifest: {}, reports: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await getExample("icg_body (icg_body.xml)");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${import.meta.env.VITE_API_URL}/examples/icg_body%20(icg_body.xml)`,
    );
  });

  it("preserves an actionable release lookup failure from the catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ detail: "No stable model release is available." }, 404)),
    );
    await expect(getExampleRelease("model")).rejects.toMatchObject({
      message: "No stable model release is available.",
      status: 404,
    });
  });

  it("throws ApiError for the error contract", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          errors: ["example for id does not exist 'x'", "Traceback ..."],
          warnings: [],
          info: {},
        }),
      ),
    );
    const error = await getExample("x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe("example for id does not exist 'x'");
    expect((error as ApiError).traceback).toBe("Traceback ...");
  });

  it("throws ApiError when the backend is not reachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const error = await getExamples().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toMatch(/not reachable/);
  });

  it("throws ApiError for a non JSON body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>", { status: 502 })));
    const error = await getExamples().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toMatch(/502/);
  });

  it("throws ApiError with the status of a rate limit, whose body is not read", async () => {
    // the proxy answers a client beyond its limits with 429 and a page of its own
    const response = new Response("<html><body>429 Too Many Requests</body></html>", {
      status: 429,
      headers: { "Content-Type": "text/html" },
    });
    const json = vi.spyOn(response, "json");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    const error = await getExampleValidation("x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect((error as ApiError).message).toMatch(/too many requests/i);
    expect(json).not.toHaveBeenCalled();
  });

  it("keeps the status of a failure, and none of the error contract or an unreachable backend", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>", { status: 502 })));
    expect(((await getExamples().catch((e: unknown) => e)) as ApiError).status).toBe(502);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ errors: ["failed"], warnings: [], info: {} })),
    );
    expect(((await getExamples().catch((e: unknown) => e)) as ApiError).status).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(((await getExamples().catch((e: unknown) => e)) as ApiError).status).toBeNull();
  });

  it("posts the file as multipart field source", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ uid: "x", manifest: {}, reports: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await postFile(new File(["<sbml/>"], "model.xml"));
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("source")).toBeInstanceOf(File);
  });

  it("posts the content as raw body", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ uid: "x", manifest: {}, reports: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await postContent("<sbml/>");
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe("<sbml/>");
  });

  it("returns the annotation info although it carries an errors list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          resource: "https://identifiers.org/chebi/CHEBI:15377",
          ontology: { label: "water" },
          errors: ["no ols"],
          warnings: [],
        }),
      ),
    );
    const info = await getAnnotationResource("https://identifiers.org/chebi/CHEBI:15377");
    expect(info.ontology?.label).toBe("water");
  });

  it("aborts an annotation resource request after 15 seconds", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ resource: "https://identifiers.org/chebi/CHEBI:15377" }));
    vi.stubGlobal("fetch", fetchMock);
    await getAnnotationResource("https://identifiers.org/chebi/CHEBI:15377");
    expect(timeoutSpy).toHaveBeenCalledWith(15_000);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeDefined();
    expect(init.signal).toBe(timeoutSpy.mock.results[0]?.value);
  });

  it("reads the report of a local token and pings the local server", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ uid: "x", manifest: {}, reports: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await getLocal("a token/with?marks");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${import.meta.env.VITE_API_URL}/local/reports/a%20token%2Fwith%3Fmarks`,
    );
    fetchMock.mockResolvedValue(jsonResponse({ version: "1.0.0" }));
    await pingLocal();
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${import.meta.env.VITE_API_URL}/local/ping`);
  });

  it("reads the report of an upload by its id", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ uid: "x", manifest: {}, reports: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await getUpload("an id/with?marks");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${import.meta.env.VITE_API_URL}/upload/an%20id%2Fwith%3Fmarks`,
    );
  });

  it("requests the validation of every source like its report, with the signal", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse({ entries: {}, skipped: "busy" })));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const api = import.meta.env.VITE_API_URL;
    expect(await getExampleValidation("a b", signal)).toEqual({ entries: {}, skipped: "busy" });
    await getUrlValidation("https://example.org/m.xml?x=1", signal);
    await getLocalValidation("token1", signal);
    await getUploadValidation("upload1", signal);
    const file = new File(["<sbml/>"], "model.xml");
    await postFileValidation(file, signal);
    await postContentValidation("<sbml/>", signal);
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls.map(([url]) => url)).toEqual([
      `${api}/validation/examples/a%20b`,
      `${api}/validation/url?url=https%3A%2F%2Fexample.org%2Fm.xml%3Fx%3D1`,
      `${api}/local/validation/token1`,
      `${api}/validation/upload/upload1`,
      `${api}/validation/file`,
      `${api}/validation/content`,
    ]);
    for (const [, init] of calls) expect(init.signal).toBe(signal);
    const form = calls[4]![1].body as FormData;
    expect((form.get("source") as File).name).toBe("model.xml");
    expect(calls[4]![1].method).toBe("POST");
    expect(calls[5]![1]).toMatchObject({ method: "POST", body: "<sbml/>" });
  });

  it("fixtures carry the report response shape", () => {
    const response = loadFixture("repressilator");
    expect(response.manifest.entries?.some((entry) => entry.master)).toBe(true);
    const report = response.reports["./BIOMD0000000012_url.xml"]?.report;
    expect(report?.document.sbmlType).toBe("SBMLDocument");
    expect(report?.models?.[0]?.id).toBe("BIOMD0000000012");
    expect(report?.linkGraph?.edges?.length).toBeGreaterThan(0);
  });
  it("passes cancellation and preserves the immutable URL source for validation and exports", async () => {
    const snapshot = "abcdefghijklmnopqrstuv";
    const response = jsonResponse(loadFixture("repressilator"));
    response.headers.set("X-SBML4Humans-Source", snapshot);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(jsonResponse({ skipped: "busy" }))
      .mockResolvedValueOnce(new Response("x = 1", { headers: { "Content-Type": "text/plain" } }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const report = await getUrl("https://example.org/model.xml", signal);
    expect(fetchMock.mock.calls[0]![1].signal).toBe(signal);
    expect(getSourceSnapshot(report)).toBe(snapshot);
    await getUrlValidation("https://example.org/model.xml", signal, snapshot);
    await getUrlOde("https://example.org/model.xml", "python", null, snapshot);
    expect(
      new URL(fetchMock.mock.calls[1]![0], "http://localhost").searchParams.get("snapshot"),
    ).toBe(snapshot);
    expect(
      new URL(fetchMock.mock.calls[2]![0], "http://localhost").searchParams.get("snapshot"),
    ).toBe(snapshot);
  });
});
