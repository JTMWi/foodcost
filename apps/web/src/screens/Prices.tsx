import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  useLeaveWarning,
  Actions,
  Arranged,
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
  RecordGate,
  textsOf,
  useRecord,
  unitShort,
  dateLocale,
  allergenName,
  type PagePart,
} from "@foodcost/ui";
import { api, ApiError, confirmsAllergens, editsPrices, errorText, readsReports, seesCosts, seesPrices } from "../api.ts";
import { NutritionLookup } from "./Nutrition.tsx";
import { GapIcons } from "./Labels.tsx";
import { BarcodeInput } from "./Scanner.tsx";
import type { Suggestion } from "./AllergenSuggestions.tsx";
import { IngredientBarcodes } from "./Barcodes.tsx";
import { OtherPacks } from "./OtherPacks.tsx";
import { UsedInBlock } from "./UsedIn.tsx";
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
import { money, parseNumber, qty, unitOptions } from "../format.ts";
import en from "../locales/en/prices.json";

// Rarely used, so fetched on first use (the first script has a size budget).
const Suggestions = lazy(() => import("./AllergenSuggestions.tsx").then((m) => ({ default: m.Suggestions })));

const t = textsOf("web", en);

export interface Ingredient {
  id: string;
  name: string;
  category: string | null;
  groupId: string | null;
  shelfLifeDays?: number | null;
  yieldPercent?: number | null;
  /** "supply": counted in stock, never in recipes (cleaning products, packaging). */
  kind: "food" | "supply";
  vendorId?: string | null;
  vendorName?: string | null;
  sku?: string | null;
  pack?: { priceCents: number | null; qty: number | null; unit: string | null };
  unitPrice?: { cents: number; per: string } | null;
  allergens: AllergenInfo | null;
  /** Only while the business has the allergen display on (ADR 0028). */
  allergenCheck?: { by: string | null; at: number | null; source: string | null; recheckAt: number | null } | null;
  /** Someone said "contains none" for an ingredient nobody checked (ADR 0028). */
  proposal?: { by: string | null; at: number } | null;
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

/** The views of the ingredient list, as a row of tabs right under the ribbon. It stays on all the ingredient screens; the open one is a filled pill.
 * Adding and importing are the action menu under it, kept on every view of the list (John, 29 Dec). */
export function IngredientViews({ role, id, go }: { role: string; id: string | undefined; go: (path: string) => void }) {
  const tabs = [
    { key: "", label: t("prices.allIngredients"), ok: true },
    { key: "similar", label: t("prices.lookAlikes"), ok: editsPrices(role) },
    { key: "changes", label: t("prices.viewPriceChanges"), ok: seesCosts(role) },
    { key: "supplier-prices", label: t("prices.supplierPriceChanges"), ok: seesCosts(role) && seesPrices(role) && readsReports(role) },
  ].filter((x) => x.ok);
  if (tabs.length < 2) return null;
  // An ingredient's own page is part of the list.
  const open = tabs.some((x) => x.key === (id ?? "")) ? (id ?? "") : "";
  // The buttons belong to the four views, not to an ingredient's own page or the forms for adding.
  const showActions = editsPrices(role) && tabs.some((x) => x.key === (id ?? ""));
  return (
    <>
      <nav className="fc-view-menu" aria-label={t("prices.tabsLabel")}>
        {tabs.map((x) => (
          <a key={x.key} href={x.key ? `#prices/${x.key}` : "#prices"} aria-current={x.key === open ? "page" : undefined}>
            {x.label}
          </a>
        ))}
      </nav>
      {showActions ? (
        <div className="fc-header__action-menu">
          <Button onClick={() => go("prices/new")}>{t("prices.addAnIngredient")}</Button>
          <Button variant="secondary" onClick={() => go("prices/several")}>
            {t("prices.addSeveral")}
          </Button>
          <Button variant="secondary" onClick={() => go("prices/invoices")}>
            {t("prices.importAnInvoice")}
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function PriceList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<Ingredient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "missing" | "nutrition" | "allergens">("all");
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setItems, (e: Error) => setError(e.message));
  }, []);
  // Someone who gets no prices sees the names only: nothing is "missing" for them, and nothing is marked.
  const prices = seesPrices(role);
  const missing = prices ? (items?.filter((i) => i.pack?.priceCents == null).length ?? 0) : 0;
  // What is still missing about an ingredient: food only (supplies go in no recipe), allergens only while the business has the display on.
  const gapsOf = (i: Ingredient) => ({
    nutrition: i.kind === "food" && !NUTRIENTS.some((k) => typeof i.nutrition?.[k] === "number"),
    allergens: i.kind === "food" && i.allergenCheck !== undefined && i.allergens == null,
  });
  const noNutrition = items?.filter((i) => gapsOf(i).nutrition).length ?? 0;
  const noAllergens = items?.filter((i) => gapsOf(i).allergens).length ?? 0;
  const allergenDisplay = !!items?.some((i) => i.allergenCheck !== undefined);
  const shown = useMemo(
    () =>
      (items ?? [])
        .filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()))
        .filter((i) => {
          if (filter === "all") return true;
          if (filter === "missing") return i.pack?.priceCents == null;
          return gapsOf(i)[filter];
        }),
    [items, q, filter],
  );
  // The search box and the filter row go to the page part by name: the business's template says where they stand.
  const pieces: PagePart[] = [
    { block: "search", node: <TextField label={t("prices.findAnIngredient")} type="search" value={q} onChange={setQ} /> },
    {
      block: "filterRow",
      node: (
        <FilterChips
          label={t("prices.show")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("prices.all") },
            ...(prices ? [{ value: "missing" as const, label: t("prices.noPrice", { missing }) }] : []),
            { value: "nutrition" as const, label: t("prices.noNutrition", { count: noNutrition }) },
            ...(allergenDisplay ? [{ value: "allergens" as const, label: t("prices.allergensNotChecked", { count: noAllergens }) }] : []),
          ]}
        />
      ),
    },
  ];
  return (
    <>
      <ScreenHeader
        kicker={
          items
            ? missing
              ? t("prices.withoutAPrice", { count: items.length, missing })
              : t("prices.ingredients", { count: items.length })
            : t("prices.loading")
        }
        title={t("prices.prices")}
      />
      <Arranged kind="staff" page="list" parts={pieces}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {seesCosts(role) ? <PriceAlertNotice go={go} /> : null}
        <div className="fc-list--tight">
          {shown.map((i) => (
            <LinkLine
              key={i.id}
              href={`#prices/${i.id}`}
              onOpen={() => go(`prices/${i.id}`)}
              label={
                <>
                  <strong>{i.name}</strong> <GapIcons gaps={gapsOf(i)} />
                </>
              }
              sub={
                [
                  i.kind === "supply" ? "supply" : null,
                  i.pack?.qty && i.pack.unit ? `${qty(i.pack.qty)} ${unitShort(i.pack.unit)}` : null,
                  i.vendorName,
                  i.category,
                  i.allergenCheck?.recheckAt ? t("prices.recheckTag") : null,
                ]
                  .filter(Boolean)
                  .join(", ") || undefined
              }
              value={
                !prices ? null : i.pack?.priceCents == null ? (
                  <Missing>{t("prices.noPriceYet")}</Missing>
                ) : (
                  <>
                    {money(i.pack.priceCents, currency)}
                    {i.unitPrice ? (
                      <span className="fc-line__sub">
                        {money(i.unitPrice.cents, currency)} / {unitShort(i.unitPrice.per)}
                      </span>
                    ) : null}
                  </>
                )
              }
            />
          ))}
        </div>
        {items && shown.length === 0 ? (
          <p>{items.length === 0 ? t("prices.noIngredientsYetAddTheFirst") : t("prices.nothingMatchesTryFewerLetters", { q })}</p>
        ) : null}
      </Arranged>
    </>
  );
}

