import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  FilterChips,
  LinkLine,
  Missing,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  ToggleChips,
  textsOf,
} from "@foodcost/ui";
import { api, ApiError, editsPrices, seesCosts } from "../api.ts";
import { NutritionLookup } from "./Nutrition.tsx";
import { IngredientBarcodes } from "./Barcodes.tsx";
import { PriceAlertNotice, PriceHistoryBlock } from "./PriceHistory.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import {
  ALLERGEN_NAMES,
  ALLERGENS,
  NUTRIENT_LABELS,
  NUTRIENTS,
  type Allergen,
  type AllergenInfo,
  type Diet,
  type Nutrition,
} from "@foodcost/costing";
import { money, parseNumber, qty, UNITS } from "../format.ts";
import en from "../locales/en/prices.json";

const t = textsOf("web", en);

export interface Ingredient {
  id: string;
  name: string;
  category: string | null;
  groupId: string | null;
  /** "supply": counted in stock, never in recipes (cleaning products, packaging). */
  kind: "food" | "supply";
  vendorId?: string | null;
  vendorName?: string | null;
  sku?: string | null;
  pack?: { priceCents: number | null; qty: number | null; unit: string | null };
  unitPrice?: { cents: number; per: string } | null;
  allergens: AllergenInfo | null;
  nutrition: Nutrition | null;
}

const NUTRITION_FIELDS = (): { key: keyof Nutrition & string; label: string; hint?: string }[] => [
  ...NUTRIENTS.map((k) => ({
    key: k,
    label: `${NUTRIENT_LABELS[k].label[0]!.toUpperCase()}${NUTRIENT_LABELS[k].label.slice(1)} (${NUTRIENT_LABELS[k].unit})`,
  })),
  {
    key: "gramsPerMl",
    label: t("prices.gramsPerMl"),
    hint: t("prices.forLiquidsAndThingsMeasuredIn"),
  },
  {
    key: "gramsPerPiece",
    label: t("prices.gramsPerPiece"),
    hint: t("prices.forThingsCountedLikeEggsRecipes"),
  },
];

export function PriceList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<Ingredient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "missing">("all");
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setItems, (e: Error) => setError(e.message));
  }, []);
  const missing = items?.filter((i) => i.pack?.priceCents == null).length ?? 0;
  const shown = useMemo(
    () =>
      (items ?? [])
        .filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()))
        .filter((i) => filter === "all" || i.pack?.priceCents == null),
    [items, q, filter],
  );
  return (
    <>
      <ScreenHeader
        kicker={
          items
            ? `${items.length} ${t("prices.ingredients", { count: items.length })}${missing ? t("prices.withoutAPrice", { missing }) : ""}`
            : t("prices.loading")
        }
        title={t("prices.prices")}
      />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {seesCosts(role) ? <PriceAlertNotice go={go} /> : null}
        <TextField label={t("prices.findAnIngredient")} type="search" value={q} onChange={setQ} />
        <FilterChips
          label={t("prices.show")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("prices.all") },
            { value: "missing", label: t("prices.noPrice", { missing }) },
          ]}
        />
        {shown.map((i) => (
          <LinkLine
            key={i.id}
            href={`#prices/${i.id}`}
            onOpen={() => go(`prices/${i.id}`)}
            status={i.pack?.priceCents == null ? "attention" : "good"}
            label={<strong>{i.name}</strong>}
            sub={
              [
                i.kind === "supply" ? "supply" : null,
                i.pack?.qty && i.pack.unit ? `${qty(i.pack.qty)} ${i.pack.unit}` : null,
                i.vendorName,
                i.category,
              ]
                .filter(Boolean)
                .join(", ") || undefined
            }
            value={
              i.pack?.priceCents == null ? (
                <Missing>{t("prices.noPriceYet")}</Missing>
              ) : (
                <>
                  {money(i.pack.priceCents, currency)}
                  {i.unitPrice ? (
                    <span className="fc-line__sub">
                      {money(i.unitPrice.cents, currency)} / {i.unitPrice.per}
                    </span>
                  ) : null}
                </>
              )
            }
          />
        ))}
        {items && shown.length === 0 ? (
          <p>{items.length === 0 ? t("prices.noIngredientsYetAddTheFirst") : t("prices.nothingMatchesTryFewerLetters", { q })}</p>
        ) : null}
        <Actions>
          {editsPrices(role) ? <Button onClick={() => go("prices/new")}>{t("prices.addAnIngredient")}</Button> : null}
          {editsPrices(role) ? (
            <Button variant="secondary" onClick={() => go("prices/invoices")}>
              {t("prices.importAnInvoice")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("prices/vendors")}>
            {t("prices.vendors")}
          </Button>
          {seesCosts(role) ? (
            <Button variant="secondary" onClick={() => go("prices/changes")}>
              {t("prices.priceChanges")}
            </Button>
          ) : null}
        </Actions>
      </Body>
    </>
  );
}

