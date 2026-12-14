// What the build scripts of the built-in food lists share. Each list has a folder here with its own `build.mjs`:
// see README.md. Nothing in the app imports this file.
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { portionWeights, usdaValues } from "../nutrition.ts";

/** Reads a CSV with quoted fields into rows of cells. */
export function csvRows(path) {
  const text = readFileSync(path, "utf8").replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** The same, as objects named by the first row. */
export function csv(path) {
  const rows = csvRows(path);
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

/**
 * A cell of a food table as a number, or null when the table does not know it. "traces", "Tr" and "< 0.5" count as 0, as the
 * tables themselves advise; "-", "N", "n.d." and an empty cell are "not known" and stay out. A comma may be the decimal sign.
 */
export function amount(v) {
  const s = String(v ?? "").trim();
  if (!s || s === "-" || /^(n|n\.d\.|nd|n\/a)$/i.test(s)) return null;
  if (/^(tr|traces?)$/i.test(s) || s.startsWith("<")) return 0;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const r2 = (n) => Math.round(n * 100) / 100;
/** The eight label values, leaving out what is not known. */
export function values(o) {
  return Object.fromEntries(
    Object.entries(o)
      .filter(([, v]) => v != null)
      .map(([k, v]) => [k, r2(v)]),
  );
}

export const tidy = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** Writes `foods.json.gz` next to the build script and puts the number of foods and the date into its `about.json`. */
export function writeList(folderUrl, foods, published) {
  foods.sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
  const ids = new Set(foods.map((f) => f.id));
  if (ids.size !== foods.length) throw new Error("Two foods share an id.");
  // A few rows of every table can't be right as they stand (more saturates than fat, more sugars than carbohydrate, or over
  // 100 g in 100 g: CoFID counts carbohydrate as single sugars, which passes 100 for pure sugar). The app refuses such numbers
  // when an ingredient is saved, so that part is left out and the rest of the food stays.
  for (const { nutrition: n } of foods) {
    for (const k of Object.keys(n)) if (k !== "energyKcal" && n[k] > 100) delete n[k];
    // USDA works carbohydrate out "by difference", which lands a hair under 0 for some meats: that is 0.
    for (const k of Object.keys(n)) if (n[k] < 0) n[k] = 0;
    if (n.saturates != null && n.fat != null && n.saturates > n.fat + 0.05) delete n.saturates;
    if (n.sugars != null && n.carbohydrate != null && n.sugars > n.carbohydrate + 0.05) delete n.sugars;
  }
  writeFileSync(new URL("./foods.json.gz", folderUrl), gzipSync(JSON.stringify(foods), { level: 9 }));
  const aboutUrl = new URL("./about.json", folderUrl);
  const about = JSON.parse(readFileSync(aboutUrl, "utf8"));
  about.foods = foods.length;
  if (published) about.published = published;
  writeFileSync(aboutUrl, JSON.stringify(about, null, 2) + "\n");
  process.stdout.write(`${foods.length} foods\n`);
}

/** A list from a USDA FoodData Central CSV download (Foundation Foods or SR Legacy have the same files). */
export function usdaList(dir, dataType, marker) {
  const at = (name) => `${dir}/${name}`;
  const wanted = new Set(csv(at(marker)).map((r) => r.fdc_id));
  const foods = csv(at("food.csv")).filter((r) => r.data_type === dataType && wanted.has(r.fdc_id));
  const nutrients = new Map(csv(at("nutrient.csv")).map((r) => [r.id, r.nutrient_nbr]));
  const units = new Map(csv(at("measure_unit.csv")).map((r) => [r.id, r.name]));
  const byFood = new Map();
  for (const r of csv(at("food_nutrient.csv"))) {
    if (!wanted.has(r.fdc_id)) continue;
    const list = byFood.get(r.fdc_id) ?? [];
    list.push({ nutrientNumber: nutrients.get(r.nutrient_id) ?? "", amount: r.amount });
    byFood.set(r.fdc_id, list);
  }
  const portions = new Map();
  for (const r of csv(at("food_portion.csv"))) {
    if (!wanted.has(r.fdc_id)) continue;
    const list = portions.get(r.fdc_id) ?? [];
    list.push({
      gramWeight: r.gram_weight,
      amount: r.amount,
      measureUnit: { name: units.get(r.measure_unit_id) ?? "" },
      modifier: r.modifier || r.portion_description,
    });
    portions.set(r.fdc_id, list);
  }
  const out = [];
  for (const f of foods) {
    const nutrition = usdaValues(byFood.get(f.fdc_id) ?? []);
    // Some entries list only a few measurements (butter in Foundation Foods has water only): without energy a food is no use here.
    if (nutrition.energyKcal == null) continue;
    const { gramsPerMl, gramsPerPiece } = portionWeights(portions.get(f.fdc_id) ?? []);
    out.push({ id: f.fdc_id, name: tidy(f.description), nutrition, gramsPerMl, gramsPerPiece });
  }
  return out;
}

export function folderArg() {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Give the folder with the downloaded files (see README.md in packages/importer/src/foods).");
    process.exit(1);
  }
  return dir.replace(/\/+$/, "");
}
