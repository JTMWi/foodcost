import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * One checkbox. Every yes-or-no on a screen is the shared `Check` (`@foodcost/ui`), so the box, its tap size, its spacing and its words
 * look alike everywhere. A screen writes `<input type="checkbox">` by hand only where the row around the box is its own: the places below,
 * each with its reason. A new place is a change to this list, made on purpose.
 */

const ROOT = join(import.meta.dirname, "../../..");
const ALLOWED: Record<string, string> = {
  "packages/ui/src/components/index.tsx": "the shared Check itself",
  "apps/admin/src/screens/Backups.tsx": "a conflict row with a bold name and a diff beside its box",
  "apps/admin/src/screens/LookSamples.tsx": "a drawn sample of a page, not a control",
  "apps/admin/src/screens/template-page.tsx": "a drawn sample of a page from a template, not a control",
  "apps/web/src/cooking.tsx": "a cooking-mode step, a row of its own that turns grey when ticked",
  "packages/ui/src/home-arrange/index.tsx": "the show switch beside each Home block, with the grip and move buttons",
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" || e.name === "test" ? [] : sources(path);
    return e.name.endsWith(".tsx") ? [path] : [];
  });
}

describe("checkboxes", () => {
  it("are the shared Check, except where a row is its own", () => {
    const found: string[] = [];
    for (const top of ["apps", "packages"])
      for (const app of readdirSync(join(ROOT, top))) {
        const files = (() => {
          try {
            return sources(join(ROOT, top, app, "src"));
          } catch {
            return [];
          }
        })();
        for (const f of files) if (/type="checkbox"/.test(readFileSync(f, "utf8"))) found.push(f.slice(ROOT.length + 1));
      }
    expect(found.filter((f) => !(f in ALLOWED)).sort()).toEqual([]);
  });
});
