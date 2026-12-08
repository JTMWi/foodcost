import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, parseAppearance } from "../src/theme";

describe("parseAppearance", () => {
  it("keeps valid choices", () => {
    expect(parseAppearance({ theme: "menu", mode: "dark", density: "compact" })).toEqual({
      theme: "menu",
      mode: "dark",
      density: "compact",
    });
  });

  it("falls back to the defaults for anything unknown", () => {
    expect(parseAppearance({ theme: "neon", mode: 3, density: null })).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("ticket")).toEqual(DEFAULT_APPEARANCE);
  });

  it("ignores inherited keys such as __proto__", () => {
    const evil = JSON.parse('{"__proto__": {"theme": "menu"}}');
    expect(parseAppearance(evil).theme).toBe(DEFAULT_APPEARANCE.theme);
  });
});
