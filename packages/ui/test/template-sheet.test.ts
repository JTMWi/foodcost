// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySheet } from "../src/template-sheet";

/*
 * The live template's style sheet goes on the page as a constructed style sheet (the CSSOM, never an inline style element,
 * so the CSP stays 'self'), not in high contrast, and never when it breaks a rule. jsdom has no constructed sheets, so a small
 * stand-in records what was adopted.
 */
class FakeSheet {
  text = "";
  replaceSync(t: string) {
    this.text = t;
  }
}

describe("the template's style sheet on the page", () => {
  const before = { sheet: globalThis.CSSStyleSheet, adopted: "adoptedStyleSheets" in document };
  beforeEach(() => {
    (globalThis as { CSSStyleSheet: unknown }).CSSStyleSheet = FakeSheet;
    Object.defineProperty(document, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
    delete document.documentElement.dataset.fcMode;
  });
  afterEach(() => {
    (globalThis as { CSSStyleSheet: unknown }).CSSStyleSheet = before.sheet;
    if (!before.adopted) delete (document as { adoptedStyleSheets?: unknown }).adoptedStyleSheets;
  });

  it("adopts a sheet that keeps the rules, replaces it on change, takes it off when empty or in high contrast, and refuses a bad one", () => {
    const adopted = () => (document.adoptedStyleSheets as unknown as FakeSheet[]).map((s) => s.text);
    expect(applySheet(".fc-header { background: #123456; }")).toBe(true);
    expect(adopted()).toEqual([".fc-header { background: #123456; }"]);
    expect(applySheet(".fc-header { background: #654321; }")).toBe(true);
    expect(adopted()).toEqual([".fc-header { background: #654321; }"]);
    expect(applySheet("")).toBe(false);
    expect(adopted()).toEqual([]);
    expect(applySheet("body { color: red; }")).toBe(false);
    expect(adopted()).toEqual([]);
    document.documentElement.dataset.fcMode = "contrast";
    expect(applySheet(".fc-header { background: #123456; }")).toBe(false);
    expect(adopted()).toEqual([]);
    document.documentElement.dataset.fcMode = "dark";
    expect(applySheet(".fc-header { background: #123456; }")).toBe(true);
    expect(adopted()).toHaveLength(1);
  });
});
