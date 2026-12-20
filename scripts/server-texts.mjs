// The sentences the server sends to people (ADR 0015, "server messages"): `new InputError("…")` and `new ConflictError("…")` with a fixed
// sentence, and fixed `error: "…"` answers of the routes. A screen looks such a sentence up in the language it is in
// (`serverText` in `@foodcost/ui`), so a language is a file of the same sentences:
//   packages/ui/src/server-texts/en.json  (written by this script: `node scripts/server-texts.mjs --write`; the check says when it is stale)
//   packages/ui/src/server-texts/<language>.json  (the sentences in that language; one it lacks stays English)
// A sentence with values in it ("There is already a position called ${name}.") is not listed: it gets a name (`say` on the error) and its
// own text in the catalogues.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["packages", "apps/server/src"];
const DIR = "packages/ui/src/server-texts";
const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "test" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.ts$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
// Texts of push and mail have their own catalogue (`packages/push/src/texts-<language>.ts`), looked up on the server, not by a screen.
const PUSH_AND_MAIL =
  /^packages\/push\/src\/texts-|^packages\/shifts\/src\/(mailbox|pushbox|timed)\.ts$|^apps\/server\/src\/(kitchen-pushes|invitation-mail)\.ts$/;
const sources = ROOTS.flatMap((r) => (existsSync(r) ? files(r) : [])).filter(
  (f) => !f.startsWith("packages/ui/") && !PUSH_AND_MAIL.test(f),
);
const found = new Map();
const SENTENCE = /(?:new (?:InputError|ConflictError)\(\s*|\berror:\s*)"((?:[^"\\\n]|\\.)+)"/g;
let templated = 0;
for (const file of sources) {
  const code = readFileSync(file, "utf8");
  for (const m of code.matchAll(SENTENCE)) {
    const text = JSON.parse(`"${m[1]}"`);
    if (/^[A-Z]/.test(text) && text.includes(" ") && /[.?!]$/.test(text)) found.set(text, file);
  }
  // A sentence with values: its name is the English text with {{values}} in it (`say.key`), written in the code beside the sentence.
  for (const m of code.matchAll(/"((?:[^"\\\n]|\\.)*\{\{\w+\}\}(?:[^"\\\n]|\\.)*)"/g)) {
    const text = JSON.parse(`"${m[1]}"`);
    if (/^[A-Z{]/.test(text) && text.includes(" ")) found.set(text, file);
  }
  for (const m of code.matchAll(/\bkey:\s*"((?:[^"\\\n]|\\.)+)"/g)) {
    const text = JSON.parse(`"${m[1]}"`);
    if (/^[A-Z]/.test(text) && text.includes(" ") && /[.?!]$/.test(text)) found.set(text, file);
  }
  templated += [...code.matchAll(/new (?:InputError|ConflictError)\(\s*`/g)].length;
}
const english = Object.fromEntries([...found.keys()].sort().map((t) => [t, t]));
const write = process.argv.includes("--write");
const path = join(DIR, "en.json");
const text = `${JSON.stringify(english, null, 2)}\n`;
if (write) writeFileSync(path, text);
const problems = [];
if (!write && (!existsSync(path) || readFileSync(path, "utf8") !== text))
  problems.push(`${path} is out of date. Run: node scripts/server-texts.mjs --write`);
for (const name of readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "en.json")) {
  const language = JSON.parse(readFileSync(join(DIR, name), "utf8"));
  for (const [key, translated] of Object.entries(language)) {
    if (!(key in english))
      problems.push(`${name}: "${key}" is not a sentence the server sends (any more). Take it out or fix the spelling.`);
    else if (typeof translated !== "string" || !translated.trim()) problems.push(`${name}: "${key}" has no text.`);
    else {
      const holes = (x) => (String(x).match(/\{\{\w+\}\}/g) ?? []).sort().join(" ");
      if (holes(key) !== holes(translated)) problems.push(`${name}: "${key}" must use the same {{values}} as the English text.`);
    }
  }
  const left = Object.keys(english).filter((k) => !(k in language)).length;
  console.log(
    `server messages (${name.replace(".json", "")}): ${left} of ${Object.keys(english).length} not translated yet; they are shown in English.`,
  );
}
console.log(`server messages: ${Object.keys(english).length} sentences; ${templated} written as a template (each needs a say key).`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
