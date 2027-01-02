import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * One empty list. A list with nothing in it says so with the shared `EmptyState`, so the line has the same spacing and place on every page,
 * and a button that fills the list sits under it the same way. A page that writes `... length === 0 ? <p>{t("...")}</p> : null` by hand is
 * refused here. Apps are added to this list as their pages are moved over (the back office and Shifty so far).
 */

const ROOT = join(import.meta.dirname, "../../..");
const APPS_MOVED = ["admin", "shifts", "inventory", "rentout"];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" || e.name === "test" ? [] : sources(path);
    return e.name.endsWith(".tsx") ? [path] : [];
  });
}

describe("empty lists", () => {
  for (const app of APPS_MOVED)
    it(`${app}: an empty list is the shared EmptyState`, () => {
      const by_hand = sources(join(ROOT, "apps", app, "src")).flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .map((line, i) => ({ line, at: `${f.slice(ROOT.length + 1)}:${i + 1}` }))
          .filter(({ line }) => /length === 0[^?]*\? <p( className="fc-muted")?>\{/.test(line))
          .map(({ at }) => at),
      );
      expect(by_hand).toEqual([]);
    });
});
