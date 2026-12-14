// Builds this folder's foods.json.gz from the UK's Composition of Foods Integrated Dataset (CoFID) 2021, sheets saved as CSV.
// Usage: node packages/importer/src/foods/cofid/build.mjs <folder with "UK_CoFID_2021-1.3 Proximates.csv", "-1.4 Inorganics.csv" and "-1.2 Factors.csv">
import { amount, csvRows, folderArg, tidy, values, writeList } from "../build-kit.mjs";

const dir = folderArg();
/** A sheet as rows keyed by its short column codes (second row), with the food code and name from the first two columns. */
function sheet(name, codeRow = 1) {
  const rows = csvRows(`${dir}/UK_CoFID_2021-${name}.csv`);
  const codes = rows[codeRow];
  return rows
    .slice(3)
    .filter((r) => /^\d\d-\d+$/.test(tidy(r[0])))
    .map((r) => ({ code: tidy(r[0]), name: tidy(r[1]), key: `${tidy(r[0])}|${tidy(r[1])}`, cell: (c) => r[codes.indexOf(c)] }));
}
const sodium = new Map(sheet("1.4 Inorganics").map((r) => [r.key, amount(r.cell("NA"))]));
// "Specific gravity" has no short code: it is found by its title in the first row.
const factors = csvRows(`${dir}/UK_CoFID_2021-1.2 Factors.csv`);
const gravityAt = factors[0].indexOf("Specific gravity");
const gravity = new Map(factors.slice(1).map((r) => [`${tidy(r[0])}|${tidy(r[1])}`, amount(r[gravityAt])]));

// The 2021 file gives one code to two foods (13-669): the second gets "-2", so every food here has an id of its own.
const seen = new Map();
const out = [];
for (const r of sheet("1.3 Proximates")) {
  const energyKcal = amount(r.cell("KCALS"));
  if (energyKcal == null || !r.name) continue;
  const na = sodium.get(r.key);
  const g = gravity.get(r.key);
  const nth = (seen.get(r.code) ?? 0) + 1;
  seen.set(r.code, nth);
  out.push({
    id: nth > 1 ? `${r.code}-${nth}` : r.code,
    name: r.name,
    nutrition: values({
      energyKcal,
      fat: amount(r.cell("FAT")),
      saturates: amount(r.cell("SATFOD")),
      carbohydrate: amount(r.cell("CHO")),
      sugars: amount(r.cell("TOTSUG")),
      // Fibre by the AOAC method only (what a label shows); the older "non-starch polysaccharide" figure is lower and is not used.
      fibre: amount(r.cell("AOACFIB")),
      protein: amount(r.cell("PROT")),
      salt: na == null ? null : (na * 2.5) / 1000,
    }),
    gramsPerMl: g && g > 0.2 && g < 2 ? g : null,
    gramsPerPiece: null,
  });
}
writeList(import.meta.url, out);
