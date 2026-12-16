import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cssVariables, MODES, THEMES } from "@foodcost/ui";

/* The ten position colours are an edge and a swatch: each must stand out (3 to 1) from the paper of every look. */
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("position colours", () => {
  const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");
  const colours = [...css.matchAll(/\.sh-pos--(\d+) \{\s*--sh-pos: (#[0-9a-f]{6});/g)].map((m) => ({ n: Number(m[1]), hex: m[2]! }));

  it("are ten, numbered 1 to 10, all different", () => {
    expect(colours.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(colours.map((c) => c.hex)).size).toBe(10);
  });

  it("read at 3 to 1 or better on the paper of every look and mode", () => {
    for (const theme of THEMES)
      for (const mode of MODES) {
        const paper = cssVariables(theme, mode)["--fc-paper"]!;
        for (const c of colours) expect(contrast(c.hex, paper), `${theme} ${mode} colour ${c.n} on ${paper}`).toBeGreaterThanOrEqual(3);
      }
  });
});
