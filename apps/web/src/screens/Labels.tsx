import { ALLERGEN_NAMES, NUTRIENT_LABELS, NUTRIENTS, type Allergen, type Diet, type Nutrient } from "@foodcost/costing";
import { useEffect, useState, type ReactNode } from "react";
import { allergenName, Actions, Button, Line, Notice, textsOf } from "@foodcost/ui";
import { api, editsRecipes, errorText } from "../api.ts";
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
    return <span className="fc-gap fc-gap--allergens">{`⚠ ${a.contains.map((k) => allergenName(k, ALLERGEN_NAMES[k])).join(", ")}`}</span>;
  if (a.status === "traces")
    return (
      <span className="fc-gap fc-gap--traces">{`◇ ${t("labels.mayContainShort", { list: a.mayContain.map((k) => allergenName(k, ALLERGEN_NAMES[k])).join(", ") })}`}</span>
    );
  if (a.status === "none") return <span className="fc-gap fc-gap--none">{`✓ ${t("labels.lineNone")}`}</span>;
  return <span className="fc-gap fc-gap--nutrition">{`? ${t("labels.lineNotChecked")}`}</span>;
}

/** What a line of a recipe or a part of a dish lacks, as the server says it. */
export interface LineGaps {
  allergens: boolean;
  nutrition: boolean;
}

/** One icon per kind of missing information, each with its words for a screen reader and on hover. */
export function GapIcons({ gaps, nutrition = true }: { gaps?: LineGaps | undefined; nutrition?: boolean }) {
  if (!gaps || (!gaps.allergens && !(nutrition && gaps.nutrition))) return null;
  return (
    <span className="fc-gapicons">
      {gaps.allergens ? (
        <span
          className="fc-gapicon fc-gapicon--allergens"
          role="img"
          aria-label={t("labels.iconAllergens")}
          title={t("labels.iconAllergens")}
        >
          ⚠
        </span>
      ) : null}
      {nutrition && gaps.nutrition ? (
        <span
          className="fc-gapicon fc-gapicon--nutrition"
          role="img"
          aria-label={t("labels.iconNutrition")}
          title={t("labels.iconNutrition")}
        >
          ▤
        </span>
      ) : null}
    </span>
  );
}

/**
 * The ingredient list of a recipe or dish, folded until it is tapped. Folded, it is highlighted and says so when a line
 * lacks allergen or nutrition information; someone who chose not to see nutrition is not told about missing nutrition.
 */
