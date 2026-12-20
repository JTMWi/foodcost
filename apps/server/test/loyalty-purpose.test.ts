import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * The purpose limit of the guest loyalty card (ADR 0039; John, 19 December 2026): what is kept about a guest is used only for
 * participation in promotions and loyalty points. It is kept in code, not only in words: this test lists every file that may read
 * guests' tables or import the package, so a report, a price comparison or an AI feature that reaches for them fails the build.
 * A later phase that really needs another file (the guest page, the till link, promotion mail) adds it to this list in the same change.
 */
const MAY_NAME_THE_TABLES = [
  "packages/db/", // the schema, the migrations and the scope's table list
  "packages/backup/src/tables.ts", // says why they are not in the business backup
  "packages/loyalty/",
  "apps/server/test/loyalty-purpose.test.ts",
];
const MAY_IMPORT_THE_PACKAGE = ["apps/server/src/loyalty-routes.ts"];

const root = join(import.meta.dirname, "..", "..", "..");
function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? ["node_modules", "dist", "public"].includes(e.name)
        ? []
        : sources(join(dir, e.name))
      : /\.(ts|tsx|mjs)$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
}
const files = ["packages", "apps", "e2e", "scripts"].flatMap((d) => {
  try {
    return sources(d);
  } catch {
    return [];
  }
});
const text = (f: string) => readFileSync(join(root, f), "utf8");
const under = (f: string, list: string[]) => list.some((p) => f === p || (p.endsWith("/") && f.startsWith(p)));

describe("the loyalty card is used only for points and promotions", () => {
  it("names guests' tables only where the list says", () => {
    const names = files.filter((f) => /loyalty_(guests|cards|consents|ledger)/.test(text(f)));
    expect(names.filter((f) => !under(f, MAY_NAME_THE_TABLES))).toEqual([]);
  });

  it("is imported only by the files the list says", () => {
    const imports = files.filter((f) => /["']@foodcost\/loyalty["']/.test(text(f)));
    expect(imports.filter((f) => !under(f, [...MAY_IMPORT_THE_PACKAGE, "packages/loyalty/", "apps/server/test/"]))).toEqual([]);
    expect(imports).toContain("apps/server/src/loyalty-routes.ts");
  });

  it("depends on the database package and nothing else of ours", () => {
    const own = files.filter((f) => f.startsWith("packages/loyalty/src/"));
    expect(own.length).toBeGreaterThan(3);
    for (const f of own)
      for (const [, from] of text(f).matchAll(/from\s+["']([^"']+)["']/g)) {
        const ok = from!.startsWith("./") || from!.startsWith("node:") || from === "@foodcost/db";
        expect(ok, `${f} imports ${from}`).toBe(true);
      }
  });

  it("is never part of what an API token reaches", () => {
    expect(text("apps/server/src/api-v1.ts")).toMatch(/\|loyalty\|/);
  });
});
