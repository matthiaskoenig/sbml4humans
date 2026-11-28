import { describe, expect, it } from "vitest";

import { parseReportSearch, searchQueryKey } from "@/report/search-query";

describe("structured report queries", () => {
  it("combines scopes, individual terms and quoted phrases without changing authored IDs", () => {
    const query = 'type:Species PX compartment:"Liver tissue" model:ICG "initial amount"';
    expect(parseReportSearch(query)).toEqual({
      scopes: [
        { kind: "type", value: "Species" },
        { kind: "compartment", value: "Liver tissue" },
        { kind: "model", value: "ICG" },
      ],
      terms: ["px", "initial amount"],
    });
    expect(searchQueryKey(query)).toBe(query);
    expect(searchQueryKey("  PX  ")).toBe("px");
  });

  it("keeps URLs, formula namespaces and unfinished scope clauses as ordinary search text", () => {
    for (const value of [
      "https://identifiers.org/type:Species",
      "LI:icg",
      'compartment:"unclosed value',
      'model:""',
      '"a type:species phrase"',
    ]) {
      expect(parseReportSearch(value)).toEqual({ scopes: [], terms: [value.toLowerCase()] });
    }
  });
});
