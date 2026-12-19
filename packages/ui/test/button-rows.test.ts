import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// A row of buttons stays level because the gap of `.fc-actions` spaces them, never a margin on "the second button".
// jsdom has no layout, so this reads the style sheets: a margin on `.fc-button + .fc-button` (or `~`) pushes the second
// button down in a desk-width row (it did, by 10 px, until 18 December: Cancel sat lower than Save).
const ROOT = join(import.meta.dirname, "..", "..", "..");

function stylesheets(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) stylesheets(path, found);
    else if (name.endsWith(".css")) found.push(path);
  }
  return found;
}

describe("rows of buttons", () => {
  const files = [...stylesheets(join(ROOT, "apps")), ...stylesheets(join(ROOT, "packages"))];

  it("finds the style sheets", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it("puts no margin on a button because of the one before it", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sibling = selector!.split(",").some((s) => /[+~]/.test(s) && /fc-button|button/.test(s.split(/[+~]/).pop()!));
        if (sibling && /(^|[;\s])margin(-top|-block-start)?\s*:\s*(?!0\b)[^;]*[1-9]/.test(body!)) {
          offenders.push(`${file.replace(ROOT, "")}: ${selector!.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
