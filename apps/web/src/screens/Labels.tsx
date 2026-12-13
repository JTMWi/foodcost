import { ALLERGEN_NAMES, NUTRIENT_LABELS, NUTRIENTS, type Allergen, type Diet, type Nutrient } from "@foodcost/costing";
import { Actions, Line, Notice, textsOf } from "@foodcost/ui";
import { qty } from "../format.ts";
import en from "../locales/en/labels.json";
import { NutritionToggle, usePersonSettings } from "../personal.tsx";

const t = textsOf("web", en);

export interface LabelView {
  allergens: {
    contains: Allergen[];
    mayContain: Allergen[];
    notChecked: string[];
    diet: Record<Diet, boolean | null>;
    /** Present only while the business has the allergen display on (ADR 0028). */
    detail?: AllergenDetail;
  };
  incomplete: { id: string; name: string; recipe: boolean; allergens: boolean; nutrition: string | null }[];
  nutrition: {
    values: Partial<Record<Nutrient, number>>;
    partial: Nutrient[];
    grams: number;
  } | null;
}

export interface AllergenDetail {
  contains: { allergen: Allergen; from: string[] }[];
  mayContain: { allergen: Allergen; from: string[] }[];
  none: string[];
  notChecked: string[];
}

/** What the server says about one recipe line's allergens (only while the display is on). */
export interface LineAllergens {
  status: "contains" | "traces" | "none" | "unchecked";
  contains: Allergen[];
  mayContain: Allergen[];
}

/** A mark with words and a shape, never colour alone: the ingredient adds allergens, only traces, was checked and has none, or was not checked. */
export function LineMark({ a }: { a: LineAllergens }) {
  if (a.status === "contains")
    return <span className="fc-gap fc-gap--allergens">{`⚠ ${a.contains.map((k) => ALLERGEN_NAMES[k]).join(", ")}`}</span>;
  if (a.status === "traces")
    return (
      <span className="fc-gap fc-gap--traces">{`◇ ${t("labels.mayContainShort", { list: a.mayContain.map((k) => ALLERGEN_NAMES[k]).join(", ") })}`}</span>
    );
  if (a.status === "none") return <span className="fc-gap fc-gap--none">{`✓ ${t("labels.lineNone")}`}</span>;
  return <span className="fc-gap fc-gap--nutrition">{`? ${t("labels.lineNotChecked")}`}</span>;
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
  const { settings, choose } = usePersonSettings();
  const a = labels.allergens;
  const unsure = a.notChecked.length > 0;
  // A person who chose not to see nutrition gets none of it: not the numbers and not its gaps. Allergens are never hidden.
  const n = settings.effective ? labels.nutrition : null;
  const incomplete = settings.effective
    ? labels.incomplete
    : labels.incomplete.filter((m) => m.allergens).map((m) => ({ ...m, nutrition: null }));
  const d = a.detail;
  return (
    <>
      <h2 className="fc-h2">{t("labels.allergens")}</h2>
      {d ? (
        <>
          <details className="fc-details" open={unsure || undefined}>
            <summary>
              {a.contains.length
                ? t("labels.foldContains", { list: list(a.contains), count: a.contains.length })
                : unsure
                  ? t("labels.foldNotFullyChecked")
                  : t("labels.foldNone")}
            </summary>
            {d.contains.map((x) => (
              <Line key={x.allergen} label={ALLERGEN_NAMES[x.allergen]} value={x.from.join(", ")} />
            ))}
            {d.mayContain.length ? (
              <p className="fc-sub-h">
                <strong>{t("labels.mayContain")}</strong>
              </p>
            ) : null}
            {d.mayContain.map((x) => (
              <Line key={x.allergen} label={ALLERGEN_NAMES[x.allergen]} value={x.from.join(", ")} />
            ))}
            {d.notChecked.length ? (
              <p className="fc-sub-h">
                <strong>{t("labels.notChecked")}</strong>
              </p>
            ) : null}
            {d.notChecked.length ? <p>{d.notChecked.join(", ")}</p> : null}
            {d.none.length ? (
              <p className="fc-sub-h">
                <strong>{t("labels.checkedNone")}</strong>
              </p>
            ) : null}
            {d.none.length ? <p>{d.none.join(", ")}</p> : null}
          </details>
          <p className="fc-lead">{t("labels.basedOn")}</p>
        </>
      ) : null}
      {d ? null : unsure ? <Notice>{t("labels.untilAManagerChecksThemOn", { count: a.notChecked.length })}</Notice> : null}
      {d ? null : (
        <Line
          label={t("labels.contains")}
          value={a.contains.length ? list(a.contains) : unsure ? t("labels.notKnownYet") : t("labels.noneOfThe14")}
        />
      )}
      {!d && a.mayContain.length ? <Line label={t("labels.mayContain")} value={list(a.mayContain)} /> : null}
      <Line label={t("labels.vegetarian")} value={yesNo(a.diet.vegetarian)} />
      <Line label={t("labels.vegan")} value={yesNo(a.diet.vegan)} />
      {settings.canChoose ? (
        <Actions>
          <NutritionToggle settings={settings} choose={choose} />
        </Actions>
      ) : null}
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
      {incomplete.length ? (
        <>
          <h2 className="fc-h2">{t("labels.missingTitle")}</h2>
          <p className="fc-lead">{t("labels.missingLead")}</p>
          <ul className="fc-gaps">
            {incomplete.map((m) => {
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
