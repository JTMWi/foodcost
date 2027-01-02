import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * One set of sizes. A font size in whole pixels is one of the type scale (`--fc-text-xs` ... `--fc-text-5xl`), and a 44 px touch target is
 * `--fc-touch`, both written once at the top of `packages/ui/src/styles.css`. So a business's look (ADR 0047) and a template's style sheet
 * can reach them. A style file that writes `font-size: 15px` or `min-height: 44px` by hand is refused here.
 * Left out on purpose: the store screens (`apps/screen`, big text for distance, ADR 0013) and the menu displays (a customer's artwork).
 */

const ROOT = join(import.meta.dirname, "../../..");
const SKIP = new Set(["apps/screen", "packages/ui/src/menu-display.css", "packages/ui/src/picture-menu.css"]);

// Lines that keep a pixel size, each with its reason.
const KEPT = [
  "packages/ui/src/styles.css:--fc-touch: 44px", // the definition itself
  "packages/ui/src/styles.css:font-size: 60px", // the big figure of the Prep label look
  "packages/ui/src/styles.css:font-size: 17px", // the italic figure caption of the Menu card look
  "apps/admin/src/styles.css:font-size: 28px", // the headline of the TV sample page
  "apps/admin/src/styles.css:font-size: 26px", // the column title of the TV sample page
];

function styleFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" ? [] : styleFiles(path);
    return e.name.endsWith(".css") ? [path] : [];
  });
}

const FILES = [...readdirSync(join(ROOT, "apps")).map((a) => join(ROOT, "apps", a, "src")), join(ROOT, "packages/ui/src")]
  .flatMap((d) => {
    try {
      return styleFiles(d);
    } catch {
      return [];
    }
  })
  .map((f) => f.slice(ROOT.length + 1))
  .filter((f) => !f.startsWith("apps/screen/") && !SKIP.has(f))
  .filter((f) => f !== "packages/ui/src/tokens.css");

describe("sizes", () => {
  it("finds the style files", () => {
    expect(FILES.length).toBeGreaterThan(5);
  });

  it("writes no font size or touch size by hand", () => {
    const loose = FILES.flatMap((f) =>
      readFileSync(join(ROOT, f), "utf8")
        .split("\n")
        .flatMap((line, i) => {
          const hit = /(font-size:\s*\d+(\.\d+)?px|--fc-touch:\s*44px|(min-|max-)?(height|width):\s*44px)/.exec(line);
          if (!hit) return [];
          const text = hit[0].replace(/\s+/g, " ");
          return KEPT.includes(`${f}:${text}`) ? [] : [`${f}:${i + 1} ${text}`];
        }),
    );
    expect(loose).toEqual([]);
  });

  it("defines every size it is asked for", () => {
    const css = readFileSync(join(ROOT, "packages/ui/src/styles.css"), "utf8");
    const defined = new Set([...css.matchAll(/^\s*(--fc-(?:text-[0-9a-z]+|touch)):/gm)].map((m) => m[1]));
    const used = FILES.flatMap((f) =>
      [...readFileSync(join(ROOT, f), "utf8").matchAll(/var\((--fc-(?:text-[0-9a-z]+|touch))\)/g)].map((m) => m[1]),
    );
    expect(used.filter((u) => !defined.has(u))).toEqual([]);
  });
});
