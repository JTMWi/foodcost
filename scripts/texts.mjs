// Checks the words on the screens (`pnpm texts`, part of `pnpm check`):
//  - every text in a catalogue is used somewhere, and sits in the file named after its screen;
//  - "x_one" comes with "x_other";
//  - no text is a piece of a sentence (starts with a comma or a space, ends with a space);
//  - another language has no text English lacks, and keeps the same {{values}}.
// That a screen asks only for texts that exist is the type checker's job; that no words are written straight
// into a screen is ESLint's.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

const PARTS = [
  "apps/web/src",
  "apps/admin/src",
  "apps/screen/src",
  "apps/inventory/src",
  "apps/shifts/src",
  "apps/rentout/src",
  "packages/ui/src",
  "packages/ui/src/home-arrange",
];
const problems = [];
const notes = [];
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const values = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
const base = (key) => key.replace(/_(zero|one|two|few|many|other)$/, "");

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "locales" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

/** language -> { key: text }, from locales/<language>/*.json or locales/<language>.json */
function catalogues(part) {
  const out = {};
  const dir = join(part, "locales");
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      out[name] = {};
      for (const file of readdirSync(path).filter((f) => f.endsWith(".json"))) {
        const texts = read(join(path, file));
        for (const key of Object.keys(texts)) {
          if (!key.startsWith(`${basename(file, ".json")}.`))
            problems.push(`${join(path, file)}: "${key}" belongs in ${key.split(".")[0]}.json`);
          if (key in out[name]) problems.push(`${join(path, file)}: "${key}" is there twice`);
        }
        Object.assign(out[name], texts);
      }
    } else if (name.endsWith(".json")) out[basename(name, ".json")] = read(path);
  }
  return out;
}

for (const part of PARTS) {
  if (!existsSync(join(part, "locales"))) continue;
  const all = catalogues(part);
  const english = all.en;
  if (!english) {
    problems.push(`${part}: no English catalogue`);
    continue;
  }
  const code = sources(part)
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  for (const key of Object.keys(english)) {
    // Unit names are looked up by the unit ("unit.each.short"), so no screen writes the whole key.
    if (!key.startsWith("unit.") && !code.includes(`"${base(key)}"`))
      problems.push(`${part}: "${key}" is not used by any screen. Take it out of the catalogue.`);
    if (key.endsWith("_one") && !(`${base(key)}_other` in english)) problems.push(`${part}: "${key}" has no "${base(key)}_other"`);
    // A piece of a sentence gives itself away: it starts or ends with a space, or starts with a comma, full stop or bracket.
    if (typeof english[key] === "string" && /^[\s,;:.(·]|\s$/.test(english[key]))
      problems.push(
        `${part}: "${key}" is a piece of a sentence ("${english[key]}"). Write the whole sentence, with {{values}} for what changes.`,
      );
  }
  for (const [language, texts] of Object.entries(all)) {
    if (language === "en") continue;
    for (const [key, text] of Object.entries(texts)) {
      const source = english[key] ?? english[`${base(key)}_other`];
      if (source === undefined) problems.push(`${part} (${language}): "${key}" is not in the English catalogue`);
      else if (values(text).some((v) => !values(source).includes(v) && v !== "count"))
        problems.push(`${part} (${language}): "${key}" uses a value English does not have: ${values(text).join(", ")}`);
    }
    const missing = Object.keys(english).filter((key) => !(key in texts) && !Object.keys(texts).some((k) => base(k) === base(key)));
    if (missing.length) notes.push(`${part} (${language}): ${missing.length} texts not translated yet; they are shown in English.`);
  }
  notes.push(`${part}: ${Object.keys(english).length} texts`);
}

for (const line of notes) console.log(line);
if (problems.length) {
  for (const line of problems) console.error(line);
  process.exit(1);
}
