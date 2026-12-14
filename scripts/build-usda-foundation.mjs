// Builds packages/importer/src/data/usda-foundation.json from the USDA FoodData Central "Foundation Foods" CSV download.
// Usage: node scripts/build-usda-foundation.mjs <folder with the unzipped CSV files>
// The data is public domain (CC0); FoodData Central asks to be cited, and the app does (ADR 0028, phase 5).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { portionWeights, usdaValues } from "../packages/importer/src/nutrition.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("Give the folder with the unzipped Foundation Foods CSV files.");
  process.exit(1);
}

/** Reads a CSV with quoted fields into rows of objects. */
function csv(name) {
  const text = readFileSync(join(dir, name), "utf8").replace(/^﻿/, "");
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
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const foundation = new Set(csv("foundation_food.csv").map((r) => r.fdc_id));
const foods = csv("food.csv").filter((r) => r.data_type === "foundation_food" && foundation.has(r.fdc_id));
const nutrients = new Map(csv("nutrient.csv").map((r) => [r.id, r.nutrient_nbr]));
const units = new Map(csv("measure_unit.csv").map((r) => [r.id, r.name]));
const byFood = new Map();
for (const r of csv("food_nutrient.csv")) {
  if (!foundation.has(r.fdc_id)) continue;
  const list = byFood.get(r.fdc_id) ?? [];
  list.push({ nutrientNumber: nutrients.get(r.nutrient_id) ?? "", amount: r.amount });
  byFood.set(r.fdc_id, list);
}
const portions = new Map();
for (const r of csv("food_portion.csv")) {
  if (!foundation.has(r.fdc_id)) continue;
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
  // Some Foundation entries list only a few measurements (butter has water only): without energy a food is no use here.
  if (nutrition.energyKcal == null) continue;
  const { gramsPerMl, gramsPerPiece } = portionWeights(portions.get(f.fdc_id) ?? []);
  out.push({ id: f.fdc_id, name: f.description, nutrition, gramsPerMl, gramsPerPiece });
}
out.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(
  new URL("../packages/importer/src/data/usda-foundation.json", import.meta.url),
  JSON.stringify({ source: "USDA FoodData Central, Foundation Foods", published: process.argv[3] ?? "", foods: out }) + "\n",
);
console.log(`${out.length} foods`);
