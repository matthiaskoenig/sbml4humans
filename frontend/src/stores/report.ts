import { defineStore } from "pinia";
import { computed, markRaw, ref, shallowRef } from "vue";

import {
  ApiError,
  getExample,
  getSourceSnapshot,
  getExampleOde,
  getExampleValidation,
  getLocal,
  getLocalOde,
  getLocalValidation,
  getUpload,
  getUploadOde,
  getUploadValidation,
  getUrl,
  getUrlOde,
  getUrlValidation,
  type OdeDownloadFile,
  type OdeFormat,
  type OdeRequestFormat,
  postContentOde,
  postContentValidation,
  postFileOde,
  postFileValidation,
  toApiError,
  TOO_MANY_REQUESTS,
} from "@/api/client";
import type { ReportResponse, ValidationResponse } from "@/api/types";
import { readSource, readScopedMath } from "@/parsing/reader";
import { ReportIndex, type ScopedModelMath } from "@/report/index";
import { ValidationIndex } from "@/report/validationIndex";
import { isShareableModelUrl } from "@/report/sourceUrl";

/** The download of the differential equations of a report in a format, see `odeCode`. */
type OdeDownload = (
  format: OdeRequestFormat,
  location: string,
  snapshot?: string,
  model?: string,
  signal?: AbortSignal,
) => Promise<OdeDownloadFile>;

/** The differential equations of an entry in a format of sbmlsim-core: the code or the document and
 * the name of its file. */
export interface OdeCode {
  filename: string;
  text: string;
}

/** `local` is the report of a file of this machine, which `sbml4humans.show` of the python
 * package created on its local server and which the page reads by its token. `upload` is the
 * report of a model another tool uploaded, which the backend keeps for 24 hours under its id. */
export type SourceKind = "example" | "url" | "file" | "content" | "local" | "upload";

/** How often an open local report tells its server that it is still read [ms]. The server ends
 * itself after a quarter of an hour without a request, and a browser wakes the timers of a tab
 * in the background once a minute. */
export const LOCAL_PING_INTERVAL = 60_000;

/** Where the current report came from. */
export interface ReportSource {
  kind: SourceKind;
  id?: string;
  url?: string;
  token?: string;
  /** Shown while loading and in the context bar. */
  name: string;
}

/** The validation of the report shown: requested once the report has loaded, `pending` until it
 * is answered, `done` with a `ValidationIndex` for every entry, `failed` with its error; null
 * without a report. */
export type ValidationState = "not-requested" | "pending" | "done" | "failed";

function requireSourceSnapshot(snapshot: string | undefined): string {
  if (snapshot) return snapshot;
  throw new ApiError("The source is no longer available. Load the model URL again.");
}

function sameSource(a: ReportSource, b: ReportSource): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "example") return a.id === b.id;
  if (a.kind === "url") return a.url === b.url;
  if (a.kind === "local") return a.token === b.token;
  if (a.kind === "upload") return a.id === b.id;
  return false;
}

