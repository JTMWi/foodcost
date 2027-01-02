import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLISHED_CLASSES } from "@foodcost/template-css";

/*
 * The class names a template's style sheet may name (ADR 0050, seventh step) are a promise: a business's sheet names them, so
 * each must stay drawn by the shared style sheet (or the back office's own). Renaming one is a change to make with its line in
 * the changelog, never by chance.
 */
const ROOT = join(import.meta.dirname, "../../..");

describe("the published class names", () => {
  it("are all declared by the shared style sheet, or by the back office's for the bo- names", () => {
    const shared = readFileSync(join(ROOT, "packages/ui/src/styles.css"), "utf8");
    const admin = readFileSync(join(ROOT, "apps/admin/src/styles.css"), "utf8");
    const screens = readFileSync(join(ROOT, "apps/screen/src/styles.css"), "utf8");
    const missing = PUBLISHED_CLASSES.filter(
      (name) =>
        !new RegExp(`\\.${name.replace(/[-]/g, "\\-")}(?![A-Za-z0-9_-])`).test(
          name.startsWith("bo-") ? admin : name.startsWith("sc-") ? screens : shared,
        ),
    );
    expect(missing).toEqual([]);
  });
});
