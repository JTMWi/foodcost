import { ALLERGEN_NAMES, NUTRIENT_LABELS, NUTRIENTS, type Allergen, type Diet, type Nutrient } from "@foodcost/costing";
import { Line, Notice, textsOf } from "@foodcost/ui";
import { qty } from "../format.ts";
import en from "../locales/en/labels.json";

const t = textsOf("web", en);

export interface LabelView {
  allergens: { contains: Allergen[]; mayContain: Allergen[]; notChecked: string[]; diet: Record<Diet, boolean | null> };
  incomplete: { id: string; name: string; recipe: boolean; allergens: boolean; nutrition: string | null }[];
  nutrition: {
    values: Partial<Record<Nutrient, number>>;
    partial: Nutrient[];
    grams: number;
  } | null;
}

const WHY = (): Record<string, string> => ({
  data: t("labels.noNutritionData"),
  unit: t("labels.unknownUnit"),
  density: t("labels.needsGramsPerMl"),
  piece: t("labels.needsGramsPerPiece"),
  recipe_missing: t("labels.recipeNotFound"),
});
const list = (keys: Allergen[]) => keys.map((k) => ALLERGEN_NAMES[k]).join(", ");
const yesNo = (v: boolean | null) => (v == null ? t("labels.canTTellYet") : v ? t("labels.yes") : t("labels.no"));

/** Allergens and nutrition for one serving or portion. Unknown is never shown as free of anything. */
export function Labels({ labels, per, go }: { labels: LabelView; per: "serving" | "portion"; go?: (path: string) => void }) {
  const a = labels.allergens;
  const unsure = a.notChecked.length > 0;
  const n = labels.nutrition;
  return (
    <>
      <h2 className="fc-h2">{t("labels.allergens")}</h2>
      {unsure ? <Notice>{t("labels.untilAManagerChecksThemOn", { count: a.notChecked.length })}</Notice> : null}
      <Line
        label={t("labels.contains")}
        value={a.contains.length ? list(a.contains) : unsure ? t("labels.notKnownYet") : t("labels.noneOfThe14")}
      />
      {a.mayContain.length ? <Line label={t("labels.mayContain")} value={list(a.mayContain)} /> : null}
      <Line label={t("labels.vegetarian")} value={yesNo(a.diet.vegetarian)} />
      <Line label={t("labels.vegan")} value={yesNo(a.diet.vegan)} />
      {n ? (
        <>
          <h2 className="fc-h2">
            {t("labels.nutritionPer", { per })}
            {n.grams ? ` (${qty(Math.round(n.grams))} g)` : ""}
          </h2>
          {NUTRIENTS.filter((k) => n.values[k] != null).map((k) => {
            const f = NUTRIENT_LABELS[k];
            const v = n.values[k]!;
            return (
              <Line
                key={k}
                label={f.label}
                value={`${n.partial.includes(k) ? t("labels.atLeast") : ""}${qty(Math.round(v * 10 ** f.decimals) / 10 ** f.decimals)} ${f.unit}`}
              />
            );
          })}
        </>
      ) : null}
      {labels.incomplete.length ? (
        <>
          <h2 className="fc-h2">{t("labels.missingTitle")}</h2>
          <p className="fc-lead">{t("labels.missingLead")}</p>
          <ul className="fc-gaps">
            {labels.incomplete.map((m) => {
              const path = `${m.recipe ? "recipes" : "prices"}/${m.id}`;
              return (
                <li key={m.id} className="fc-gaps__row">
                  {go ? (
                    <a
                      href={`#${path}`}
                      aria-label={t("labels.fixIngredient", { name: m.name })}
                      onClick={(e) => {
                        e.preventDefault();
                        go(path);
                      }}
                    >
                      {m.name}
                    </a>
                  ) : (
                    m.name
                  )}
                  {m.allergens ? <span className="fc-gap fc-gap--allergens">{`⚠ ${t("labels.tagAllergens")}`}</span> : null}
                  {m.nutrition ? (
                    <span className="fc-gap fc-gap--nutrition">{`▤ ${t("labels.tagNutrition", { why: WHY()[m.nutrition] ?? m.nutrition })}`}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </>
  );
}
