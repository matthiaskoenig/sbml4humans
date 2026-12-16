import type { ExampleMetaData } from "@/api/types";
import { AppError } from "@/errors";
import { MAX_SOURCE_BYTES } from "./limits";
import { publicJson } from "@/api/publicJson";
import { bioModelsCatalog } from "@/api/biomodelsCatalog";
import { staticUrl } from "@/hosting";
import { publicModelUrl } from "./modelUrl";
import { boundedBytes } from "./bytes";

interface Asset {
  asset: string;
  sha256: string;
  filename?: string;
}
interface ExampleAsset extends Asset, ExampleMetaData {
  id: string;
  location?: string | null;
}
interface SourceIndex {
  examples: ExampleAsset[];
  sources?: Record<string, Asset>;
}
const preferredEntries = new WeakMap<File, string>();
export function preferredSourceEntry(input: File | string): string | undefined {
  return typeof input === "string" ? undefined : preferredEntries.get(input);
}
let index: Promise<SourceIndex> | undefined;
export function sourceIndex(): Promise<SourceIndex> {
  return (index ??= publicJson(staticUrl("data/examples.json"))
    .then((value) => value as SourceIndex)
    .catch((error) => {
      index = undefined;
      throw error;
    }));
}
/** Stream with a byte budget even when a remote host omits Content-Length. */
export async function fetchBounded(
  url: string,
  signal: AbortSignal,
  maxBytes = MAX_SOURCE_BYTES,
  publicSource = false,
): Promise<Uint8Array> {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    mode: "cors",
    redirect: publicSource ? "error" : "follow",
  });
  if (!response.ok)
    throw new AppError(
      `The model source answered with status ${response.status}.`,
      response.status,
    );
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new AppError("The source exceeds the 100 MB browser limit.");
  }
  if (!response.body) return new Uint8Array();
  return boundedBytes(response.body, maxBytes, "The source exceeds the 100 MB browser limit.");
}

async function fileFromAsset(asset: Asset, signal: AbortSignal): Promise<File> {
  const bytes = await fetchBounded(staticUrl(asset.asset), signal);
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  if (digest !== asset.sha256)
    throw new AppError("The example checksum does not match its published catalog.");
  return new File(
    [bytes as Uint8Array<ArrayBuffer>],
    asset.filename ?? asset.asset.split("/").at(-1) ?? "model.xml",
  );
}
export async function exampleSource(id: string, signal: AbortSignal): Promise<File> {
  const asset = (await sourceIndex()).examples.find((item) => item.id === id);
  if (!asset) {
    const model = /^BIOMD\d{10}$/.test(id)
      ? (await bioModelsCatalog()).models.find((item) => item.id === id)
      : undefined;
    if (model?.asset && model.sha256)
      return fileFromAsset(
        { asset: model.asset, sha256: model.sha256, filename: model.filename },
        signal,
      );
    throw new AppError("This example is not in the static catalog.");
  }
  const file = await fileFromAsset(asset, signal);
  if (asset.location) preferredEntries.set(file, asset.location);
  return file;
}
export async function fetchModelSource(value: string, signal: AbortSignal): Promise<File> {
  const url = publicModelUrl(value);
  // Only hosts represented by our public mirrors need the source catalog.
  const mirroredHost = ["github.com", "models.physiomeproject.org", "www.biomodels.org"].includes(
    url.hostname,
  );
  const mirror = mirroredHost
    ? (await sourceIndex().catch(() => undefined))?.sources?.[url.href]
    : undefined;
  if (signal.aborted) throw new DOMException("Download cancelled", "AbortError");
  if (mirror) return fileFromAsset(mirror, signal);
  if (url.hostname === "www.biomodels.org") {
    const model = (await bioModelsCatalog().catch(() => undefined))?.models.find((item) =>
      item.files.some((file) => file.url === url.href),
    );
    if (model?.asset && model.sha256)
      return fileFromAsset(
        { asset: model.asset, sha256: model.sha256, filename: model.filename },
        signal,
      );
  }
  try {
    const bytes = await fetchBounded(url.href, signal, MAX_SOURCE_BYTES, true);
    return new File(
      [bytes as Uint8Array<ArrayBuffer>],
      decodeURIComponent(url.pathname.split("/").at(-1) || "model.xml"),
    );
  } catch (error) {
    if (signal.aborted || error instanceof AppError) throw error;
    throw new AppError(
      "The browser cannot download this URL. Use a direct HTTPS file URL without redirects and with cross-origin access (CORS). Download the file, then open it here.",
    );
  }
}