const listKey = (contains: Allergen[], mayContain: Allergen[], diet: Diet[]) =>
  JSON.stringify([[...contains].sort(), mayContain.filter((k) => !contains.includes(k)).sort(), [...diet].sort()]);

/** "Checked by Ann on 3 Dec 2026 (typed by hand)": what is known of who saved the list; a list saved before this was recorded says so. */
function checkedLine(c: { by: string | null; at: number | null; source: string | null }) {
  if (c.at == null) return t("prices.checkedUnknown");
  const day = new Date(c.at).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });
  return c.by ? t("prices.checkedBy", { name: c.by, day, source: c.source ?? "" }) : t("prices.checkedOn", { day, source: c.source ?? "" });
}

/** Waits for the ingredient before drawing the form (hardening plan 2.2): saved blank, it would wipe the real price and labels. */
export function IngredientForm(props: { id: string | null; currency: string; role: string; go: (path: string) => void }) {
  const { id } = props;
  const record = useRecord(
    id
      ? async () => {
          const found = (await api<Ingredient[]>("/kitchen/ingredients")).find((x) => x.id === id);
          if (!found) throw new Error(t("prices.thatIngredientDoesnTExistAny"));
          return found;
        }
      : null,
    id ?? "new",
  );
  return <RecordGate record={record}>{(initial) => <IngredientFormBody {...props} initial={initial} />}</RecordGate>;
}

