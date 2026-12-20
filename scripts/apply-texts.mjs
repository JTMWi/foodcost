// Writes the texts exported from the back office (Texts, "Download as JSON") into the locale files:
//   node scripts/apply-texts.mjs texts.json
// The file is { part: { language: { key: text } } }. A key goes into the file named after its first word, as `pnpm texts` expects;
// a text already there is replaced, a new one is added at the end. Run `pnpm texts` and `pnpm format` afterwards, then commit.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/apply-texts.mjs texts.json");
  process.exit(1);
}
const input = JSON.parse(readFileSync(file, "utf8"));
const pathOf = (part, language, key) => {
  if (part === "ui") return `packages/ui/src/locales/${language}.json`;
  if (part === "ui-arrange") return `packages/ui/src/home-arrange/locales/${language}/arrange.json`;
  return `apps/${part}/src/locales/${language}/${key.split(".")[0]}.json`;
};
let changed = 0;
for (const [part, languages] of Object.entries(input))
  for (const [language, texts] of Object.entries(languages))
    for (const [key, text] of Object.entries(texts)) {
      const path = pathOf(part, language, key);
      if (!existsSync(path)) {
        console.warn(`skipped ${part}/${language}/${key}: ${path} does not exist (a new language starts with a copy of the English files)`);
        continue;
      }
      const catalogue = JSON.parse(readFileSync(path, "utf8"));
      if (catalogue[key] === text) continue;
      catalogue[key] = text;
      writeFileSync(path, `${JSON.stringify(catalogue, null, 2)}\n`);
      changed++;
    }
console.log(`${changed} texts written.`);
