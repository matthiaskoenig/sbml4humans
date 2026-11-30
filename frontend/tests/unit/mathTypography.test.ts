import { describe, expect, it } from "vitest";

import { mathTypography } from "@/report/mathTypography";
import { renderLatex } from "@/report/latex";

describe("equation typography", () => {
  it("separates a flattened prefix from a local symbol while preserving the derivative and PK", () => {
    const original = String.raw`\frac{\mathrm{d}\,\htmlData{pk=body/Species:LI__icg_bi}{\mathrm{LI}_{\mathrm{\_icg\_bi}}}}{\mathrm{d}t}`;
    const formatted = mathTypography(original);
    expect(formatted).toContain(
      String.raw`\htmlData{pk=body/Species:LI__icg_bi}{\mathord{\mathrm{LI}\mathord{:}\mathrm{icg}_{\mathrm{bi}}}}`,
    );
    expect(formatted).toContain(String.raw`\frac{\mathrm{d}`);
    const html = renderLatex(original, { links: true });
    expect(html).toContain('data-pk="body/Species:LI__icg_bi"');
    expect(html).not.toContain("katex-error");
  });

  it("keeps reaction names in the rate subscript and gives unlinked symbols no manufactured link", () => {
    const html = renderLatex(String.raw`v_{\mathrm{LI\_\_J\_in\_ar\_pl\_api}}`);
    const element = document.createElement("div");
    element.innerHTML = html!;
    expect(element.textContent).toContain("LI:J_in_ar_pl_api");
    expect(element.querySelector("[data-pk]")).toBeNull();
    expect(html).not.toContain("katex-error");
  });

  it("handles nested prefixes and preserves local symbol spelling", () => {
    const original = String.raw`\mathrm{organ}_{\mathrm{\_LI\_\_tau\_mRNA}} + A_{\mathrm{\_S2}}`;
    const formatted = mathTypography(original);
    expect(formatted).toContain(
      String.raw`\mathord{\mathrm{organ}\mathord{:}\mathrm{LI}\mathord{:}\mathrm{tau}_{\mathrm{mRNA}}}`,
    );
    expect(formatted).toContain(String.raw`\mathord{\mathrm{A}\mathord{:}\mathrm{S2}}`);
    expect(renderLatex(original)).not.toContain("katex-error");
  });

  it("does not collapse distinct local identifiers into the same display symbol", () => {
    for (const [first, second] of [
      ["S2", "S_2"],
      ["omicron", "o"],
    ] as const) {
      const format = (id: string) =>
        mathTypography(`\\mathrm{LI}_{\\mathrm{\\_${id.replaceAll("_", "\\_")}}}`);
      expect(format(first)).not.toBe(format(second));
    }
  });

  it("leaves incomplete separators and non-identifier text literal", () => {
    for (const id of ["__S", "LI__", "LI___S", "LI____S", "LI__two words"]) {
      const original = `\\mathrm{${id.replaceAll("_", "\\_")}}`;
      expect(mathTypography(original)).toBe(original);
    }
  });

  it("uses upright Latin symbols and keeps explicit mathematical structure and Greek notation", () => {
    const html = renderLatex(String.raw`S+t+v+\mathit{Vmax}+\alpha+\frac{x^2}{y}`)!;
    const element = document.createElement("div");
    element.innerHTML = html;
    const italic = [...element.querySelectorAll(".mathnormal,.mathit")].map(
      (node) => node.textContent,
    );
    expect(italic).not.toContain("S");
    expect(italic).not.toContain("t");
    expect(italic).not.toContain("v");
    expect(italic).not.toContain("Vmax");
    expect(italic).toContain("α");
    expect(html).not.toContain("katex-error");
  });
});
