import { ApiError } from "@/api/client";
import { MAX_SOURCE_BYTES } from "./reader";

interface Asset {
  asset: string;
  sha256: string;
  filename?: string;
}
interface ExampleAsset extends Asset {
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
export function staticUrl(path: string): string {
  if (location.protocol === "file:")
    return new URL(path, "https://matthiaskoenig.github.io/sbml4humans/").href;
  return new URL(`${import.meta.env.BASE_URL}${path}`, document.baseURI).href;
}
export function sourceIndex(): Promise<SourceIndex> {
  return (index ??= fetch(staticUrl("data/examples.json"))
    .then(async (response) => {
      if (!response.ok) throw new ApiError("The example catalog could not be loaded.");
      return response.json() as Promise<SourceIndex>;
    })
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
): Promise<Uint8Array> {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok)
    throw new ApiError(
      `The model source answered with status ${response.status}.`,
      null,
      [],
      response.status,
    );
  if (Number(response.headers.get("content-length")) > maxBytes)
    throw new ApiError("The source exceeds the 100 MB browser limit.");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiError("The source exceeds the 100 MB browser limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }
  return bytes;
}
async function fileFromAsset(asset: Asset, signal: AbortSignal): Promise<File> {
  const bytes = await fetchBounded(staticUrl(asset.asset), signal);
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  if (digest !== asset.sha256)
    throw new ApiError("The example checksum does not match its published catalog.");
  return new File(
    [bytes as Uint8Array<ArrayBuffer>],
    asset.filename ?? asset.asset.split("/").at(-1) ?? "model.xml",
  );
}
export async function exampleSource(id: string, signal: AbortSignal): Promise<File> {
  const asset = (await sourceIndex()).examples.find((item) => item.id === id);
  if (!asset) throw new ApiError("This example is not in the static catalog.");
  const file = await fileFromAsset(asset, signal);
  if (asset.location) preferredEntries.set(file, asset.location);
  return file;
}
export async function fetchModelSource(value: string, signal: AbortSignal): Promise<File> {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new ApiError("Use an HTTP or HTTPS model URL without credentials.");
  const mirror = (await sourceIndex().catch(() => undefined))?.sources?.[url.href];
  if (mirror) return fileFromAsset(mirror, signal);
  try {
    const bytes = await fetchBounded(url.href, signal);
    return new File(
      [bytes as Uint8Array<ArrayBuffer>],
      decodeURIComponent(url.pathname.split("/").at(-1) || "model.xml"),
    );
  } catch (error) {
    if (signal.aborted || error instanceof ApiError) throw error;
    throw new ApiError(
      "The browser cannot download this URL. The source may block cross-origin requests (CORS). Download the file, then open it here.",
    );
  }
}
