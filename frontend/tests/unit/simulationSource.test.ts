import { describe, expect, it } from "vitest";
import { selectedSource } from "@/simulation/source";
import { MAX_SIMULATION_SOURCE_BYTES } from "@/simulation/protocol";

const xml =
  '<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="small"/></sbml>';

function bundle(documents: { location: string; xml: string }[]): string {
  return JSON.stringify({ location: "./small.xml", modelId: "small", documents });
}

describe("simulation source admission", () => {
  it("applies the SBML budget only to the selected document", () => {
    const source = bundle([
      { location: "./small.xml", xml },
      { location: "./other.xml", xml: " ".repeat(MAX_SIMULATION_SOURCE_BYTES + 1) },
    ]);
    expect(selectedSource(source).xml).toBe(xml);
  });

  it("bounds the selected document by UTF-8 bytes before parsing XML", () => {
    const oversized = `<!--${"µ".repeat(MAX_SIMULATION_SOURCE_BYTES / 2)}-->${xml}`;
    expect(oversized.length).toBeLessThan(MAX_SIMULATION_SOURCE_BYTES);
    expect(() => selectedSource(bundle([{ location: "./small.xml", xml: oversized }]))).toThrow(
      "The selected SBML document exceeds the 32 MiB browser simulation limit.",
    );
  });
});
