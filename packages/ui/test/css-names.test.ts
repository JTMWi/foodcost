import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * One class name, one job. The select-all box on the Menu list was drawn tilted with its words turned because the phone app's
 * style sheet had two different rules called `.fc-tick`: a check-mark glyph (rotated 40 degrees, a few pixels wide) and a row of
 * a box with words. A label that took the name for its row also took the glyph's rotation. Layout needs a real browser to see, so
 * this reads the style sheets instead: a plain class that is declared in more than one place must not turn anything by any of them
 * (a `transform` or a `writing-mode`), because then the other places inherit the turn. Give the glyph, or the turned thing, a name of its own.
 */

const ROOT = join(import.meta.dirname, "../../..");
const UI = "packages/ui/src/styles.css";
// What each app loads together: the shared sheet and the app's own.
const SHEETS = ["web", "admin", "inventory", "shifts", "rentout", "screen"].map((app) => ({
  app,
  files: [UI, `apps/${app}/src/styles.css`],
}));

/** The rules at the top level of a style sheet (not inside @media and the like), as selector and body. */
export function topRules(css: string): { selector: string; body: string }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: { selector: string; body: string }[] = [];
  let depth = 0;
  let start = 0;
  let selector = "";
  let bodyFrom = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      if (depth === 0) {
        selector = text.slice(start, i).trim();
        bodyFrom = i + 1;
      }
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        if (!selector.startsWith("@")) rules.push({ selector, body: text.slice(bodyFrom, i) });
        start = i + 1;
      }
    } else if (c === ";" && depth === 0) start = i + 1;
  }
  return rules;
}

/** Plain class names declared in more than one place where some declaration turns the element. */
export function turnedAndShared(sheets: string[]): string[] {
  const by = new Map<string, string[]>();
  for (const css of sheets)
    for (const { selector, body } of topRules(css)) if (/^\.[\w-]+$/.test(selector)) by.set(selector, [...(by.get(selector) ?? []), body]);
  return [...by]
    .filter(([, bodies]) => bodies.length > 1 && bodies.some((b) => /(^|[;\s])(transform|writing-mode)\s*:/.test(b)))
    .map(([selector]) => selector);
}

describe("class names in the style sheets", () => {
  it("finds a name that is both a turned glyph and something else", () => {
    const old = `.fc-tick { display: inline-block; width: 0.45em; transform: rotate(40deg); }
      .fc-tick { display: flex; gap: 10px; }
      .fc-ok { display: flex; } .fc-ok { gap: 4px; }
      @media (min-width: 1px) { .fc-x { transform: none; } .fc-x { color: red; } }`;
    expect(turnedAndShared([old])).toEqual([".fc-tick"]);
  });

  for (const { app, files } of SHEETS)
    it(`${app}: no shared class name turns the element`, () => {
      expect(turnedAndShared(files.map((f) => readFileSync(join(ROOT, f), "utf8")))).toEqual([]);
    });
});
