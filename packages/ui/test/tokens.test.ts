import { describe, expect, it } from "vitest";
import { MODES, THEMES, TOKENS, tokensStylesheet } from "../src/tokens";
import { contrastRatio } from "../src/contrast";
import { readFileSync } from "node:fs";

// Fitness function: every theme in every mode stays readable (WCAG AA, 4.5:1 for text).
const TEXT_PAIRS = [
  ["ink", "paper"],
  ["inkMuted", "paper"],
  ["bad", "paper"],
  ["good", "paper"],
  ["onAction", "action"],
  ["onHeader", "header"],
  ["onAttention", "attention"],
  ["ink", "field"],
] as const;

describe("contrast", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  for (const theme of THEMES) {
    for (const mode of MODES) {
      for (const [fg, bg] of TEXT_PAIRS) {
        it(`${theme} ${mode}: ${fg} on ${bg} is at least 4.5:1`, () => {
          const p = TOKENS[theme].palettes[mode];
          expect(contrastRatio(p[fg], p[bg])).toBeGreaterThanOrEqual(mode === "contrast" ? 7 : 4.5);
        });
      }
    }
  }
});

describe("stylesheet", () => {
  it("has one rule per theme and mode", () => {
    const css = tokensStylesheet();
    expect(css.match(/\[data-fc-theme=/g)?.length).toBe(THEMES.length * MODES.length);
  });

  it("gives every palette the same keys, so no theme can miss a colour", () => {
    const keys = Object.keys(TOKENS.ticket.palettes.light).sort();
    for (const theme of THEMES)
      for (const mode of MODES) {
        expect(Object.keys(TOKENS[theme].palettes[mode]).sort()).toEqual(keys);
      }
  });
});

describe("generated tokens.css", () => {
  it("is up to date with tokens.ts (run pnpm --filter @foodcost/ui tokens)", () => {
    const file = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");
    expect(file.endsWith(tokensStylesheet())).toBe(true);
  });
});
