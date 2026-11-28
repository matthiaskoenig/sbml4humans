import { describe, expect, it } from "vitest";

import { HIGHLIGHT_LIMIT, highlight } from "@/report/highlight";

describe("highlight", () => {
  it("highlights the code of every format", async () => {
    for (const format of [
      "python",
      "diffrax",
      "julia",
      "r",
      "latex",
      "typst",
      "markdown",
    ] as const) {
      const tokens = await highlight("x = 1  # <b>", format);
      expect(tokens).toHaveLength(1);
      expect(tokens?.[0]?.map((token) => token.content).join("")).toBe("x = 1  # <b>");
    }
  });

  it("colours the tokens of the code", async () => {
    const tokens = await highlight("def f_dxdt(t, x, p):\n    return x  # rate", "python");
    // a keyword and a comment have colours of their own
    const colours = new Set(tokens?.flat().map((token) => token.variants.light?.color));
    expect(colours.size).toBeGreaterThan(2);
    const latex = await highlight("\\begin{align*} x &= 1 \\end{align*}", "latex");
    expect(new Set(latex?.flat().map((token) => token.variants.light?.color)).size).toBeGreaterThan(
      1,
    );
  });

  it("ships both palettes so switching theme does not refetch or rehighlight code", async () => {
    const tokens = await highlight("return x", "python");
    const colour = tokens?.[0]?.[0]?.variants;
    expect(colour?.light?.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(colour?.dark?.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(colour?.light?.color).not.toBe(colour?.dark?.color);
  });

  it("leaves a code above the limit plain", async () => {
    expect(await highlight("x".repeat(HIGHLIGHT_LIMIT + 1), "python")).toBeNull();
  });
});
