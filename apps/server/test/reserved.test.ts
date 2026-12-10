import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Parked on 2026-12-10: tables and packages that were built ahead of the feature that needs them
 * (staff contracts and Dimona, ADR 0004; till connections, ADR 0006 and 0010). They stay, empty and
 * unused, and get no new code until that feature is actually being built. This test keeps the
 * list in CLAUDE.md ("Reserved, not in use yet") honest: when a feature starts using one of
 * these, take it off both lists in the same change.
 */
const RESERVED_TABLES = ["employment_contracts", "dimona_declarations", "departments", "menu_versions"];
const RESERVED_PACKAGES = ["@foodcost/till", "@foodcost/staff"];

const root = join(import.meta.dirname, "..", "..", "..");
function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? e.name === "node_modules" || e.name === "dist"
        ? []
        : sources(join(dir, e.name))
      : /\.(ts|tsx)$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
}
// The database and backup packages name every table (schema, migrations, what a backup holds): that is not use.
const feature = ["apps", "packages"]
  .flatMap((top) => readdirSync(join(root, top)).map((name) => join(top, name)))
  .filter((p) => !["packages/db", "packages/backup", "packages/till", "packages/staff"].includes(p.replaceAll("\\", "/")))
  .flatMap((p) => sources(join(p, "src")))
  .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

describe("parked scope", () => {
  it("no feature reads or writes a reserved table", () => {
    expect(feature.length).toBeGreaterThan(100);
    for (const table of RESERVED_TABLES)
      expect(
        feature.filter((f) => f.text.includes(`"${table}"`)).map((f) => f.file),
        table,
      ).toEqual([]);
  });

  it("no app or package uses a reserved package", () => {
    for (const name of RESERVED_PACKAGES)
      expect(
        feature.filter((f) => f.text.includes(`"${name}"`)).map((f) => f.file),
        name,
      ).toEqual([]);
  });

  it("says so in CLAUDE.md", () => {
    const rules = readFileSync(join(root, "CLAUDE.md"), "utf8");
    const section = rules.slice(rules.indexOf("## Reserved, not in use yet"));
    expect(section.length).toBeGreaterThan(100);
    for (const name of [...RESERVED_TABLES, ...RESERVED_PACKAGES.map((p) => p.replace("@foodcost/", "packages/"))])
      expect(section, name).toContain(name);
  });
});
