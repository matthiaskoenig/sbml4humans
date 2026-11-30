/** Bound metadata downloads even when a provider omits Content-Length. */
export async function publicJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const limit = 2 * 1024 * 1024;
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Public metadata answered with HTTP ${response.status}.`);
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Public metadata exceeds its 2 MB download limit.");
  }
  if (!response.body) throw new Error("The public metadata response is empty.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let content = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Public metadata exceeds its 2 MB download limit.");
      }
      content += decoder.decode(value, { stream: true });
    }
    return JSON.parse(content + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}
