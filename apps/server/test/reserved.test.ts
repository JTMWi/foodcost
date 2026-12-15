import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Parked on 2026-12-10: tables and packages that were built ahead of the feature that needs them
 * (Dimona, ADR 0004; till connections, ADR 0006 and 0010). They stay, empty and
 * unused, and get no new code until that feature is actually being built. This test keeps the
 * list in CLAUDE.md ("Reserved, not in use yet") honest: when a feature starts using one of
 * these, take it off both lists in the same change.
 *
 * Taken off on 2026-12-11, when John started shift planning (ADR 0017): the tables `staff` and
 * `employment_contracts`, and `packages/staff` for people, positions and sites. What that package
 * knows about who files Dimona stays parked.
 *
 * Taken off on 2026-12-12, with the Dimona list (ADR 0020): the table `dimona_declarations`, which now keeps
 * the declarations people file by hand, and the sealed national number on `staff`, which the list's file needs.
 *
 * Taken off on 2026-12-15, when John started the build of our own till (phase 1 of the till plan, ADR 0011): the tables
 * `menu_versions` and `departments`, which publishing a menu for a till writes and reads. `packages/till` stays parked until the
 * own-till adapter is built.
 */
const RESERVED_TABLES: string[] = [];
const RESERVED_PACKAGES = ["@foodcost/till"];
/** Parked parts of a package that is otherwise in use: nothing outside the package names them. */
const RESERVED_NAMES = ["getDimonaSchedule", "setDimonaMode", "modeOn", "DimonaModePeriod"];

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
  .filter((p) => !["packages/db", "packages/backup", "packages/till"].includes(p.replaceAll("\\", "/")))
  .flatMap((p) => sources(join(p, "src")))
  .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

describe("parked scope", () => {
  it("no feature reads or writes a reserved table", () => {
    expect(feature.length).toBeGreaterThan(100);
    // A query on the table, or a recorded write to it; the bare word (a label on a screen) is not use.
    const uses = (table: string) => new RegExp(`(From|Into|Table|Join)\\(\\s*"${table}["\\s]|Row\\(\\s*\\w+,\\s*\\w+,\\s*"${table}"`);
    for (const table of RESERVED_TABLES)
      expect(
        feature.filter((f) => uses(table).test(f.text)).map((f) => f.file),
        table,
      ).toEqual([]);
    // The check itself works: a table that is in use is found.
    expect(feature.some((f) => uses("recipes").test(f.text))).toBe(true);
    expect(feature.some((f) => uses("recipe_lines").test(f.text))).toBe(true);
  });

  it("no app or package uses a reserved package", () => {
    for (const name of RESERVED_PACKAGES)
      expect(
        feature.filter((f) => f.text.includes(`"${name}"`)).map((f) => f.file),
        name,
      ).toEqual([]);
  });

  it("no app or package uses a parked part of a package that is in use", () => {
    for (const name of RESERVED_NAMES)
      expect(
        feature
          .filter((f) => !f.file.replaceAll("\\", "/").startsWith("packages/staff/") && new RegExp(`\\b${name}\\b`).test(f.text))
          .map((f) => f.file),
        name,
      ).toEqual([]);
  });

  it("says so in CLAUDE.md", () => {
    const rules = readFileSync(join(root, "CLAUDE.md"), "utf8");
    const section = rules.slice(rules.indexOf("## Reserved, not in use yet"));
    expect(section.length).toBeGreaterThan(100);
    for (const name of [...RESERVED_TABLES, ...RESERVED_PACKAGES.map((p) => p.replace("@foodcost/", "packages/")), "dimona-mode.ts"])
      expect(section, name).toContain(name);
    // What shift planning took off the list is not named as a parked table any more.
    expect(section).not.toMatch(/Tables[^\n]*`staff`/);
    expect(section).not.toMatch(/Tables[^\n]*`employment_contracts`/);
    expect(section).not.toMatch(/Tables[^\n]*`menu_versions`/);
  });
});
