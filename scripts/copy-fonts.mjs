// Copies the menu fonts (packages/media/src/fonts.ts) from the pinned @fontsource packages into apps/screen/public/fonts at build time:
// woff2 files for Latin and Latin Extended, regular, bold and italic where the family has them, one faces.css and the licence text of each.
// A package whose licence is not the SIL Open Font License stops the build. Nothing here is committed (public/fonts is ignored).
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONTS } from "../packages/media/src/fonts.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const screen = join(root, "apps", "screen");
const out = join(screen, "public", "fonts");
const need = createRequire(join(screen, "package.json"));
const RANGES = {
  latin:
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  "latin-ext":
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
};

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
