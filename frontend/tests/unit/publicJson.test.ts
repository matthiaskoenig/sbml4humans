import { afterEach, expect, it, vi } from "vitest";
import { publicJson } from "@/api/publicJson";

afterEach(() => vi.unstubAllGlobals());

it("bounds metadata even when the response has no size header", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1));
    },
    cancel,
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
  await expect(publicJson("https://example.org/metadata")).rejects.toThrow("2 MB download limit");
  expect(cancel).toHaveBeenCalledOnce();
});

it("refuses an oversized response before reading its body", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("{}", { headers: { "content-length": String(3 * 1024 * 1024) } }),
      ),
  );
  await expect(publicJson("https://example.org/metadata")).rejects.toThrow("2 MB download limit");
});

it("omits credentials and referrers and preserves cancellation", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('{"label":"a public term"}'));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController();
  await expect(publicJson("https://example.org/metadata", controller.signal)).resolves.toEqual({
    label: "a public term",
  });
  const options = fetch.mock.calls[0]?.[1] as RequestInit;
  expect(options.credentials).toBe("omit");
  expect(options.referrerPolicy).toBe("no-referrer");
  controller.abort();
  expect(options.signal?.aborted).toBe(true);
});
