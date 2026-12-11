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

const NUTRITION_FIELDS: { key: keyof Nutrition & string; label: string; hint?: string }[] = [
  ...NUTRIENTS.map((k) => ({
    key: k,
    label: `${NUTRIENT_LABELS[k].label[0]!.toUpperCase()}${NUTRIENT_LABELS[k].label.slice(1)} (${NUTRIENT_LABELS[k].unit})`,
  })),
  {
    key: "gramsPerMl",
    label: "Grams per ml",
    hint: "For liquids and things measured in spoons or cups. Recipes also need it to cost spoons of something you buy by weight (water is 1, oil about 0.92, flour about 0.53)",
  },
  {
    key: "gramsPerPiece",
    label: "Grams per piece",
    hint: "For things counted, like eggs. Recipes also need it to cost pieces of something you buy by the kilo (an onion is about 150)",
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
            ? `${items.length} ${items.length === 1 ? "ingredient" : "ingredients"}${missing ? `, ${missing} without a price` : ""}`
            : "Loading…"
        }
        title="Prices"
      />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {seesCosts(role) ? <PriceAlertNotice go={go} /> : null}
        <TextField label="Find an ingredient" type="search" value={q} onChange={setQ} />
        <FilterChips
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "missing", label: `No price (${missing})` },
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
                <Missing>No price yet</Missing>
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
          <p>{items.length === 0 ? "No ingredients yet. Add the first thing you buy." : `Nothing matches "${q}". Try fewer letters.`}</p>
        ) : null}
        <Actions>
          {editsPrices(role) ? <Button onClick={() => go("prices/new")}>Add an ingredient</Button> : null}
          {editsPrices(role) ? (
            <Button variant="secondary" onClick={() => go("prices/invoices")}>
              Import an invoice
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("prices/vendors")}>
            Vendors
          </Button>
          {seesCosts(role) ? (
            <Button variant="secondary" onClick={() => go("prices/changes")}>
              Price changes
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
      if (!i) return setErrors({ form: "That ingredient doesn't exist any more." });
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
        Object.fromEntries(NUTRITION_FIELDS.filter((f) => i.nutrition?.[f.key] != null).map((f) => [f.key, String(i.nutrition![f.key])])),
      );
      setSource(i.nutrition?.source ?? null);
    });
  }, [id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const p = parseNumber(price);
    const q = parseNumber(packQty);
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Give it a name.";
    if (price.trim() && (p == null || p < 0)) errs.price = "Enter a price like 12.50.";
    if (packQty.trim() && (q == null || q <= 0)) errs.qty = "Enter how much is in the pack, like 5.";
    const nutrition: Record<string, unknown> = {};
    for (const f of NUTRITION_FIELDS) {
      const text = nutri[f.key]?.trim();
      if (!text) continue;
      const v = parseNumber(text);
      if (v == null || v < 0) errs[`nutrition.${f.key}`] = "Enter a number of 0 or more.";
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
      setErrors({ [key]: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker="Prices" title={id ? name || "Ingredient" : "New ingredient"} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField label="Name" value={name} onChange={setName} error={errors.name} required />
          <TextField
            label="Price of one pack"
            value={price}
            onChange={setPrice}
            inputMode="decimal"
            error={errors.price}
            hint="What you pay the supplier, for example 12.50"
          />
          <TextField label="How much is in the pack" value={packQty} onChange={setPackQty} inputMode="decimal" error={errors.qty} />
          <SelectField label="Unit" value={unit} onChange={setUnit} options={UNITS.map((u) => ({ value: u, label: u }))} />
          <SelectField
            label="Vendor (optional)"
            value={vendorId}
            onChange={setVendorId}
            options={[{ value: "", label: "No vendor" }, ...vendors.map((v) => ({ value: v.id, label: v.name }))]}
          />
          <TextField label="Category (optional)" value={category} onChange={setCategory} hint="For example Dairy or Vegetables" />
          <SelectField
            label="What is it?"
            value={kind}
            onChange={setKind}
            error={errors.kind}
            options={[
              { value: "food", label: "Food or drink: used in recipes" },
              { value: "supply", label: "Supply: counted in stock, not in recipes" },
            ]}
          />

          <h2 className="fc-h2">Allergens</h2>
          <SelectField
            label="Have you checked the label or the supplier's sheet?"
            value={checked}
            onChange={setChecked}
            error={errors.allergens}
            options={[
              { value: "no", label: "Not checked yet" },
              { value: "yes", label: "Yes, checked" },
            ]}
          />
          {checked === "yes" ? (
            <>
              <ToggleChips
                label="Contains"
                value={contains}
                onChange={setContains}
                options={ALLERGENS.map((k) => ({ value: k, label: ALLERGEN_NAMES[k] }))}
              />
              <ToggleChips
                label="May contain (traces)"
                value={mayContain.filter((k) => !contains.includes(k))}
                onChange={setMayContain}
                options={ALLERGENS.filter((k) => !contains.includes(k)).map((k) => ({ value: k, label: ALLERGEN_NAMES[k] }))}
              />
              <ToggleChips
                label="Suitable for"
                value={diet}
                onChange={(d) => setDiet(d.includes("vegan") && !diet.includes("vegan") ? ["vegetarian", "vegan"] : d)}
                options={[
                  { value: "vegetarian", label: "Vegetarian" },
                  { value: "vegan", label: "Vegan" },
                ]}
              />
              {contains.length === 0 ? (
                <p className="fc-lead">Nothing picked under Contains means you checked and it has none of the 14 allergens.</p>
              ) : null}
            </>
          ) : (
            <p className="fc-lead">
              Recipes and dishes with this ingredient will say their allergens aren't fully known until you check it.
            </p>
          )}

          <details className="fc-details">
            <summary>Nutrition per 100 g (optional)</summary>
            <NutritionLookup
              initial={name}
              go={go}
              onPick={(n, from) => {
                setNutri(Object.fromEntries(NUTRITION_FIELDS.filter((f) => n[f.key] != null).map((f) => [f.key, String(n[f.key])])));
                setSource(n.source ?? null);
                setFilled(from);
              }}
            />
            {filled ? (
              <Notice>Filled in from {filled}. Check the numbers, then save.</Notice>
            ) : source ? (
              <p className="fc-muted">
                From {source.name} ({source.database === "usda" ? "USDA" : source.database === "off" ? "Open Food Facts" : source.database}
                ).
              </p>
            ) : null}
            {NUTRITION_FIELDS.map((f) => (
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
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button variant="secondary" onClick={() => go("prices")}>
              Cancel
            </Button>
          </Actions>
        </form>
        {id ? <IngredientBarcodes ingredientId={id} /> : null}
        {id ? <PriceHistoryBlock id={id} currency={currency} /> : null}
        {id && name && editsPrices(role) ? (
          <DeleteButton
            label="Delete this ingredient"
            confirm={`Yes, delete ${name}`}
            onDelete={async () => {
              const out = await api<{ batchId: string; archived: boolean }>(`/kitchen/ingredients/${id}`, { method: "DELETE" });
              offerUndo(
                out.archived ? `Took ${name} off the price list. Its barcodes and stock history are kept.` : `Deleted ${name}.`,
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
