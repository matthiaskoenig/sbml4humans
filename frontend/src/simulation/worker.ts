import { inspectModel, simulateModel } from "./engine";
import type { WorkerRequest, WorkerResponse } from "./protocol";

const port = self as unknown as {
  onmessage: (event: MessageEvent<WorkerRequest>) => void;
  postMessage(message: WorkerResponse, transfer?: ArrayBuffer[]): void;
};

port.onmessage = async ({ data }) => {
  try {
    if (data.kind === "inspect") {
      const value = await inspectModel(data);
      port.postMessage({ kind: "inspection", value }, [value.artifact.wasm.buffer]);
    } else {
      const value = await simulateModel(data);
      port.postMessage({ kind: "result", value }, [
        value.time.buffer,
        ...value.series.map(({ values }) => values.buffer),
      ]);
    }
  } catch (error) {
    const message =
      error instanceof WebAssembly.RuntimeError
        ? "The browser simulator stopped while processing this model."
        : error instanceof Error
          ? error.message
          : "The browser simulator stopped.";
    port.postMessage({ kind: "error", message: message.trim().slice(0, 800) });
  }
};
