const COMPILER_MEMORY_PAGES = 4096; // A 256 MiB budget for each isolated compiler.
const MEMORY_SECTION = 5;

function readUint(bytes: Uint8Array, offset: number): [value: number, next: number] {
  let value = 0;
  for (let shift = 0; shift <= 28; shift += 7) {
    const byte = bytes[offset++];
    if (byte === undefined) break;
    value += (byte & 127) * 2 ** shift;
    if ((byte & 128) === 0 && value <= 0xffffffff) return [value, offset];
  }
  throw new Error("The browser compiler has an invalid WebAssembly section.");
}

function encodeUint(value: number): number[] {
  const bytes: number[] = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  bytes.push(value);
  return bytes;
}

/** Cap the compiler's internal memory without modifying the distributed upstream artifact. */
export function withCompilerMemoryLimit(
  source: ArrayBuffer | Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
  for (let position = 8; position < bytes.length;) {
    const id = bytes[position]!;
    const [length, start] = readUint(bytes, position + 1);
    const end = start + length;
    if (end > bytes.length) break;
    if (id !== MEMORY_SECTION) {
      position = end;
      continue;
    }

    // The pinned browser compiler defines one ordinary 32-bit memory. Change its maximum and no code.
    const [count, flagAt] = readUint(bytes, start);
    const [flag, minAt] = readUint(bytes, flagAt);
    const [minimum, maxAt] = readUint(bytes, minAt);
    if (count !== 1 || flag > 1 || minimum > COMPILER_MEMORY_PAGES) break;
    const [maximum, after] = flag === 1 ? readUint(bytes, maxAt) : [Infinity, maxAt];
    if (after !== end) break;
    if (maximum <= COMPILER_MEMORY_PAGES) return bytes;

    const memory = [1, 1, ...encodeUint(minimum), ...encodeUint(COMPILER_MEMORY_PAGES)];
    const section = [MEMORY_SECTION, ...encodeUint(memory.length), ...memory];
    const capped = new Uint8Array(position + section.length + bytes.length - end);
    capped.set(bytes.subarray(0, position));
    capped.set(section, position);
    capped.set(bytes.subarray(end), position + section.length);
    return capped;
  }
  throw new Error("The browser compiler's memory could not be bounded.");
}
