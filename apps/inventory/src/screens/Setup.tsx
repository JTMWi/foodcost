import { useCallback, useEffect, useState, type FormEvent } from "react";
import { EmptyState, Actions, Body, Button, FilterChips, Line, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError, type StockView } from "../api.ts";
import type { Company } from "../App.tsx";
import { money, parseNumber, qty } from "../format.ts";
import { SitePicker } from "../SitePicker.tsx";
import { useSite } from "../site.ts";
import en from "../locales/en/setup.json";

const t = textsOf("inventory", en);

interface Ingredient {
  id: string;
  name: string;
  vendorId?: string | null;
  pack?: { priceCents: number | null; qty: number | null; unit: string | null };
}
interface Vendor {
  id: string;
  name: string;
  conditions?: { minOrderCents: number | null };
}
type Section = "items" | "suppliers" | "places";
const UNITS = ["g", "kg", "ml", "cl", "l", "each"];

const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0 ? t("setup.needsSignal") : e instanceof Error ? e.message : t("setup.somethingWentWrong");

/**
 * What a business that keeps stock sets up: the items it stocks (the ingredient list: name, pack, price, supplier, and where it is
 * counted), its suppliers and its places. It works the same with food costing on or off (ADR 0046) and has nothing about recipes.
 */
export function Setup({ company, go, section }: { company: Company; go: (path: string) => void; section: Section }) {
  const site = useSite(company);
  const [items, setItems] = useState<Ingredient[] | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [stock, setStock] = useState<StockView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One site: the server answers its own, so there is no choice to make; with several the choice is `site.siteId`.
  const siteId = stock?.site.id ?? site.siteId;

  const load = useCallback(async () => {
    try {
      const [i, v, s] = await Promise.all([
        api<Ingredient[]>("/kitchen/ingredients"),
        api<Vendor[]>("/kitchen/vendors"),
        api<StockView>(`/kitchen/stock${site.query}`),
      ]);
      setItems(i);
      setVendors(v);
      setStock(s);
    } catch (e) {
      setError(errorText(e));
    }
  }, [site.query]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one save, tells the person what happened and reads the lists again. */
  async function run(work: () => Promise<void>, done: string): Promise<boolean> {
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      await work();
      setSaid(done);
      await load();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("setup.inventory")} title={t("setup.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <FilterChips
          label={t("setup.sections")}
          value={section}
          onChange={(v) => go(v === "items" ? "setup" : `setup/${v}`)}
          options={[
            { value: "items", label: t("setup.items") },
            { value: "suppliers", label: t("setup.suppliers") },
            { value: "places", label: t("setup.places") },
          ]}
        />
        <SitePicker choice={site} />
        {section === "items" ? (
          <ItemsSection items={items} vendors={vendors} stock={stock} siteId={siteId} busy={busy} run={run} currency={company.currency} />
        ) : section === "suppliers" ? (
          <SuppliersSection vendors={vendors} busy={busy} run={run} currency={company.currency} />
        ) : (
          <PlacesSection stock={stock} siteId={siteId} busy={busy} run={run} />
        )}
      </Body>
    </>
  );
}

type Run = (work: () => Promise<void>, done: string) => Promise<boolean>;

function ItemsSection({
  items,
  vendors,
  stock,
  siteId,
  busy,
  run,
  currency,
}: {
  items: Ingredient[] | null;
  vendors: Vendor[];
  stock: StockView | null;
  siteId: string;
  busy: boolean;
  run: Run;
  currency: string;
}) {
  const [form, setForm] = useState<{
    id: string | null;
    name: string;
    vendorId: string;
    packQty: string;
    packUnit: string;
    price: string;
    keep: boolean;
    minQty: string;
    parQty: string;
    place: string;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const tracked = new Map((stock?.items ?? []).map((i) => [i.ingredientId, i]));
  const places = stock?.locations ?? [];

  const open = (i: Ingredient | null) => {
    const item = i ? tracked.get(i.id) : undefined;
    setProblem(null);
    setForm({
      id: i?.id ?? null,
      name: i?.name ?? "",
      vendorId: i?.vendorId ?? "",
      packQty: i?.pack?.qty != null ? String(i.pack.qty) : "",
      packUnit: i?.pack?.unit ?? "kg",
      price: i?.pack?.priceCents != null ? String(i.pack.priceCents / 100) : "",
      keep: !!item || !i,
      minQty: item?.minQty != null ? String(item.minQty) : "",
      parQty: item?.parQty != null ? String(item.parQty) : "",
      place: places[0]?.id ?? "",
    });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const f = { ...form, place: form.place || places[0]?.id || "" };
    if (f.keep && !tracked.has(f.id ?? "") && !f.place) return setProblem(t("setup.chooseAPlace"));
    const packQty = f.packQty.trim() === "" ? null : parseNumber(f.packQty);
    const price = f.price.trim() === "" ? null : parseNumber(f.price);
    const ok = await run(
      async () => {
        const body = {
          name: f.name,
          vendorId: f.vendorId || null,
          pack: { qty: packQty, unit: packQty == null ? null : f.packUnit, priceCents: price == null ? null : Math.round(price * 100) },
        };
        const ingredientId = f.id
          ? (await api(`/kitchen/ingredients/${f.id}`, { method: "PATCH", body }), f.id)
          : (await api<{ id: string }>("/kitchen/ingredients", { method: "POST", body })).id;
        if (f.keep && !tracked.has(ingredientId))
          await api("/kitchen/stock/items", {
            method: "POST",
            body: {
              ingredientId,
              unit: packQty == null ? "each" : f.packUnit,
              siteId,
              locationIds: [f.place],
              minQty: f.minQty.trim() === "" ? null : parseNumber(f.minQty),
              parQty: f.parQty.trim() === "" ? null : parseNumber(f.parQty),
            },
          });
      },
      t("setup.saved", { name: f.name }),
    );
    if (ok) setForm(null);
  }

  if (form)
    return (
      <form onSubmit={(e) => void save(e)} noValidate>
        {problem ? <Notice tone="error">{problem}</Notice> : null}
        <TextField label={t("setup.name")} value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
        <SelectField
          label={t("setup.supplier")}
          value={form.vendorId}
          onChange={(v) => setForm({ ...form, vendorId: v })}
          options={[{ value: "", label: t("setup.noSupplier") }, ...vendors.map((v) => ({ value: v.id, label: v.name }))]}
        />
        <TextField label={t("setup.packSize")} value={form.packQty} onChange={(v) => setForm({ ...form, packQty: v })} />
        <SelectField
          label={t("setup.packUnit")}
          value={form.packUnit}
          onChange={(v) => setForm({ ...form, packUnit: v })}
          options={UNITS.map((u) => ({ value: u, label: u }))}
        />
        <TextField label={t("setup.packPrice")} value={form.price} onChange={(v) => setForm({ ...form, price: v })} />
        {!form.id || !tracked.has(form.id) ? (
          <>
            <SelectField
              label={t("setup.place")}
              value={form.place}
              onChange={(v) => setForm({ ...form, place: v })}
              options={places.map((p) => ({ value: p.id, label: p.name }))}
            />
            <TextField label={t("setup.minQty")} value={form.minQty} onChange={(v) => setForm({ ...form, minQty: v })} />
            <TextField label={t("setup.parQty")} value={form.parQty} onChange={(v) => setForm({ ...form, parQty: v })} />
          </>
        ) : null}
        <Actions>
          <Button type="submit" disabled={busy}>
            {busy ? t("setup.saving") : t("setup.save")}
          </Button>
          <Button variant="secondary" onClick={() => setForm(null)}>
            {t("setup.cancel")}
          </Button>
        </Actions>
      </form>
    );

  return (
    <>
      <Actions>
        <Button onClick={() => open(null)}>{t("setup.addItem")}</Button>
      </Actions>
      {items && items.length === 0 ? <EmptyState>{t("setup.nothingYet")}</EmptyState> : null}
      {(items ?? []).map((i) => (
        <div key={i.id}>
          <Line
            label={<strong>{i.name}</strong>}
            sub={[
              i.pack?.qty != null && i.pack.unit ? t("setup.packLine", { qty: qty(i.pack.qty), unit: i.pack.unit }) : null,
              i.pack?.priceCents != null ? money(i.pack.priceCents, currency) : null,
            ]
              .filter(Boolean)
              .join(", ")}
            value={tracked.has(i.id) ? t("setup.counted") : t("setup.notCounted")}
          />
          <Button variant="secondary" onClick={() => open(i)}>
            {t("setup.edit")}
          </Button>
        </div>
      ))}
    </>
  );
}

function SuppliersSection({ vendors, busy, run, currency }: { vendors: Vendor[]; busy: boolean; run: Run; currency: string }) {
  const [form, setForm] = useState<{ id: string | null; name: string; minimum: string } | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const f = form;
    const minimum = f.minimum.trim() === "" ? null : parseNumber(f.minimum);
    const body = { name: f.name, ...(minimum == null ? {} : { minOrderCents: Math.round(minimum * 100) }) };
    const ok = await run(
      async () => {
        await api(f.id ? `/kitchen/vendors/${f.id}` : "/kitchen/vendors", { method: f.id ? "PATCH" : "POST", body });
      },
      t("setup.saved", { name: f.name }),
    );
    if (ok) setForm(null);
  }
  if (form)
    return (
      <form onSubmit={(e) => void save(e)} noValidate>
        <TextField label={t("setup.supplierName")} value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
        <TextField label={t("setup.minimumOrder")} value={form.minimum} onChange={(v) => setForm({ ...form, minimum: v })} />
        <Actions>
          <Button type="submit" disabled={busy}>
            {busy ? t("setup.saving") : t("setup.save")}
          </Button>
          <Button variant="secondary" onClick={() => setForm(null)}>
            {t("setup.cancel")}
          </Button>
        </Actions>
      </form>
    );
  return (
    <>
      <Actions>
        <Button onClick={() => setForm({ id: null, name: "", minimum: "" })}>{t("setup.addSupplier")}</Button>
      </Actions>
      {vendors.length === 0 ? <EmptyState>{t("setup.nothingYet")}</EmptyState> : null}
      {vendors.map((v) => (
        <div key={v.id}>
          <Line
            label={<strong>{v.name}</strong>}
            sub={
              v.conditions?.minOrderCents != null
                ? t("setup.minimumLine", { amount: money(v.conditions?.minOrderCents, currency) })
                : undefined
            }
            value=""
          />
          <Button
            variant="secondary"
            onClick={() =>
              setForm({
                id: v.id,
                name: v.name,
                minimum: v.conditions?.minOrderCents != null ? String(v.conditions?.minOrderCents / 100) : "",
              })
            }
          >
            {t("setup.edit")}
          </Button>
        </div>
      ))}
    </>
  );
}

function PlacesSection({ stock, siteId, busy, run }: { stock: StockView | null; siteId: string; busy: boolean; run: Run }) {
  const [form, setForm] = useState<{ id: string | null; name: string } | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const f = form;
    const ok = await run(
      async () => {
        if (f.id) await api(`/kitchen/stock/locations/${f.id}`, { method: "PATCH", body: { name: f.name } });
        else await api("/kitchen/stock/locations", { method: "POST", body: { name: f.name, siteId } });
      },
      t("setup.saved", { name: f.name }),
    );
    if (ok) setForm(null);
  }
  if (form)
    return (
      <form onSubmit={(e) => void save(e)} noValidate>
        <TextField label={t("setup.placeName")} value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
        <Actions>
          <Button type="submit" disabled={busy}>
            {busy ? t("setup.saving") : t("setup.save")}
          </Button>
          <Button variant="secondary" onClick={() => setForm(null)}>
            {t("setup.cancel")}
          </Button>
        </Actions>
      </form>
    );
  return (
    <>
      <Actions>
        <Button onClick={() => setForm({ id: null, name: "" })}>{t("setup.addPlace")}</Button>
      </Actions>
      {stock && stock.locations.length === 0 ? <EmptyState>{t("setup.nothingYet")}</EmptyState> : null}
      {(stock?.locations ?? []).map((l) => (
        <div key={l.id}>
          <Line label={<strong>{l.name}</strong>} value="" />
          <Button variant="secondary" onClick={() => setForm({ id: l.id, name: l.name })}>
            {t("setup.rename")}
          </Button>
        </div>
      ))}
    </>
  );
}
