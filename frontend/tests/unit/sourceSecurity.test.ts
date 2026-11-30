import { afterEach, describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { gzipSync } from "node:zlib";
import { boundedBytes } from "@/parsing/bytes";
import { embeddedFile } from "@/parsing/embedded";
import { publicModelUrl } from "@/parsing/modelUrl";
import { fetchBounded, fetchModelSource } from "@/parsing/sources";
import { webHref } from "@/report/text";

afterEach(() => vi.unstubAllGlobals());
describe("untrusted sources", () => {
  it.each([
    "http://models.example.org/model.xml",
    "https://localhost/model",
    "https://127.1/model",
    "https://2130706433/model",
    "https://[::1]/model",
    "https://router.lan/model",
    "https://sub.localhost./model",
    "https://models.home.arpa/model",
    "https://user:secret@models.example.org/model",
    "file:///private/model.xml",
  ])("rejects %s before downloading", async (url) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(fetchModelSource(url, new AbortController().signal)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps public signed HTTPS downloads usable without waiting for the examples catalog", async () => {
    vi.stubGlobal("File", NodeFile);
    const fetch = vi.fn().mockResolvedValue(new Response("<sbml/>"));
    vi.stubGlobal("fetch", fetch);
    const url = "https://models.example.org/model.xml?signature=secret";
    const file = await fetchModelSource(url, new AbortController().signal);
    expect(await file.text()).toBe("<sbml/>");
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      }),
    );
    expect(publicModelUrl(url).href).toBe(url);
  });
  it("cancels a chunked body when its actual bytes exceed the limit", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(4));
        controller.enqueue(new Uint8Array(4));
      },
      cancel,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
    await expect(
      fetchBounded("https://models.example.org/model", new AbortController().signal, 7),
    ).rejects.toThrow("browser limit");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
  it("releases a decompression stream when output exceeds the budget", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10));
      },
      cancel,
    });
    await expect(boundedBytes(stream, 9, "budget exceeded")).rejects.toThrow("budget exceeded");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
  it("admits a valid portable payload and rejects malformed payloads", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("File", NodeFile);
    const file = await embeddedFile(
      JSON.stringify({ name: "model.xml", content: gzipSync("<sbml/>").toString("base64") }),
    );
    expect(file.name).toBe("model.xml");
    expect(await file.text()).toBe("<sbml/>");
    for (const payload of [
      "{",
      "null",
      '{"name":12,"content":""}',
      '{"name":"x","content":"not gzip"}',
    ])
      await expect(embeddedFile(payload)).rejects.toThrow();
  });
  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "https://user:password@example.org",
    "//example.org",
    "file:///tmp/x",
  ])("does not turn %s into a metadata link", (href) => {
    expect(webHref(href)).toBeNull();
  });
});
