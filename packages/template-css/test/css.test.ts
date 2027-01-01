import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALLOWED_PROPERTIES, CSS_MAX, PUBLISHED_CLASSES, checkCss, describeCssProblem, printCss, readCss } from "../src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const good = `/* A warm band */
.fc-header { background: #7a2e1d; color: #fff; }
.fc-header__title, .fc-tab-menu { font-family: "Source Serif 4", Georgia, serif; letter-spacing: 0.02em; }
.fc-arr__panel .fc-figure:hover > .fc-figure__value { color: var(--fc-accent); font-weight: 700 !important; }
.fc-line:nth-child(2n) { background: rgb(0 0 0 / 4%); }
@media (min-width: 700px) {
  .fc-arr__main { max-width: calc(100% - 2rem); gap: 12px; }
}
.fc-button--secondary { display: none; }
`;

describe("the checked style sheet", () => {
  it("keeps a sheet of published names, allowed properties, pseudo-classes, a width query and hiding, and prints it back scoped", () => {
    const { rules, problems } = readCss(good);
    expect(problems).toEqual([]);
    expect(rules.map((r) => [r.selectors.join(", "), r.media])).toEqual([
      [".fc-header", null],
      [".fc-header__title, .fc-tab-menu", null],
      [".fc-arr__panel .fc-figure:hover > .fc-figure__value", null],
      [".fc-line:nth-child(2n)", null],
      [".fc-arr__main", "(min-width: 700px)"],
      [".fc-button--secondary", null],
    ]);
    expect(rules[2]!.declarations).toEqual([
      { property: "color", value: "var(--fc-accent)", line: 4 },
      { property: "font-weight", value: "700 !important", line: 4 },
    ]);
    const printed = printCss(rules, ".bo-sample");
    expect(printed).toContain(".bo-sample .fc-header__title, .bo-sample .fc-tab-menu {");
    expect(printed).toContain(
      "@media (min-width: 700px) {\n  .bo-sample .fc-arr__main {\n    max-width: calc(100% - 2rem);\n    gap: 12px;\n  }\n}",
    );
    // Printed again, the sheet says the same.
    expect(readCss(printCss(rules)).rules).toEqual(
      rules.map((r) => ({ ...r, line: expect.any(Number), declarations: r.declarations.map((d) => ({ ...d, line: expect.any(Number) })) })),
    );
  });

  it("names the line and the kind of every problem, and nothing that could fetch, escape or restyle the rest", () => {
    const bad = [
      "@import url(x.css);",
      ".fc-header { background: url(https://x/y.png); }",
      "button { color: red; }",
      ".fc-secret { color: red; }",
      ".fc-header::before { content: 'x'; }",
      ".fc-header:has(.x) { color: red; }",
      ".fc-header { position: fixed; }",
      ".fc-header { color: red\\0; }",
      ".fc-header { color: expression(1); }",
      "@media (prefers-color-scheme: dark) { .fc-header { color: red; } }",
      "@media (min-width: 1px) { @media (max-width: 9px) { .fc-header { color: red; } } }",
      "color: red;",
      "#id { color: red; }",
      ".fc-header { color: red; } }",
      ".fc-header { --fc-accent: #fff; --other: 1; }",
    ].join("\n");
    expect(checkCss(bad).map((p) => `${p.line} ${p.problem} ${p.detail}`)).toEqual([
      "1 syntax @import url(x.css)",
      "2 value background: url(https://x/y.png)",
      "3 selector button",
      "4 name .fc-secret",
      "5 pseudo ::before",
      "5 property content",
      "6 pseudo :has(.x)",
      "7 property position",
      "8 value color: red\\0",
      "9 value color: expression(1)",
      "10 mediaQuery (prefers-color-scheme: dark)",
      "11 mediaQuery (max-width: 9px)",
      "12 syntax color: red",
      "13 selector #id",
      "14 syntax }",
      "15 property --other",
    ]);
    expect(checkCss("x".repeat(CSS_MAX + 1))[0]).toEqual({ line: 1, problem: "tooBig", detail: `${CSS_MAX + 1}` });
    expect(checkCss(".fc-header { color: red; ")).toEqual([{ line: 1, problem: "syntax", detail: "{" }]);
    expect(checkCss("")).toEqual([]);
    expect(checkCss("/* only a comment */")).toEqual([]);
    for (const p of checkCss(bad)) expect(describeCssProblem(p)).toMatch(/^Line \d+: /);
    expect(describeCssProblem({ line: 4, problem: "name", detail: ".fc-secret" })).toBe(
      "Line 4: .fc-secret is not a published class name. The editor lists the names a style sheet may use.",
    );
  });

  it("imports nothing and has no dependency, so every app may use it", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies?: object };
    expect(pkg.dependencies ?? {}).toEqual({});
    for (const f of readdirSync(join(root, "src"))) expect(readFileSync(join(root, "src", f), "utf8")).not.toMatch(/^import /m);
    expect(new Set(PUBLISHED_CLASSES).size).toBe(PUBLISHED_CLASSES.length);
    expect(new Set(ALLOWED_PROPERTIES).size).toBe(ALLOWED_PROPERTIES.length);
    expect(ALLOWED_PROPERTIES).not.toContain("position");
    expect(ALLOWED_PROPERTIES).toContain("display");
  });
});
