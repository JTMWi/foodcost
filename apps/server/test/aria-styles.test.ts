import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ARIA_STYLE_HASHES } from "../src/aria-styles.ts";

// The library is a dependency of the shared design package, so it is found from there.
const ui = join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ui/package.json");
const components = createRequire(ui).resolve("react-aria-components");
const dist = join(dirname(createRequire(components).resolve("react-aria/package.json")), "dist");

function scripts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? scripts(join(dir, e.name)) : e.name.endsWith(".mjs") ? [join(dir, e.name)] : [],
  );
}

/** The style texts the library writes into a page, as a browser hashes them. */
function writtenStyles(): { file: string; hash: string }[] {
  const found: { file: string; hash: string }[] = [];
  for (const file of scripts(dist)) {
    const code = readFileSync(file, "utf8");
    if (!code.includes("createElement('style')") && !code.includes('createElement("style")')) continue;
    const texts = [...code.matchAll(/style\.textContent = `([^`]*)`\.trim\(\)/g)];
    if (texts.length === 0) found.push({ file, hash: "a style this test cannot read" });
    for (const [, template] of texts) {
      // A name inside the text is a constant of the same file.
      const text = template!.replace(/\$\{([^}]+)\}/g, (_, name: string) => {
        const value = new RegExp(`const ${name.trim().replace(/\$/g, "\\$")} = '([^']*)'`).exec(code);
        if (!value) throw new Error(`${file}: no value for ${name}`);
        return value[1]!;
      });
      found.push({ file, hash: `'sha256-${createHash("sha256").update(text.trim()).digest("base64")}'` });
    }
  }
  return found;
}

describe("the styles React Aria writes into a page", () => {
  it("are exactly the ones the security header allows", () => {
    const written = writtenStyles();
    expect(written.length).toBeGreaterThan(0);
    // When this fails after an update of the library: read what the changed style does, then put these hashes in src/aria-styles.ts.
    expect(written.map((w) => w.hash).sort()).toEqual([...ARIA_STYLE_HASHES].sort());
  });

  it("are allowed by hash only, never by a wider rule", () => {
    for (const hash of ARIA_STYLE_HASHES) expect(hash).toMatch(/^'sha256-[A-Za-z0-9+/]{43}='$/);
  });
});
