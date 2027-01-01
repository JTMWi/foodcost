import { useEffect, useMemo, useState } from "react";
import { ALLERGEN_NAMES, ALLERGENS, NUTRIENT_LABELS, type Allergen } from "@foodcost/costing";
import {
  Actions,
  Arranged,
  ButtonLink,
  FilterChips,
  LinkLine,
  Line,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  dateLocale,
  allergenName,
  type PagePart,
} from "@foodcost/ui";
import { api, editsPrices, readsReports } from "../api.ts";
import { qty } from "../format.ts";
import { NutritionToggle, usePersonSettings } from "../personal.tsx";
import type { Ingredient } from "./Prices.tsx";
import en from "../locales/en/allergenList.json";

const t = textsOf("web", en);

type Row = Ingredient;
type Mode = "all" | "contains" | "without" | "unchecked" | "recheck" | "proposed";

/** What a row says about its allergens: not checked, contains some, or checked and contains none (only a person's saved list says so). */
const statusOf = (r: Row) => (!r.allergens ? "unchecked" : r.allergens.contains.length ? "contains" : "none");

export function matchesFilter(r: Row, mode: Mode, allergen: Allergen | ""): boolean {
  const status = statusOf(r);
  if (mode === "unchecked") return status === "unchecked";
  if (mode === "recheck") return !!r.allergenCheck?.recheckAt;
  if (mode === "proposed") return !!r.proposal;
  if (mode === "contains") return status === "contains" && (!allergen || r.allergens!.contains.includes(allergen));
  // "Without X" means checked and not containing it: an ingredient nobody checked is never "without".
  if (mode === "without") return status !== "unchecked" && (!allergen || !r.allergens!.contains.includes(allergen));
  return true;
}

/** Every ingredient with its allergen status, source and date, and by choice nutrition per 100 g. Cooks read it; managers can edit from it. */
export function AllergenList({ role, go }: { role: string; go: (path: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<Mode>("all");
  const [allergen, setAllergen] = useState<Allergen | "">("");
  const { settings, choose } = usePersonSettings();
  useEffect(() => {
    api<Row[]>("/kitchen/ingredients").then(
      (list) => setRows(list.filter((r) => r.kind !== "supply")),
      (e: Error) => setError(e.message),
    );
  }, []);
  const shown = useMemo(
    () => (rows ?? []).filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()) && matchesFilter(r, mode, allergen)),
    [rows, q, mode, allergen],
  );
  const unchecked = (rows ?? []).filter((r) => statusOf(r) === "unchecked").length;
  const names = (list: Allergen[]) => list.map((k) => allergenName(k, ALLERGEN_NAMES[k])).join(", ");
  const usesOff = (rows ?? []).some((r) => r.allergenCheck?.source?.startsWith("Open Food Facts"));
  const day = (at: number) => new Date(at).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });
  // The search box and the filter row go to the page part by name: the business's template says where they stand.
  const pieces: PagePart[] = [
    { block: "search", node: <TextField label={t("allergenList.findAnIngredient")} type="search" value={q} onChange={setQ} /> },
    {
      block: "filterRow",
      node: (
        <FilterChips
          label={t("allergenList.show")}
          value={mode}
          onChange={setMode}
          options={[
            { value: "all", label: t("allergenList.all") },
            { value: "contains", label: t("allergenList.contains") },
            { value: "without", label: t("allergenList.checkedWithout") },
            { value: "unchecked", label: t("allergenList.notChecked") },
            { value: "recheck", label: t("allergenList.toRecheck") },
            ...(rows?.some((r) => r.proposal) ? [{ value: "proposed" as const, label: t("allergenList.toConfirm") }] : []),
          ]}
        />
      ),
    },
  ];
  return (
    <>
      <ScreenHeader kicker={t("allergenList.recipes")} title={t("allergenList.allergensOfIngredients")} />
      <Arranged kind="staff" page="list" parts={pieces}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <p className="fc-lead">{t("allergenList.basedOn")}</p>
        {rows && unchecked ? <Notice>{t("allergenList.notCheckedCount", { count: unchecked })}</Notice> : null}
        {mode === "contains" || mode === "without" ? (
          <SelectField
            label={t("allergenList.allergen")}
            value={allergen}
            onChange={setAllergen}
            options={[
              { value: "", label: mode === "contains" ? t("allergenList.anyAllergen") : t("allergenList.anyAllergenNone") },
              ...ALLERGENS.map((k) => ({ value: k, label: allergenName(k, ALLERGEN_NAMES[k]) })),
            ]}
          />
        ) : null}
        <Actions>
          <NutritionToggle settings={settings} choose={choose} />
        </Actions>
        {shown.map((r) => {
          const status = statusOf(r);
          const a = r.allergens;
          const c = r.allergenCheck;
          const kcal =
            settings.effective && r.nutrition?.energyKcal != null
              ? `${qty(r.nutrition.energyKcal)} ${NUTRIENT_LABELS.energyKcal.unit}`
              : null;
          const sub = [
            c?.at != null
              ? c.by
                ? t("allergenList.checkedBy", { day: day(c.at), by: c.by })
                : t("allergenList.checkedOn", { day: day(c.at) })
              : null,
            c?.source ?? null,
            c?.recheckAt ? t("allergenList.recheckTag") : null,
            r.proposal ? (r.proposal.by ? t("allergenList.proposedBy", { by: r.proposal.by }) : t("allergenList.proposed")) : null,
            kcal ? t("allergenList.per100g", { kcal }) : null,
          ]
            .filter(Boolean)
            .join(" · ");
          const value =
            status === "unchecked"
              ? `? ${t("allergenList.notChecked")}`
              : status === "none"
                ? `✓ ${t("allergenList.noAllergens")}`
                : `⚠ ${names(a!.contains)}${a!.mayContain.length ? `. ${t("allergenList.mayContain", { list: names(a!.mayContain) })}` : ""}`;
          return editsPrices(role) ? (
            <LinkLine
              key={r.id}
              href={`#prices/${r.id}`}
              onOpen={() => go(`prices/${r.id}`)}
              label={<strong>{r.name}</strong>}
              {...(sub ? { sub } : {})}
              value={value}
            />
          ) : (
            <Line key={r.id} label={<strong>{r.name}</strong>} {...(sub ? { sub } : {})} value={value} />
          );
        })}
        {rows && shown.length === 0 ? <p>{t("allergenList.nothingMatches")}</p> : null}
        {usesOff ? <p className="fc-line__sub">{t("allergenList.fromOpenFoodFacts")}</p> : null}
        {readsReports(role) && rows?.length ? (
          <Actions>
            <ButtonLink
              href={`/api/kitchen/reports/allergens?format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`}
              download
            >
              {t("allergenList.downloadForTheAllergenFile")}
            </ButtonLink>
          </Actions>
        ) : null}
      </Arranged>
    </>
  );
}