export function IngredientForm({
  id,
  currency,
  role,
  go,
}: {
  id: string | null;
  currency: string;
  role: string;
  go: (path: string) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [packQty, setPackQty] = useState("");
  const [unit, setUnit] = useState<string>("kg");
  const [category, setCategory] = useState("");
  const [kind, setKind] = useState<"food" | "supply">("food");
  const [vendorId, setVendorId] = useState("");
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [checked, setChecked] = useState<"no" | "yes">("no");
  const [contains, setContains] = useState<Allergen[]>([]);
  const [mayContain, setMayContain] = useState<Allergen[]>([]);
  const [diet, setDiet] = useState<Diet[]>([]);
  const [nutri, setNutri] = useState<Record<string, string>>({});
  const [source, setSource] = useState<Nutrition["source"]>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ id: string; name: string }[]>("/kitchen/vendors").then(setVendors, () => {});
  }, []);
  useEffect(() => {
    if (!id) return;
    api<Ingredient[]>("/kitchen/ingredients").then((all) => {
      const i = all.find((x) => x.id === id);
      if (!i) return setErrors({ form: t("prices.thatIngredientDoesnTExistAny") });
      setName(i.name);
      setCategory(i.category ?? "");
      setKind(i.kind ?? "food");
      setVendorId(i.vendorId ?? "");
      setPrice(i.pack?.priceCents != null ? (i.pack.priceCents / 100).toFixed(2) : "");
      setPackQty(i.pack?.qty != null ? String(i.pack.qty) : "");
      setUnit(i.pack?.unit ?? "kg");
      setChecked(i.allergens ? "yes" : "no");
      setContains(i.allergens?.contains ?? []);
      setMayContain(i.allergens?.mayContain ?? []);
      setDiet(i.allergens?.diet ?? []);
      setNutri(
        Object.fromEntries(
          NUTRITION_FIELDS()
            .filter((f) => i.nutrition?.[f.key] != null)
            .map((f) => [f.key, String(i.nutrition![f.key])]),
        ),
      );
      setSource(i.nutrition?.source ?? null);
    });
  }, [id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const p = parseNumber(price);
    const q = parseNumber(packQty);
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = t("prices.giveItAName");
    if (price.trim() && (p == null || p < 0)) errs.price = t("prices.enterAPriceLike1250");
    if (packQty.trim() && (q == null || q <= 0)) errs.qty = t("prices.enterHowMuchIsInThe");
    const nutrition: Record<string, unknown> = {};
    for (const f of NUTRITION_FIELDS()) {
      const text = nutri[f.key]?.trim();
      if (!text) continue;
      const v = parseNumber(text);
      if (v == null || v < 0) errs[`nutrition.${f.key}`] = t("prices.enterANumberOf0Or");
      else nutrition[f.key] = v;
    }
    if (source && Object.keys(nutrition).length) nutrition.source = source;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = {
      name,
      category: category || null,
      vendorId: vendorId || null,
      kind,
      pack: { priceCents: p == null ? null : Math.round(p * 100), qty: q, unit: price.trim() || packQty.trim() ? unit : null },
      allergens: checked === "yes" ? { contains, mayContain: mayContain.filter((k) => !contains.includes(k)), diet } : null,
      nutrition: Object.keys(nutrition).length ? nutrition : null,
    };
    try {
      if (id) await api(`/kitchen/ingredients/${id}`, { method: "PATCH", body });
      else await api("/kitchen/ingredients", { method: "POST", body });
      go("prices");
    } catch (err) {
      const field = err instanceof ApiError ? err.field : null;
      const key =
        field === "pack.priceCents"
          ? "price"
          : field === "pack.qty"
            ? "qty"
            : field === "name" || field === "kind" || field?.startsWith("nutrition.") || field?.startsWith("allergens")
              ? field
              : "form";
      setErrors({ [key]: err instanceof Error ? err.message : t("prices.somethingWentWrong") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("prices.prices")} title={id ? name || t("prices.ingredient") : t("prices.newIngredient")} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField label={t("prices.name")} value={name} onChange={setName} error={errors.name} required />
          <TextField
            label={t("prices.priceOfOnePack")}
            value={price}
            onChange={setPrice}
            inputMode="decimal"
            error={errors.price}
            hint={t("prices.whatYouPayTheSupplierFor")}
          />
          <TextField label={t("prices.howMuchIsInThePack")} value={packQty} onChange={setPackQty} inputMode="decimal" error={errors.qty} />
          <SelectField label={t("prices.unit")} value={unit} onChange={setUnit} options={UNITS.map((u) => ({ value: u, label: u }))} />
          <SelectField
            label={t("prices.vendorOptional")}
            value={vendorId}
            onChange={setVendorId}
            options={[{ value: "", label: t("prices.noVendor") }, ...vendors.map((v) => ({ value: v.id, label: v.name }))]}
          />
          <TextField
            label={t("prices.categoryOptional")}
            value={category}
            onChange={setCategory}
            hint={t("prices.forExampleDairyOrVegetables")}
          />
          <SelectField
            label={t("prices.whatIsIt")}
            value={kind}
            onChange={setKind}
            error={errors.kind}
            options={[
              { value: "food", label: t("prices.foodOrDrinkUsedInRecipes") },
              { value: "supply", label: t("prices.supplyCountedInStockNotIn") },
            ]}
          />

          <h2 className="fc-h2">{t("prices.allergens")}</h2>
          <SelectField
            label={t("prices.haveYouCheckedTheLabelOr")}
            value={checked}
            onChange={setChecked}
            error={errors.allergens}
            options={[
              { value: "no", label: t("prices.notCheckedYet") },
              { value: "yes", label: t("prices.yesChecked") },
            ]}
          />
          {checked === "yes" ? (
            <>
              <ToggleChips
                label={t("prices.contains")}
                value={contains}
                onChange={setContains}
                options={ALLERGENS.map((k) => ({ value: k, label: ALLERGEN_NAMES[k] }))}
              />
              <ToggleChips
                label={t("prices.mayContainTraces")}
                value={mayContain.filter((k) => !contains.includes(k))}
                onChange={setMayContain}
                options={ALLERGENS.filter((k) => !contains.includes(k)).map((k) => ({ value: k, label: ALLERGEN_NAMES[k] }))}
              />
              <ToggleChips
                label={t("prices.suitableFor")}
                value={diet}
                onChange={(d) => setDiet(d.includes("vegan") && !diet.includes("vegan") ? ["vegetarian", "vegan"] : d)}
                options={[
                  { value: "vegetarian", label: t("prices.vegetarian") },
                  { value: "vegan", label: t("prices.vegan") },
                ]}
              />
              {contains.length === 0 ? <p className="fc-lead">{t("prices.nothingPickedUnderContainsMeansYou")}</p> : null}
            </>
          ) : (
            <p className="fc-lead">{t("prices.recipesAndDishesWithThisIngredient")}</p>
          )}

          <details className="fc-details">
            <summary>{t("prices.nutritionPer100GOptional")}</summary>
            <NutritionLookup
              initial={name}
              go={go}
              onPick={(n, from) => {
                setNutri(
                  Object.fromEntries(
                    NUTRITION_FIELDS()
                      .filter((f) => n[f.key] != null)
                      .map((f) => [f.key, String(n[f.key])]),
                  ),
                );
                setSource(n.source ?? null);
                setFilled(from);
              }}
            />
            {filled ? (
              <Notice>{t("prices.filledInFromCheckTheNumbers", { filled })}</Notice>
            ) : source ? (
              <p className="fc-muted">
                {t("prices.from", { name: source.name })}
                {source.database === "usda" ? t("prices.usda") : source.database === "off" ? t("prices.openFoodFacts") : source.database}
                ).
              </p>
            ) : null}
            {NUTRITION_FIELDS().map((f) => (
              <TextField
                key={f.key}
                label={f.label}
                value={nutri[f.key] ?? ""}
                inputMode="decimal"
                error={errors[`nutrition.${f.key}`]}
                {...(f.hint ? { hint: f.hint } : {})}
                onChange={(v) => setNutri((x) => ({ ...x, [f.key]: v }))}
              />
            ))}
          </details>
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("prices.saving") : t("prices.save")}
            </Button>
            <Button variant="secondary" onClick={() => go("prices")}>
              {t("prices.cancel")}
            </Button>
          </Actions>
        </form>
        {id ? <IngredientBarcodes ingredientId={id} /> : null}
        {id ? <PriceHistoryBlock id={id} currency={currency} /> : null}
        {id && name && editsPrices(role) ? (
          <DeleteButton
            label={t("prices.deleteThisIngredient")}
            confirm={t("prices.yesDelete", { name })}
            onDelete={async () => {
              const out = await api<{ batchId: string; archived: boolean }>(`/kitchen/ingredients/${id}`, { method: "DELETE" });
              offerUndo(
                out.archived ? t("prices.tookOffThePriceListIts", { name }) : t("prices.deleted", { name }),
                out.batchId,
                `prices/${id}`,
              );
              go("prices");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}
