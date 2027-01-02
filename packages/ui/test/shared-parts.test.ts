import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * One chip, one link button, one table. A small choice is `Chip`, a button that reads as a link is `LinkButton`, and a table of figures is
 * `DataTable` (all in `packages/ui/src/components`), so focus, size and spacing are written once. A screen that draws `<button className="fc-chip">`,
 * `<table>` or `className="inv-link"` by hand is refused here. A chip that only labels (a `<span className="fc-chip">`) is not a button and stays.
 */

const ROOT = join(import.meta.dirname, "../../..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" || e.name === "test" ? [] : sources(path);
    return e.name.endsWith(".tsx") ? [path] : [];
  });
}

const FILES = readdirSync(join(ROOT, "apps")).flatMap((a) => {
  try {
    return sources(join(ROOT, "apps", a, "src"));
  } catch {
    return [];
  }
});

describe("shared parts", () => {
  it("finds the screens", () => {
    expect(FILES.length).toBeGreaterThan(50);
  });

  it("draws no chip, link button or table by hand", () => {
    const by_hand = FILES.flatMap((f) => {
      const text = readFileSync(f, "utf8");
      const at = (i: number) => `${f.slice(ROOT.length + 1)}:${text.slice(0, i).split("\n").length}`;
      const found: string[] = [];
      for (const m of text.matchAll(/<button\b/g)) {
        const tag = text.slice(m.index, m.index + 400).split(/<\/button>|\/>/)[0]!;
        if (/className="[^"]*\bfc-chip\b/.test(tag)) found.push(`${at(m.index)} chip`);
      }
      for (const m of text.matchAll(/<table\b/g)) found.push(`${at(m.index)} table`);
      for (const m of text.matchAll(/className="[^"]*\binv-link\b/g)) found.push(`${at(m.index)} link button`);
      return found;
    });
    expect(by_hand).toEqual([]);
  });
});