function IngredientFormBody({
  id,
  initial: i,
  currency,
  role,
  go,
}: {
  id: string | null;
  initial: Ingredient | null;
  currency: string;
  role: string;
  go: (path: string) => void;
}) {
  const [name, setName] = useState(i?.name ?? "");
  const [price, setPrice] = useState(i?.pack?.priceCents != null ? (i.pack.priceCents / 100).toFixed(2) : "");
  const [packQty, setPackQty] = useState(i?.pack?.qty != null ? String(i.pack.qty) : "");
  const [unit, setUnit] = useState<string>(i?.pack?.unit ?? "kg");
  const [category, setCategory] = useState(i?.category ?? "");
  const [kind, setKind] = useState<"food" | "supply">(i?.kind ?? "food");
  const [vendorId, setVendorId] = useState(i?.vendorId ?? "");
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [groupId, setGroupId] = useState(i?.groupId ?? "");
  const [shelfLife, setShelfLife] = useState(i?.shelfLifeDays != null ? String(i.shelfLifeDays) : "");
  const [usualYield, setUsualYield] = useState(i?.yieldPercent != null ? String(i.yieldPercent) : "");
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [checked, setChecked] = useState<"no" | "yes">(i?.allergens ? "yes" : "no");
  const [contains, setContains] = useState<Allergen[]>(i?.allergens?.contains ?? []);
  const [mayContain, setMayContain] = useState<Allergen[]>(i?.allergens?.mayContain ?? []);
  const [diet, setDiet] = useState<Diet[]>(i?.allergens?.diet ?? []);
  // A list accepted from a suggestion, and where it came from; the source is sent only while the list is still that one.
  const [accepted, setAccepted] = useState<{ source: string; key: string } | null>(null);
  const noneConfirmed = checked === "yes" && contains.length === 0 && mayContain.length === 0;
  const [recheck, setRecheck] = useState<number | null>(i?.allergenCheck?.recheckAt ?? null);
  const [proposal, setProposal] = useState(i?.proposal ?? null);
  const [nutri, setNutri] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      NUTRITION_FIELDS()
        .filter((f) => i?.nutrition?.[f.key] != null)
        .map((f) => [f.key, String(i!.nutrition![f.key])]),
    ),
  );
  const [source, setSource] = useState<Nutrition["source"]>(i?.nutrition?.source ?? null);
  const [filled, setFilled] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // A barcode typed or scanned on a new ingredient: saved with it, in one go (the ingredient is made through the barcode route).
  const [newCode, setNewCode] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);

  async function takeCode(code: string) {
    setLooking(true);
    setErrors((e) => ({ ...e, code: "" }));
    try {
      const found = await api<{ known: boolean; barcode?: { ingredient?: string }; product?: { name: string; category: string } | null }>(
        `/kitchen/barcodes/lookup?code=${encodeURIComponent(code)}`,
      );
      if (found.known) {
        setErrors((e) => ({ ...e, code: t("prices.barcodeAlreadyUsed", { ingredient: found.barcode?.ingredient ?? "" }) }));
        return;
      }
      setNewCode(code);
      // What a barcode service knows only fills what is still empty.
      if (found.product) {
        if (!name.trim() && found.product.name) setName(found.product.name);
        if (!category.trim() && found.product.category) setCategory(found.product.category);
      }
    } catch {
      // No lookup (a service is down, or the code is not one): the code is still kept and saved with the ingredient.
      setNewCode(code);
    } finally {
      setLooking(false);
    }
  }

  useEffect(() => {
    api<{ id: string; name: string }[]>("/kitchen/vendors").then(setVendors, () => {});
    api<{ id: string; name: string }[]>("/kitchen/groups").then(setGroups, () => {});
  }, []);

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
    const keeps = shelfLife.trim() === "" ? null : Number(shelfLife);
    if (keeps != null && (!Number.isInteger(keeps) || keeps < 1 || keeps > 3650)) errs.shelfLifeDays = t("prices.keepsForError");
    const usual = usualYield.trim() === "" ? null : parseNumber(usualYield);
    if (usualYield.trim() !== "" && (usual == null || !(usual > 0 && usual <= 100))) errs.yieldPercent = t("prices.usualYieldError");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = {
      yieldPercent: usual,
      name,
      category: category || null,
      vendorId: vendorId || null,
      ...(groups.length ? { groupId: groupId || null } : {}),
      shelfLifeDays: keeps,
      kind,
      pack: { priceCents: p == null ? null : Math.round(p * 100), qty: q, unit: price.trim() || packQty.trim() ? unit : null },
      allergens: checked === "yes" ? { contains, mayContain: mayContain.filter((k) => !contains.includes(k)), diet } : null,
      ...(accepted && accepted.key === listKey(contains, mayContain, diet) ? { allergenSource: accepted.source } : {}),
      nutrition: Object.keys(nutrition).length ? nutrition : null,
    };
    try {
      if (id) await api(`/kitchen/ingredients/${id}`, { method: "PATCH", body });
      else if (newCode) await api("/kitchen/barcodes", { method: "POST", body: { code: newCode, create: body } });
      else await api("/kitchen/ingredients", { method: "POST", body });
      go("prices");
    } catch (err) {
      const field = err instanceof ApiError ? err.field : null;
      const key =
        field === "pack.priceCents"
          ? "price"
          : field === "pack.qty"
            ? "qty"
            : field === "name" || field === "kind" || field === "code" || field?.startsWith("nutrition.") || field?.startsWith("allergens")
              ? field
              : "form";
      setErrors({ [key]: err instanceof Error ? err.message : t("prices.somethingWentWrong") });
    } finally {
      setBusy(false);
    }
  }

  const leave = useLeaveWarning();
  return (
    <>
      <ScreenHeader kicker={t("prices.prices")} title={id ? name || t("prices.ingredient") : t("prices.newIngredient")} />
      <Body>
        <form onSubmit={submit} noValidate {...leave}>
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
          {id ? null : <p>{t("prices.onlyTheNameIsNeededPrice")}</p>}
          {id || !editsPrices(role) ? null : newCode ? (
            <>
              <p>{t("prices.barcodeWillBeSaved", { code: newCode })}</p>
              <Button variant="secondary" onClick={() => setNewCode(null)}>
                {t("prices.removeTheBarcode")}
              </Button>
            </>
          ) : (
            <>
              <BarcodeInput label={t("prices.barcodeOptional")} onCode={(c) => void takeCode(c)} busy={looking} />
              {errors.code ? <Notice tone="error">{errors.code}</Notice> : null}
            </>
          )}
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
          <SelectField label={t("prices.unit")} value={unit} onChange={setUnit} options={unitOptions()} />
          <SelectField
            label={t("prices.vendorOptional")}
            value={vendorId}
            onChange={setVendorId}
            options={[{ value: "", label: t("prices.noVendor") }, ...vendors.map((v) => ({ value: v.id, label: v.name }))]}
          />
          {groups.length ? (
            <SelectField
              label={t("prices.sameProductAs")}
              value={groupId}
              onChange={setGroupId}
              options={[{ value: "", label: t("prices.noOtherSupplier") }, ...groups.map((g) => ({ value: g.id, label: g.name }))]}
              hint={t("prices.sameProductHint")}
            />
          ) : null}
          <TextField
            label={t("prices.usualYield")}
            value={usualYield}
            onChange={setUsualYield}
            error={errors.yieldPercent}
            hint={t("prices.usualYieldHint")}
            inputMode="decimal"
          />
          <TextField
            label={t("prices.keepsFor")}
            value={shelfLife}
            onChange={setShelfLife}
            error={errors.shelfLifeDays}
            hint={t("prices.keepsForHint")}
            inputMode="numeric"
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
          {checked === "yes" && i?.allergenCheck ? <p className="fc-lead">{checkedLine(i.allergenCheck)}</p> : null}
          {id && proposal && checked === "no" ? (
            <>
              <Notice>{proposal.by ? t("prices.proposalNoticeBy", { by: proposal.by }) : t("prices.proposalNotice")}</Notice>
              {confirmsAllergens(role) ? (
                <Actions>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setChecked("yes");
                      setContains([]);
                      setMayContain([]);
                    }}
                  >
                    {t("prices.proposalConfirm")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await api(`/kitchen/ingredients/${id}/allergen-proposal`, { method: "DELETE" });
                        setProposal(null);
                      } catch (err) {
                        setErrors({ form: errorText(err) });
                      }
                    }}
                  >
                    {t("prices.proposalTurnDown")}
                  </Button>
                </Actions>
              ) : null}
            </>
          ) : null}
          {id && recheck ? (
            <>
              <Notice>{t("prices.recheckNotice")}</Notice>
              <Actions>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    try {
                      await api(`/kitchen/ingredients/${id}`, { method: "PATCH", body: { allergenRecheckDone: true } });
                      setRecheck(null);
                    } catch (err) {
                      setErrors({ form: errorText(err) });
                    }
                  }}
                >
                  {t("prices.recheckDone")}
                </Button>
              </Actions>
            </>
          ) : null}
          {confirmsAllergens(role) && (!i || i.allergenCheck !== undefined) ? (
            noneConfirmed ? (
              <p className="fc-lead">
                <strong>{t("prices.noneConfirmed")}</strong>
              </p>
            ) : (
              <div className="fc-none-button">
                <Actions>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setChecked("yes");
                      setContains([]);
                      setMayContain([]);
                    }}
                  >
                    {t("prices.noneOfTheAllergens")}
                  </Button>
                </Actions>
              </div>
            )
          ) : null}
          {id && i?.allergenCheck !== undefined ? (
            <Suspense fallback={null}>
              <Suggestions
                id={id}
                use={(s: Suggestion) => {
                  setChecked("yes");
                  setContains(s.contains);
                  setMayContain(s.mayContain);
                  setDiet(s.diet);
                  setAccepted({ source: s.label, key: listKey(s.contains, s.mayContain, s.diet) });
                }}
              />
            </Suspense>
          ) : null}
          {checked === "yes" ? (
            <>
              <ToggleChips
                label={t("prices.contains")}
                value={contains}
                onChange={setContains}
                options={ALLERGENS.map((k) => ({ value: k, label: allergenName(k, ALLERGEN_NAMES[k]) }))}
              />
              <ToggleChips
                label={t("prices.mayContainTraces")}
                value={mayContain.filter((k) => !contains.includes(k))}
                onChange={setMayContain}
                options={ALLERGENS.filter((k) => !contains.includes(k)).map((k) => ({
                  value: k,
                  label: allergenName(k, ALLERGEN_NAMES[k]),
                }))}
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
                {t("prices.from", {
                  name: source.name,
                  database:
                    source.database === "usda" ? t("prices.usda") : source.database === "off" ? t("prices.openFoodFacts") : source.database,
                })}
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
        {id ? (
          <OtherPacks
            ingredientId={id}
            first={{ qty: i?.pack?.qty ?? null, unit: i?.pack?.unit ?? null }}
            currency={currency}
            canEdit={editsPrices(role)}
          />
        ) : null}
        {id ? <IngredientBarcodes ingredientId={id} /> : null}
        {id ? <UsedInBlock id={id} name={i?.name ?? name} go={go} /> : null}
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
