import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Actions, Body, Button, FilterChips, LinkLine, Missing, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError, editsPrices } from "../api.ts";
import { money, parseNumber, qty, UNITS } from "../format.ts";

export interface Ingredient {
  id: string;
  name: string;
  category: string | null;
  groupId: string | null;
  vendorId?: string | null;
  vendorName?: string | null;
  sku?: string | null;
  pack?: { priceCents: number | null; qty: number | null; unit: string | null };
  unitPrice?: { cents: number; per: string } | null;
}

export function PriceList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<Ingredient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "missing">("all");
  useEffect(() => { api<Ingredient[]>("/kitchen/ingredients").then(setItems, (e: Error) => setError(e.message)); }, []);
  const missing = items?.filter((i) => i.pack?.priceCents == null).length ?? 0;
  const shown = useMemo(
    () => (items ?? []).filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())).filter((i) => filter === "all" || i.pack?.priceCents == null),
    [items, q, filter],
  );
  return (
    <>
      <ScreenHeader kicker={items ? `${items.length} ${items.length === 1 ? "ingredient" : "ingredients"}${missing ? `, ${missing} without a price` : ""}` : "Loading…"} title="Prices" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <TextField label="Find an ingredient" type="search" value={q} onChange={setQ} />
        <FilterChips label="Show" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "missing", label: `No price (${missing})` }]} />
        {shown.map((i) => (
          <LinkLine
            key={i.id}
            href={`#prices/${i.id}`}
            onOpen={() => go(`prices/${i.id}`)}
            status={i.pack?.priceCents == null ? "attention" : "good"}
            label={<strong>{i.name}</strong>}
            sub={[i.pack?.qty && i.pack.unit ? `${qty(i.pack.qty)} ${i.pack.unit}` : null, i.vendorName, i.category].filter(Boolean).join(", ") || undefined}
            value={i.pack?.priceCents == null ? <Missing>No price yet</Missing> : (
              <>{money(i.pack.priceCents, currency)}{i.unitPrice ? <span className="fc-line__sub">{money(i.unitPrice.cents, currency)} / {i.unitPrice.per}</span> : null}</>
            )}
          />
        ))}
        {items && shown.length === 0 ? <p>{items.length === 0 ? "No ingredients yet. Add the first thing you buy." : `Nothing matches "${q}". Try fewer letters.`}</p> : null}
        <Actions>
          {editsPrices(role) ? <Button onClick={() => go("prices/new")}>Add an ingredient</Button> : null}
          <Button variant="secondary" onClick={() => go("prices/vendors")}>Vendors</Button>
        </Actions>
      </Body>
    </>
  );
}

export function IngredientForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [packQty, setPackQty] = useState("");
  const [unit, setUnit] = useState<string>("kg");
  const [category, setCategory] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<{ id: string; name: string }[]>("/kitchen/vendors").then(setVendors, () => {}); }, []);
  useEffect(() => {
    if (!id) return;
    api<Ingredient[]>("/kitchen/ingredients").then((all) => {
      const i = all.find((x) => x.id === id);
      if (!i) return setErrors({ form: "That ingredient doesn't exist any more." });
      setName(i.name);
      setCategory(i.category ?? "");
      setVendorId(i.vendorId ?? "");
      setPrice(i.pack?.priceCents != null ? (i.pack.priceCents / 100).toFixed(2) : "");
      setPackQty(i.pack?.qty != null ? String(i.pack.qty) : "");
      setUnit(i.pack?.unit ?? "kg");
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
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = {
      name, category: category || null, vendorId: vendorId || null,
      pack: { priceCents: p == null ? null : Math.round(p * 100), qty: q, unit: price.trim() || packQty.trim() ? unit : null },
    };
    try {
      if (id) await api(`/kitchen/ingredients/${id}`, { method: "PATCH", body });
      else await api("/kitchen/ingredients", { method: "POST", body });
      go("prices");
    } catch (err) {
      const field = err instanceof ApiError ? err.field : null;
      const key = field === "pack.priceCents" ? "price" : field === "pack.qty" ? "qty" : field === "name" ? "name" : "form";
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
          <TextField label="Price of one pack" value={price} onChange={setPrice} inputMode="decimal" error={errors.price} hint="What you pay the supplier, for example 12.50" />
          <TextField label="How much is in the pack" value={packQty} onChange={setPackQty} inputMode="decimal" error={errors.qty} />
          <SelectField label="Unit" value={unit} onChange={setUnit} options={UNITS.map((u) => ({ value: u, label: u }))} />
          <SelectField label="Vendor (optional)" value={vendorId} onChange={setVendorId} options={[{ value: "", label: "No vendor" }, ...vendors.map((v) => ({ value: v.id, label: v.name }))]} />
          <TextField label="Category (optional)" value={category} onChange={setCategory} hint="For example Dairy or Vegetables" />
          <Actions>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
            <Button variant="secondary" onClick={() => go("prices")}>Cancel</Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
