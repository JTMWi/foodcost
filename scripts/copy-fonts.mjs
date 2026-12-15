// Copies the menu fonts (packages/media/src/fonts.ts) from the pinned @fontsource packages into apps/screen/public/fonts at build time:
// woff2 files for Latin and Latin Extended, regular, bold and italic where the family has them, one faces.css and the licence text of each.
// A package whose licence is not the SIL Open Font License stops the build. Nothing here is committed (public/fonts is ignored).
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONTS, FONT_RANGES } from "../packages/media/src/fonts.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const screen = join(root, "apps", "screen");
const out = join(screen, "public", "fonts");
const need = createRequire(join(screen, "package.json"));
const RANGES = FONT_RANGES;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let files = 0;
for (const fam of FONTS) {
  const dir = dirname(need.resolve(`@fontsource/${fam.id}/package.json`));
  const licence = readFileSync(join(dir, "LICENSE"), "utf8");
  if (!/SIL OPEN FONT LICENSE/i.test(licence)) throw new Error(`@fontsource/${fam.id} is not under the SIL Open Font License`);
  const target = join(out, fam.id);
  mkdirSync(target);
  writeFileSync(join(target, "LICENSE.txt"), licence);
  const have = new Set(readdirSync(join(dir, "files")));
  let css = "";
  for (const [weight, style] of [
    [400, "normal"],
    [700, "normal"],
    [400, "italic"],
    [700, "italic"],
  ]) {
    for (const subset of ["latin-ext", "latin"]) {
      const file = `${fam.id}-${subset}-${weight}-${style}.woff2`;
      if (!have.has(file)) continue;
      copyFileSync(join(dir, "files", file), join(target, file));
      files++;
      css += `@font-face{font-family:"${fam.name}";font-style:${style};font-weight:${weight};font-display:swap;src:url("./${file}") format("woff2");unicode-range:${RANGES[subset]}}\n`;
    }
  }
  if (!css) throw new Error(`@fontsource/${fam.id} has no Latin files`);
  writeFileSync(join(target, "faces.css"), css);
}
console.log(`fonts: ${FONTS.length} families, ${files} files`);
