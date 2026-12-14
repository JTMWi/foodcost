// Builds this folder's foods.json.gz from the Swiss Food Composition Database (FSVO), sheet "Generic Foods" saved as CSV.
// Usage: node packages/importer/src/foods/swiss/build.mjs <folder with "Swiss_FCDB_2026-07-Generic Foods.csv">
// The sheet "Branded foods" is left out: those are products, and products come from Open Food Facts.
import { amount, csvRows, folderArg, tidy, values, writeList } from "../build-kit.mjs";

const rows = csvRows(`${folderArg()}/Swiss_FCDB_2026-07-Generic Foods.csv`);
const headAt = rows.findIndex((r) => r[0] === "ID" && r.includes("Name"));
const head = rows[headAt];
const col = (title) => {
  const i = head.indexOf(title);
  if (i < 0) throw new Error(`The sheet has no column "${title}".`);
  return i;
};
const at = {
  id: col("ID"),
  name: col("Name"),
  synonyms: col("Synonyms"),
  density: col("Density"),
  per: col("Matrix unit"),
  energyKcal: col("Energy, kilocalories (kcal)"),
  fat: col("Fat, total (g)"),
  saturates: col("Fatty acids, saturated (g)"),
  carbohydrate: col("Carbohydrates, available (g)"),
  sugars: col("Sugars (g)"),
  fibre: col("Dietary fibres (g)"),
  protein: col("Protein (g)"),
  salt: col("Salt (NaCl) (g)"),
};
const out = [];
for (const r of rows.slice(headAt + 1)) {
  const name = tidy(r[at.name]);
  const energyKcal = amount(r[at.energyKcal]);
  if (!name || !r[at.id] || energyKcal == null) continue;
  const density = amount(r[at.density]);
  const perMl = /100\s*ml/i.test(r[at.per] ?? "");
  // A food given per 100 ml is turned into per 100 g with its density; without one it is left out.
  if (perMl && !density) continue;
  const g = (v) => (v == null ? null : perMl ? v / density : v);
  const alt = tidy(r[at.synonyms]).split(/[;,]/).map(tidy).filter(Boolean);
  out.push({
    id: tidy(r[at.id]),
    name,
    ...(alt.length ? { alt } : {}),
    nutrition: values({
      energyKcal: g(energyKcal),
      fat: g(amount(r[at.fat])),
      saturates: g(amount(r[at.saturates])),
      carbohydrate: g(amount(r[at.carbohydrate])),
      sugars: g(amount(r[at.sugars])),
      fibre: g(amount(r[at.fibre])),
      protein: g(amount(r[at.protein])),
      salt: g(amount(r[at.salt])),
    }),
    gramsPerMl: density && density > 0.2 && density < 2 ? density : null,
    gramsPerPiece: null,
  });
}
writeList(import.meta.url, out);