export const useReportStore = defineStore("report", () => {
  const response = shallowRef<ReportResponse | null>(null);
  const source = ref<ReportSource | null>(null);
  const loading = ref(false);
  const error = ref<ApiError | null>(null);
  const indexes = shallowRef<Map<string, ReportIndex>>(new Map());
  const validationState = ref<ValidationState | null>(null);
  const validationError = ref<ApiError | null>(null);
  const validations = shallowRef<Map<string, ValidationIndex>>(new Map());
  /** The load which is current: a load which a newer one followed drops its answers. */
  let generation = 0;
  /** Aborts the validation request of the current report. */
  let validationController: AbortController | null = null;
  let requestValidation: (() => Promise<void>) | null = null;
  /** Cancels the current parser worker when another load or clear supersedes it. */
  let reportController: AbortController | null = null;

  /** The manifest locations of the SBML entries with a report. */
  const entries = computed(() => (response.value ? Object.keys(response.value.reports) : []));

  /** The master entry if it has a report, else the first entry. */
  const defaultEntry = computed<string | null>(() => {
    const master = response.value?.manifest.entries?.find(
      (entry) => entry.master && entries.value.includes(entry.location),
    );
    return master?.location ?? entries.value[0] ?? null;
  });

  type MathState = { result: ScopedModelMath | null; loading: boolean; error: string | null };
  const modelMath = shallowRef(new Map<string, MathState>());
  const modelViews = new Map<string, ReportIndex>();
  const pendingMath = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  let requestMath:
    ((entry: string, model: string, signal: AbortSignal) => Promise<ScopedModelMath>) | null = null;
  const mathKey = (entry: string, model: string) => JSON.stringify([entry, model]);

  function indexFor(location: string, modelId?: string | null): ReportIndex | null {
    const base = indexes.value.get(location);
    if (!base) return null;
    const model = modelId ? base.model(modelId) : base.mainModel;
    if (!model || model.pk === base.mainModel?.pk) return base;
    const key = mathKey(location, model.pk);
    let scoped = modelViews.get(key);
    if (!scoped) {
      scoped = markRaw(
        base.withModelMath(
          model,
          () => modelMath.value.get(key) ?? { result: null, loading: true, error: null },
        ),
      );
      modelViews.set(key, scoped);
    }
    return scoped;
  }

  function resetMath(): void {
    for (const request of pendingMath.values()) request.controller.abort();
    pendingMath.clear();
    modelMath.value = new Map();
    modelViews.clear();
    requestMath = null;
  }

  /** One cancellable request per authored definition; composition instances share its source view. */
  async function loadModelMath(
    location: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const key = mathKey(location, model);
    if (modelMath.value.get(key)?.result || !requestMath || signal?.aborted) return;
    const existing = pendingMath.get(key);
    if (existing && !existing.controller.signal.aborted) return existing.promise;
    const current = generation;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const request = requestMath;
    const publish = (state: MathState) => {
      const next = new Map(modelMath.value);
      next.delete(key);
      next.set(key, state);
      for (const [old, value] of next) {
        if (next.size <= 16) break;
        if (old !== key && !value.loading) {
          next.delete(old);
          modelViews.delete(old);
        }
      }
      modelMath.value = next;
    };
    publish({ result: null, loading: true, error: null });
    const promise = (async () => {
      try {
        const result = await request(location, model, controller.signal);
        if (result.modelPk !== model)
          throw new Error("The equations do not match the selected model.");
        if (current === generation && !controller.signal.aborted)
          publish({ result, loading: false, error: null });
      } catch (failure) {
        if (current === generation && !controller.signal.aborted)
          publish({ result: null, loading: false, error: toApiError(failure).message });
      } finally {
        signal?.removeEventListener("abort", cancel);
        if (pendingMath.get(key)?.controller === controller) {
          pendingMath.delete(key);
          if (current === generation && controller.signal.aborted) {
            const next = new Map(modelMath.value);
            next.delete(key);
            modelMath.value = next;
          }
        }
      }
    })();
    pendingMath.set(key, { controller, promise });
    return promise;
  }

  /** The validation of an entry, null while it is pending, after it failed and without a report. */
  function validationFor(location: string): ValidationIndex | null {
    return validations.value.get(location) ?? null;
  }

  function resetValidation(): void {
    validationController?.abort();
    validationController = null;
    requestValidation = null;
    validationState.value = null;
    validationError.value = null;
    validations.value = new Map();
  }

  async function validateCurrent(): Promise<void> {
    if (validationState.value === "not-requested") await requestValidation?.();
  }

  /** Request the validation of the report which has just loaded, with the same source. An entry
   * the answer leaves out was not reached and takes the reason of the answer; one the answer
   * leaves out without a reason is `unanswered`, never a valid document. A request the proxy
   * refuses for the rate limit of the client (429) is answered as `busy`, like the backend which
   * has no room for it: the reader tries again later. */
  async function validate(
    reports: Map<string, ReportIndex>,
    request: (signal: AbortSignal) => Promise<ValidationResponse>,
    reloadable: boolean,
  ): Promise<void> {
    const controller = new AbortController();
    validationController = controller;
    validationState.value = "pending";
    try {
      let result: ValidationResponse;
      try {
        result = await request(controller.signal);
      } catch (caught) {
        if (
          !(caught instanceof ApiError) ||
          (caught.status !== TOO_MANY_REQUESTS && !caught.validationBusy)
        )
          throw caught;
        result = { entries: {}, skipped: "busy" };
      }
      if (controller.signal.aborted) return;
      const next = new Map<string, ValidationIndex>();
      for (const [location, report] of reports) {
        const entry = result.entries[location] ?? {
          issues: [],
          skipped: result.skipped ?? "unanswered",
        };
        next.set(location, markRaw(new ValidationIndex(report, entry, reloadable)));
      }
      validations.value = next;
      validationState.value = "done";
    } catch (caught) {
      // an aborted request rejects as well, its report is gone
      if (controller.signal.aborted) return;
      validationError.value = toApiError(caught);
      validationState.value = "failed";
    } finally {
      if (validationController === controller) validationController = null;
    }
  }

  /** The download of the differential equations of the source of the report, null without one:
   * a file and pasted content are sent again like for the validation. */
  let download: OdeDownload | null = null;

  /** The code of each entry and format which was asked for, a promise each; a failed one is
   * dropped, so that the next view asks again. */
  let codes = new Map<string, Promise<OdeCode>>();

  /** The differential equations of an entry of the report in a format of sbmlsim-core, the code and
   * the name of its file, fetched once per report. */
  function odeCode(format: OdeFormat, location: string, model?: string): Promise<OdeCode> {
    const request = download;
    if (request === null) return Promise.reject(new ApiError("No report is loaded"));
    const key = JSON.stringify([location, model ?? null, format]);
    let code = codes.get(key);
    if (code === undefined) {
      const current = codes;
      code = request(format, location, undefined, model).then(async (file) => ({
        filename: file.filename,
        text: await file.blob.text(),
      }));
      code.catch(() => {
        if (current.get(key) === code) current.delete(key);
      });
      codes.set(key, code);
      while (codes.size > 24) codes.delete(codes.keys().next().value!);
    }
    return code;
  }

  async function load(
    next: ReportSource,
    request: (signal: AbortSignal) => Promise<ReportResponse>,
    validation: (signal: AbortSignal, snapshot?: string) => Promise<ValidationResponse>,
    ode: OdeDownload,
    localMath?: (entry: string, model: string, signal: AbortSignal) => Promise<ScopedModelMath>,
  ): Promise<boolean> {
    if (response.value && source.value && sameSource(source.value, next)) return true;
    const current = ++generation;
    reportController?.abort();
    const controller = (reportController = new AbortController());
    download = null;
    codes = new Map();
    resetMath();
    resetValidation();
    loading.value = true;
    error.value = null;
    response.value = null;
    indexes.value = new Map();
    source.value = next;
    let connected: Map<string, ReportIndex>;
    let snapshot: string | undefined;
    try {
      const result = await request(controller.signal);
      if (current !== generation) return false;
      snapshot = getSourceSnapshot(result);
      download = (format, location, _snapshot, model, signal) =>
        ode(format, location, snapshot, model, signal);
      const captured = download;
      requestMath =
        localMath ??
        (async (entry, model, signal) => {
          const file = await captured("math", entry, undefined, model, signal);
          return JSON.parse(await file.blob.text()) as ScopedModelMath;
        });
      connected = ReportIndex.forEntries(result.reports);
      for (const index of connected.values()) markRaw(index);
      indexes.value = connected;
      response.value = result;
    } catch (caught) {
      if (current === generation) error.value = toApiError(caught);
      return false;
    } finally {
      if (current === generation) loading.value = false;
    }
    // a file and pasted content are not part of the url of the page, a reload loses them
    const localSource = next.kind === "file" || next.kind === "content";
    requestValidation = () =>
      validate(connected, (signal) => validation(signal, snapshot), !localSource);
    if (localSource) validationState.value = "not-requested";
    else void requestValidation();
    return true;
  }

  const loadExample = (id: string) =>
    load(
      { kind: "example", id, name: id },
      (signal) => getExample(id, signal),
      (signal) => getExampleValidation(id, signal),
      (format, location, _snapshot, model, signal) =>
        getExampleOde(id, format, location, model, signal),
    );
  const loadUrl = (url: string) =>
    load(
      { kind: "url", url, name: isShareableModelUrl(url) ? url : "the remote model" },
      (signal) => getUrl(url, signal),
      async (signal, snapshot) => getUrlValidation(url, signal, requireSourceSnapshot(snapshot)),
      async (format, location, snapshot, model, signal) =>
        getUrlOde(url, format, location, requireSourceSnapshot(snapshot), model, signal),
    );
  const loadLocal = (token: string) =>
    load(
      { kind: "local", token, name: "local report" },
      (signal) => getLocal(token, signal),
      (signal) => getLocalValidation(token, signal),
      (format, location, _snapshot, model, signal) =>
        getLocalOde(token, format, location, model, signal),
    );
  const loadUpload = (id: string) =>
    load(
      { kind: "upload", id, name: "uploaded model" },
      (signal) => getUpload(id, signal),
      (signal) => getUploadValidation(id, signal),
      (format, location, _snapshot, model, signal) =>
        getUploadOde(id, format, location, model, signal),
    );
  const loadFile = (file: File) =>
    load(
      { kind: "file", name: file.name },
      (signal) => readSource(file, signal),
      (signal) => postFileValidation(file, signal),
      (format, location, _snapshot, model, signal) =>
        postFileOde(file, format, location, model, signal),
      (entry, model, signal) => readScopedMath(file, entry, model, signal),
    );
  const loadContent = (text: string) =>
    load(
      { kind: "content", name: "pasted SBML" },
      (signal) => readSource(text, signal),
      (signal) => postContentValidation(text, signal),
      (format, location, _snapshot, model, signal) =>
        postContentOde(text, format, location, model, signal),
      (entry, model, signal) => readScopedMath(text, entry, model, signal),
    );

  function clear(): void {
    generation += 1;
    reportController?.abort();
    reportController = null;
    download = null;
    codes = new Map();
    resetMath();
    resetValidation();
    loading.value = false;
    response.value = null;
    source.value = null;
    error.value = null;
    indexes.value = new Map();
  }

  return {
    response,
    source,
    loading,
    error,
    entries,
    defaultEntry,
    indexFor,
    validationState,
    validationError,
    validateCurrent,
    validationFor,
    loadExample,
    loadUrl,
    loadLocal,
    loadUpload,
    loadFile,
    loadContent,
    odeCode,
    loadModelMath,
    clear,
  };
});
