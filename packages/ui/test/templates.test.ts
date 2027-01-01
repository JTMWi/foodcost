import { describe, expect, it } from "vitest";
import { STANDARD_TEMPLATES, TEMPLATE_KINDS, isTemplateKind, templatesOf } from "../src/templates.ts";

describe("the standard templates", () => {
  it("has every kind with at least one template, each id once", () => {
    for (const kind of TEMPLATE_KINDS) expect(templatesOf(kind).length, kind).toBeGreaterThan(0);
    const ids = STANDARD_TEMPLATES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STANDARD_TEMPLATES.every((s) => TEMPLATE_KINDS.includes(s.kind))).toBe(true);
  });
  it("knows a kind by its key and nothing else", () => {
    expect(isTemplateKind("till")).toBe(true);
    expect(isTemplateKind("kiosk")).toBe(false);
    expect(isTemplateKind(undefined)).toBe(false);
  });
});
