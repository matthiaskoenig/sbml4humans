import { boundedBytes } from "./bytes";
import { MAX_SOURCE_BYTES } from "./limits";
/** Validate and inflate a portable payload before allocating a model File. */
export async function embeddedFile(payload: string): Promise<File> {
  const value: unknown = JSON.parse(payload);
  if (!value || typeof value !== "object")
    throw new Error("The embedded model payload is invalid.");
  const { name, content } = value as { name?: unknown; content?: unknown };
  if (
    typeof name !== "string" ||
    name.length > 255 ||
    typeof content !== "string" ||
    content.length > Math.ceil((MAX_SOURCE_BYTES + 65536) / 3) * 4
  )
    throw new Error("The embedded model exceeds its source limit or has invalid metadata.");
  const compressed = Uint8Array.fromBase64(content);
  if (compressed.byteLength > MAX_SOURCE_BYTES + 65536)
    throw new Error("The embedded model exceeds its source limit.");
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const bytes = await boundedBytes(
    stream,
    MAX_SOURCE_BYTES,
    "The embedded model exceeds the 100 MB source limit.",
  );
  return new File([bytes], name);
}
