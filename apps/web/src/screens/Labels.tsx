import { ALLERGEN_NAMES, NUTRIENT_LABELS, NUTRIENTS, type Allergen, type Diet, type Nutrient } from "@foodcost/costing";
import { Line, Notice } from "@foodcost/ui";
import { qty } from "../format.ts";

export interface LabelView {
  allergens: { contains: Allergen[]; mayContain: Allergen[]; notChecked: string[]; diet: Record<Diet, boolean | null> };
  nutrition: {
    values: Partial<Record<Nutrient, number>>;
    partial: Nutrient[];
    missing: { name: string; why: string }[];
    grams: number;
  } | null;
}

const WHY: Record<string, string> = {
  data: "no nutrition data",
  unit: "unknown unit",
  density: "needs grams per ml",
  piece: "needs grams per piece",
  recipe_missing: "recipe not found",
};
const list = (keys: Allergen[]) => keys.map((k) => ALLERGEN_NAMES[k]).join(", ");
const yesNo = (v: boolean | null) => (v == null ? "Can't tell yet" : v ? "Yes" : "No");

/** Allergens and nutrition for one serving or portion. Unknown is never shown as free of anything. */
export function Labels({ labels, per }: { labels: LabelView; per: "serving" | "portion" }) {
  const a = labels.allergens;
  const unsure = a.notChecked.length > 0;
  const n = labels.nutrition;
  return (
    <>
      <h2 className="fc-h2">Allergens</h2>
      {unsure ? (
        <Notice>
          Not checked yet: {a.notChecked.join(", ")}. Until a manager checks {a.notChecked.length === 1 ? "it" : "them"} on the price list,
          don't tell guests this is free of any allergen.
        </Notice>
      ) : null}
      <Line label="Contains" value={a.contains.length ? list(a.contains) : unsure ? "None found so far" : "None of the 14"} />
      {a.mayContain.length ? <Line label="May contain" value={list(a.mayContain)} /> : null}
      <Line label="Vegetarian" value={yesNo(a.diet.vegetarian)} />
      <Line label="Vegan" value={yesNo(a.diet.vegan)} />
      {n ? (
        <>
          <h2 className="fc-h2">
            Nutrition per {per}
            {n.grams ? ` (${qty(Math.round(n.grams))} g)` : ""}
          </h2>
          {NUTRIENTS.filter((k) => n.values[k] != null).map((k) => {
            const f = NUTRIENT_LABELS[k];
            const v = n.values[k]!;
            return (
              <Line
                key={k}
                label={f.label}
                value={`${n.partial.includes(k) ? "at least " : ""}${qty(Math.round(v * 10 ** f.decimals) / 10 ** f.decimals)} ${f.unit}`}
              />
            );
          })}
          {n.missing.length ? (
            <p className="fc-lead">Left out: {n.missing.map((m) => `${m.name} (${WHY[m.why] ?? m.why})`).join(", ")}.</p>
          ) : null}
        </>
      ) : null}
    </>
  );
}