export function IngredientFold({
  title,
  gaps,
  children,
}: {
  title: string;
  gaps: (LineGaps | undefined)[];
  /** The lines, given whether to mark missing nutrition. */
  children: (showNutrition: boolean) => ReactNode;
}) {
  const { settings } = usePersonSettings();
  const showNutrition = settings.effective;
  const allergens = gaps.some((g) => g?.allergens);
  const nutrition = showNutrition && gaps.some((g) => g?.nutrition);
  const missing = allergens || nutrition;
  return (
    <details className={missing ? "fc-details fc-fold fc-fold--gaps" : "fc-details fc-fold"}>
      <summary>
        {title}
        {missing ? (
          <span className="fc-fold__flag">
            {[allergens ? `⚠ ${t("labels.iconAllergens")}` : null, nutrition ? `▤ ${t("labels.iconNutrition")}` : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ) : null}
      </summary>
      {children(showNutrition)}
      {missing ? (
        <p className="fc-line__sub">
          {allergens ? <span className="fc-gapicon--allergens">{`⚠ ${t("labels.iconAllergens")}`}</span> : null}
          {allergens && nutrition ? " · " : null}
          {nutrition ? <span className="fc-gapicon--nutrition">{`▤ ${t("labels.iconNutrition")}`}</span> : null}
        </p>
      ) : null}
    </details>
  );
}

const WHY = (): Record<string, string> => ({
  data: t("labels.noNutritionData"),
  unit: t("labels.unknownUnit"),
  density: t("labels.needsGramsPerMl"),
  piece: t("labels.needsGramsPerPiece"),
  recipe_missing: t("labels.recipeNotFound"),
});
const list = (keys: Allergen[]) => keys.map((k) => allergenName(k, ALLERGEN_NAMES[k])).join(", ");
const yesNo = (v: boolean | null) => (v == null ? t("labels.canTTellYet") : v ? t("labels.yes") : t("labels.no"));

/** Allergens and nutrition for one serving or portion. Unknown is never shown as free of anything. */
export function Labels({
  labels,
  per,
  go,
  role,
  count,
}: {
  labels: LabelView;
  per: "serving" | "portion";
  /** How many different ingredients and recipes it is made of: when none of them is checked, one line says so instead of a list. */
  count?: number;
  go?: (path: string) => void;
  /** Given where a cook may say an unchecked ingredient contains none (only while the allergen display is on). */
  role?: string;
}) {
  const { settings, choose } = usePersonSettings();
  const [proposed, setProposed] = useState<Set<string> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [listed, setListed] = useState(false);
  const mayPropose = !!role && !!labels.allergens.detail && editsRecipes(role);
  const someUnchecked = labels.incomplete.some((m) => m.allergens && !m.recipe);
  useEffect(() => {
    if (!mayPropose || !someUnchecked) return;
    api<{ id: string; proposal?: unknown }[]>("/kitchen/ingredients").then(
      (list) => setProposed(new Set(list.filter((i) => i.proposal).map((i) => i.id))),
      () => {},
    );
  }, [mayPropose, someUnchecked]);
  async function propose(id: string) {
    setProblem(null);
    try {
      await api(`/kitchen/ingredients/${id}/allergen-proposal`, { method: "POST" });
      setProposed((s) => new Set([...(s ?? []), id]));
    } catch (err) {
      setProblem(errorText(err));
    }
  }
  const a = labels.allergens;
  const unsure = a.notChecked.length > 0;
  // A person who chose not to see nutrition gets none of it: not the numbers and not its gaps. Allergens are never hidden.
  const n = settings.effective ? labels.nutrition : null;
  const incomplete = settings.effective
    ? labels.incomplete
    : labels.incomplete.filter((m) => m.allergens).map((m) => ({ ...m, nutrition: null }));
  const d = a.detail;
  // Nothing is checked yet: the same warning on every ingredient says one thing, so it is said once, and the list is a tap away.
  const noneChecked = !!count && incomplete.length >= count && incomplete.every((m) => m.allergens);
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
              <Line key={x.allergen} label={allergenName(x.allergen, ALLERGEN_NAMES[x.allergen])} value={x.from.join(", ")} />
            ))}
            {d.mayContain.length ? (
              <p className="fc-sub-h">
                <strong>{t("labels.mayContain")}</strong>
              </p>
            ) : null}
            {d.mayContain.map((x) => (
              <Line key={x.allergen} label={allergenName(x.allergen, ALLERGEN_NAMES[x.allergen])} value={x.from.join(", ")} />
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
            const amount = `${qty(Math.round(v * 10 ** f.decimals) / 10 ** f.decimals)} ${f.unit}`;
            return <Line key={k} label={f.label} value={n.partial.includes(k) ? t("labels.atLeast", { amount }) : amount} />;
          })}
        </>
      ) : null}
      {noneChecked && !listed ? (
        <>
          <p className="fc-lead">{t("labels.noneChecked", { count })}</p>
          <Actions>
            <Button variant="secondary" onClick={() => setListed(true)}>
              {t("labels.checkNow")}
            </Button>
          </Actions>
        </>
      ) : incomplete.length ? (
        <details className="fc-details" open={noneChecked || undefined}>
          <summary>{t("labels.missingTitle")}</summary>
          <p className="fc-lead">{t("labels.missingLead")}</p>
          {problem ? (
            <Notice tone="error" toast>
              {problem}
            </Notice>
          ) : null}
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
                  {mayPropose && m.allergens && !m.recipe && proposed ? (
                    proposed.has(m.id) ? (
                      <span className="fc-gap">{t("labels.proposedWaiting")}</span>
                    ) : (
                      <Button variant="secondary" onClick={() => propose(m.id)}>
                        {t("labels.proposeNone", { name: m.name })}
                      </Button>
                    )
                  ) : null}
                  {m.nutrition ? (
                    <span className="fc-gap fc-gap--nutrition">{`▤ ${t("labels.tagNutrition", { why: WHY()[m.nutrition] ?? m.nutrition })}`}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </>
  );
}
