import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Shift planning must be able to run alone (ADR 0017): its code stands on the shared base (database, sign-in
 * and roles, the design system) and never on food costing. This fails when a shift planning file imports recipe,
 * price, stock or import code, or when its package starts depending on one of those.
 */
const root = join(import.meta.dirname, "..", "..", "..");
/** Everything that is shift planning: its app, its packages, and its route files on the server. */
const SHIFT_DIRS = [
  "apps/shifts/src",
  "apps/admin/src",
  "apps/screen/src",
  "packages/staff/src",
  "packages/shifts/src",
  "packages/tasks/src",
  "packages/media/src",
];
const SHIFT_FILES = [
  "apps/server/src/people-routes.ts",
  "apps/server/src/site-routes.ts",
  "apps/server/src/app-routes.ts",
  "apps/server/src/roster-routes.ts",
  "apps/server/src/check-routes.ts",
  "apps/server/src/document-routes.ts",
  "apps/server/src/slide-routes.ts",
];
const SHIFT_PACKAGES = [
  "apps/shifts",
  "apps/admin",
  "apps/screen",
  "packages/staff",
  "packages/shifts",
  "packages/tasks",
  "packages/media",
];
const FOOD_COSTING = ["@foodcost/kitchen", "@foodcost/costing", "@foodcost/stock", "@foodcost/importer", "@foodcost/till"];

function sources(dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node_modules" ? [] : sources(join(dir, e.name))) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}
/** What a file imports: `from "x"`, `import "x"` and `import("x")`. */
const imports = (text: string) => [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);

describe("shift planning stands alone", () => {
  const files = [...SHIFT_DIRS.flatMap(sources), ...SHIFT_FILES];

  it("looks at the real files", () => {
    expect(files.length).toBeGreaterThan(12);
    expect(files.some((f) => f.replaceAll("\\", "/").startsWith("apps/shifts/src/"))).toBe(true);
    for (const f of SHIFT_FILES) expect(existsSync(join(root, f)), f).toBe(true);
    // The check itself works: food costing's own routes are found.
    expect(imports(readFileSync(join(root, "apps/server/src/recipe-routes.ts"), "utf8"))).toContain("@foodcost/kitchen");
  });

  it("imports no food costing code", () => {
    const found: string[] = [];
    for (const file of files) {
      for (const name of imports(readFileSync(join(root, file), "utf8"))) {
        const outside = FOOD_COSTING.some((p) => name === p || name.startsWith(`${p}/`));
        // A relative path into another app or package would get around the package name.
        const reachesOut = /^(\.\.\/)+(apps|packages)\//.test(name) || /\/(kitchen|costing|stock|importer|web|inventory)\/src\//.test(name);
        if (outside || reachesOut) found.push(`${file} imports ${name}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("depends on no food costing package", () => {
    for (const dir of SHIFT_PACKAGES) {
      const file = join(root, dir, "package.json");
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, string> | undefined>;
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies });
      expect(
        deps.filter((d) => FOOD_COSTING.includes(d)),
        dir,
      ).toEqual([]);
    }
  });
});
