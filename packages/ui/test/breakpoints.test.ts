import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * One desk breakpoint. A page is a phone column, a tablet from 700 px and a desk from 1100 px (`DESK_FROM` and `TABLET_FROM` in `arranged.tsx`), in every
 * app, so a screen does not switch layout at 860 or 900 px on its own. A wide-screen extra from 1500 px is allowed. Screens of the `apps/screen` app and the
 * menu styles are drawn for a TV and are not counted.
 */

const ROOT = join(import.meta.dirname, "../../..");
const FROM = [700, 1100, 1500];

function styles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" || e.name === "test" ? [] : styles(path);
    return e.name.endsWith(".css") ? [path] : [];
  });
}

const FILES = ["web", "shifts", "inventory", "admin", "rentout"]
  .flatMap((a) => styles(join(ROOT, "apps", a, "src")))
  .concat(styles(join(ROOT, "packages/ui/src")))
  .filter((f) => !/menu-display|picture-menu|tokens\.css/.test(f));

describe("breakpoints", () => {
  it("finds the style files", () => {
    expect(FILES.length).toBeGreaterThan(5);
  });

  it("starts a wider layout only at 700, 1100 or 1500 px", () => {
    const odd = FILES.flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/@media[^{]*\(min-width:\s*(\d+)px\)/g)]
        .filter((m) => !FROM.includes(Number(m[1])))
        .map((m) => `${f.slice(ROOT.length + 1)}: min-width ${m[1]}px`),
    );
    expect(odd).toEqual([]);
  });
});
