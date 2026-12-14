// Builds this folder's foods.json.gz from the Ciqual 2020 table (ANSES), English and French files saved as CSV.
// Usage: node packages/importer/src/foods/ciqual/build.mjs <folder with CIQUAL_2020_ENG-compo.csv and CIQUAL_2020_FR-compo.csv>
import { amount, csv, folderArg, tidy, values, writeList } from "../build-kit.mjs";

const dir = folderArg();
const french = new Map(csv(`${dir}/CIQUAL_2020_FR-compo.csv`).map((r) => [r.alim_code, tidy(r.alim_nom_fr)]));
const out = [];
for (const r of csv(`${dir}/CIQUAL_2020_ENG-compo.csv`)) {
  // Energy by the EU labelling rule (1169/2011), which is what a label shows; where Ciqual could not work it out the food is left out.
  const energyKcal = amount(r["Energy, Regulation EU No 1169/2011 (kcal/100g)"]);
  const name = tidy(r.alim_nom_eng);
  if (energyKcal == null || !name || !r.alim_code) continue;
  const fr = french.get(r.alim_code);
  out.push({
    id: r.alim_code,
    name,
    ...(fr && fr.toLowerCase() !== name.toLowerCase() ? { alt: [fr] } : {}),
    nutrition: values({
      energyKcal,
      fat: amount(r["Fat (g/100g)"]),
      saturates: amount(r["FA saturated (g/100g)"]),
      carbohydrate: amount(r["Carbohydrate (g/100g)"]),
      sugars: amount(r["Sugars (g/100g)"]),
      fibre: amount(r["Fibres (g/100g)"]),
      protein: amount(r["Protein (g/100g)"]),
      salt: amount(r["Salt (g/100g)"]),
    }),
    gramsPerMl: null,
    gramsPerPiece: null,
  });
}
writeList(import.meta.url, out);
