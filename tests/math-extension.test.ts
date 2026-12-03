import { describe, expect, it } from "vitest";
import { renderLatex, renderLatexAsync } from "../src/renderer/math-extension";

describe("math rendering", () => {
  it("falls back safely before KaTeX loads and renders valid/invalid LaTeX on demand", async () => {
    expect(renderLatex("\\frac{1}{2}", false)).toMatchObject({ error: "" });
    expect(await renderLatexAsync("\\frac{1}{2}", false)).toMatchObject({ error: "" });
    expect(await renderLatexAsync("\\not-a-command", false)).toMatchObject({ error: expect.any(String) });
    expect(renderLatex("\\frac{1}{2}", false).html).toContain("katex");
  });
});
