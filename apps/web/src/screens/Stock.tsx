import { useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  FilterChips,
  Line,
  LinkLine,
  MultiFilterChips,
  Notice,
  ScreenHeader,
  SelectField,
  Stepper,
  TextField,
} from "@foodcost/ui";
import { api, ApiError, countsStock, setsUpStock } from "../api.ts";
import { parseNumber, qty, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";

interface StockView {
  site: { id: string; name: string };
  locations: { id: string; name: string }[];
  items: {
    id: string;
    ingredientId: string;
    name: string;
    unit: string;
    minQty: number | null;
    parQty: number | null;
    step: number;
    packName: string | null;
    packSize: number | null;
    levels: Record<string, number>;
    total: number;
    low: boolean;
  }[];
}

/* Which locations this device last looked at; a per-device choice like the theme. */
const STORE = "foodcost.stock.locations";
const savedLocations = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const saveLocations = (ids: string[]) => {
  try {
    localStorage.setItem(STORE, JSON.stringify(ids));
  } catch {
    /* private mode */
  }
};

export function StockCount({ role, go }: { role: string; go: (path: string) => void }) {
  const [view, setView] = useState<StockView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [where, setWhere] = useState<string[]>(savedLocations);
  const [filter, setFilter] = useState<"all" | "low">("all");
  const [inventory, setInventory] = useState(false);
  useEffect(() => {
    api<{ inventory: boolean }>("/kitchen/apps").then(
      (a) => setInventory(a.inventory),
      () => {},
    );
  }, []);
  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setView(v);
        setWhere((w) => w.filter((id) => v.locations.some((l) => l.id === id)));
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  const pick = (ids: string[]) => {
    setWhere(ids);
    saveLocations(ids);
  };

  async function count(itemId: string, locationId: string, value: number) {
    if (!view) return;
    const before = view;
    const patch = (v: StockView, q: number): StockView => ({
      ...v,
      items: v.items.map((i) => {
        if (i.id !== itemId) return i;
        const levels = { ...i.levels, [locationId]: q };
        const total = Math.round(Object.values(levels).reduce((t, x) => t + x, 0) * 10_000) / 10_000;
        return { ...i, levels, total, low: i.minQty != null && total < i.minQty };
      }),
    });
    setView(patch(view, value));
    setError(null);
    try {
      await api("/kitchen/stock/count", { method: "PUT", body: { itemId, locationId, qty: value } });
    } catch (e) {
      setView(before);
      setError(`${e instanceof Error ? e.message : "Couldn't save the count."} The count was not saved; try again.`);
    }
  }

  if (!view) return <Body>{error ? <Notice tone="error">{error}</Notice> : <p>Loading…</p>}</Body>;
  const setup = setsUpStock(role);
  const shownLocations = view.locations.filter((l) => where.length === 0 || where.includes(l.id));
  const one = shownLocations.length === 1 && view.locations.length > 1 ? shownLocations[0]! : null;
  const lowCount = view.items.filter((i) => i.low).length;
  const rows = shownLocations.flatMap((l) =>
    view.items.filter((i) => l.id in i.levels && (filter === "all" || i.low)).map((i) => ({ item: i, location: l })),
  );
  rows.sort((a, b) => a.item.name.localeCompare(b.item.name) || a.location.name.localeCompare(b.location.name));

  return (
    <>
      <ScreenHeader kicker={`${view.site.name}, counting now`} title={one ? one.name : "Stock"} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {view.locations.length === 0 ? (
          <p>
            {setup
              ? "Add the places where you keep stock first, for example Walk-in cooler or Dry store."
              : "Nobody has set up stock locations yet. Ask a manager to add them."}
          </p>
        ) : (
          <>
            {view.locations.length > 1 ? (
              <MultiFilterChips
                label="Locations"
                allLabel="All locations"
                value={where}
                onChange={pick}
                options={view.locations.map((l) => ({ value: l.id, label: l.name }))}
              />
            ) : null}
            {lowCount ? (
              <FilterChips
                label="Show"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "Everything" },
                  { value: "low", label: `Below minimum (${lowCount})` },
                ]}
              />
            ) : null}
            {rows.map(({ item, location }) => (
              <Line
                key={`${item.id}:${location.id}`}
                status={item.low ? "bad" : "good"}
                label={<strong>{item.name}</strong>}
                sub={
                  <>
                    {item.low ? (
                      <span className="fc-delta--bad">
                        Below {qty(item.minQty!)} {item.unit}, order now
                      </span>
                    ) : (
                      `${item.unit}${item.minQty != null ? `, keep ${qty(item.minQty)}` : ""}`
                    )}
                    {one ? null : (
                      <span className="fc-block">
                        {location.name}
                        {Object.keys(item.levels).length > 1 ? `, ${qty(item.total)} in all` : ""}
                      </span>
                    )}
                  </>
                }
                value={
                  <Stepper
                    label={`${item.name}, ${location.name}`}
                    value={item.levels[location.id] ?? 0}
                    step={item.step}
                    onChange={(v) => void count(item.id, location.id, v)}
                    format={qty}
                  />
                }
              />
            ))}
            {rows.length === 0 ? (
              <p>{view.items.length === 0 ? "No ingredients are kept track of yet." : "Nothing here with this filter."}</p>
            ) : null}
          </>
        )}
        <Actions>
          {inventory ? (
            <ButtonLink href="/inventory/" variant="primary">
              Stocktake in the Inventory app
            </ButtonLink>
          ) : null}
          {view.items.length && countsStock(role) ? (
            <Button variant={inventory ? "secondary" : "primary"} onClick={() => go("stock/used")}>
              Take stock off
            </Button>
          ) : null}
          {countsStock(role) ? (
            <Button variant="secondary" onClick={() => go("stock/scan")}>
              Scan a barcode
            </Button>
          ) : null}
          {setup && view.locations.length ? (
            <Button variant={view.items.length ? "secondary" : "primary"} onClick={() => go("stock/items/new")}>
              Keep track of an ingredient
            </Button>
          ) : null}
          {setup ? (
            <Button variant={view.locations.length ? "secondary" : "primary"} onClick={() => go("stock/locations/new")}>
              Add a location
            </Button>
          ) : null}
          {setup && view.locations.length ? (
            <Button variant="secondary" onClick={() => go("stock/setup")}>
              Change places and items
            </Button>
          ) : null}
        </Actions>
      </Body>
    </>
  );
}

/** Stock > Change places and items: every place and tracked item, each opening its form. */
export function StockSetup({ go }: { go: (path: string) => void }) {
  const [view, setView] = useState<StockView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<StockView>("/kitchen/stock").then(setView, (e: Error) => setError(e.message));
  }, []);
  if (!view) return <Body>{error ? <Notice tone="error">{error}</Notice> : <p>Loading…</p>}</Body>;
  const where = (i: StockView["items"][number]) =>
    view.locations
      .filter((l) => l.id in i.levels)
      .map((l) => l.name)
      .join(", ");
  return (
    <>
      <ScreenHeader kicker={view.site.name} title="Places and items" />
      <Body>
        <h2 className="fc-h2">Places</h2>
        {view.locations.map((l) => (
          <LinkLine
            key={l.id}
            href={`#stock/locations/${l.id}`}
            onOpen={() => go(`stock/locations/${l.id}`)}
            label={l.name}
            value={`${view.items.filter((i) => l.id in i.levels).length} items`}
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/locations/new")}>
            Add a location
          </Button>
        </Actions>
        <h2 className="fc-h2">Items you count</h2>
        {view.items.length === 0 ? <p>No ingredients are kept track of yet.</p> : null}
        {view.items.map((i) => (
          <LinkLine
            key={i.id}
            href={`#stock/items/${i.id}`}
            onOpen={() => go(`stock/items/${i.id}`)}
            label={i.name}
            sub={[where(i), i.minQty != null ? `keep ${qty(i.minQty)} ${i.unit}` : null].filter(Boolean).join(" · ")}
            value={i.packName ? `${i.packName} of ${qty(i.packSize!)} ${i.unit}` : i.unit}
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/items/new")}>
            Keep track of an ingredient
          </Button>
          <Button variant="secondary" onClick={() => go("stock")}>
            Back to counting
          </Button>
        </Actions>
      </Body>
    </>
  );
}

export function LocationForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [name, setName] = useState("");
  const [was, setWas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return;
    api<StockView>("/kitchen/stock").then(
      (v) => {
        const l = v.locations.find((x) => x.id === id);
        if (!l) return setError("That location doesn't exist any more.");
        setName(l.name);
        setWas(l.name);
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (id) {
        await api(`/kitchen/stock/locations/${id}`, { method: "PATCH", body: { name } });
        go("stock/setup");
      } else {
        await api("/kitchen/stock/locations", { method: "POST", body: { name } });
        go("stock");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker="Stock" title={id ? was || "Location" : "New location"} />
      <Body>
        <form onSubmit={submit} noValidate>
          <TextField
            label="Name"
            value={name}
            onChange={setName}
            error={error}
            hint="For example Walk-in cooler, Freezer, Dry store or Bar"
            required
          />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : id ? "Save" : "Add location"}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? "stock/setup" : "stock")}>
              Cancel
            </Button>
          </Actions>
        </form>
        {id && was ? (
          <DeleteButton
            label="Stop using this place"
            confirm={`Yes, stop using ${was}`}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/stock/locations/${id}`, { method: "DELETE" });
              offerUndo(`Stopped using ${was}.`, out.batchId, `stock/locations/${id}`);
              go("stock/setup");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}

export function TrackForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [view, setView] = useState<StockView | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [ingredientId, setIngredientId] = useState("");
  const [unit, setUnit] = useState("each");
  const [min, setMin] = useState("");
  const [par, setPar] = useState("");
  const [step, setStep] = useState("1");
  const [packName, setPackName] = useState("");
  const [packSize, setPackSize] = useState("");
  const [where, setWhere] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setView(v);
        const item = id ? v.items.find((i) => i.id === id) : null;
        if (id && !item) return setErrors({ form: "This item isn't kept track of any more." });
        if (!item) return setWhere(v.locations[0] ? [v.locations[0].id] : []);
        setName(item.name);
        setIngredientId(item.ingredientId);
        setUnit(item.unit);
        setMin(item.minQty != null ? String(item.minQty) : "");
        setPar(item.parQty != null ? String(item.parQty) : "");
        setStep(String(item.step));
        setPackName(item.packName ?? "");
        setPackSize(item.packSize != null ? String(item.packSize) : "");
        const at = v.locations.filter((l) => l.id in item.levels).map((l) => l.id);
        setWhere(at.length === v.locations.length ? [] : at);
      },
      (e: Error) => setErrors({ form: e.message }),
    );
    if (!id) api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
  }, [id]);
  const tracked = new Set(view?.items.map((i) => i.ingredientId));
  async function submit(e: FormEvent) {
    e.preventDefault();
    const minQty = min.trim() ? parseNumber(min) : null;
    if (min.trim() && minQty == null) return setErrors({ minQty: "Enter a number, or leave it empty." });
    const parQty = par.trim() ? parseNumber(par) : null;
    if (par.trim() && parQty == null) return setErrors({ parQty: "Enter a number, or leave it empty." });
    const size = packSize.trim() ? parseNumber(packSize) : null;
    if (packSize.trim() && (size == null || size <= 0)) return setErrors({ packSize: "Enter how much one pack holds, like 6." });
    setBusy(true);
    try {
      const settings = {
        minQty,
        parQty,
        step: parseNumber(step) ?? 1,
        packName: packName.trim() || null,
        packSize: size,
        locationIds: where.length ? where : (view?.locations.map((l) => l.id) ?? []),
      };
      if (id) {
        await api(`/kitchen/stock/items/${id}`, { method: "PATCH", body: settings });
        go("stock/setup");
      } else {
        await api("/kitchen/stock/items", { method: "POST", body: { ingredientId, unit, ...settings } });
        go("stock");
      }
    } catch (err) {
      setErrors({
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker="Stock" title={id ? name || "Item" : "Keep track of an ingredient"} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          {id ? null : (
            <SelectField
              label="Ingredient"
              value={ingredientId}
              onChange={setIngredientId}
              error={errors.ingredientId}
              options={[
                { value: "", label: "Choose…" },
                ...ingredients.filter((i) => !tracked.has(i.id)).map((i) => ({ value: i.id, label: i.name })),
              ]}
            />
          )}
          <div className="fc-row">
            {id ? (
              <div className="fc-field">
                <span className="fc-field__label">Counted in</span>
                <strong className="fc-field__fixed">{unit}</strong>
                <span className="fc-field__hint">Fixed once counting starts</span>
              </div>
            ) : (
              <SelectField
                label="Counted in"
                value={unit}
                onChange={setUnit}
                error={errors.unit}
                options={UNITS.map((u) => ({ value: u, label: u }))}
              />
            )}
            <TextField label="Buttons change it by" value={step} onChange={setStep} inputMode="decimal" error={errors.step} />
          </div>
          <div className="fc-row">
            <TextField
              label="Bought in (optional)"
              value={packName}
              onChange={setPackName}
              error={errors.packName}
              hint="For example case, box or sack"
            />
            <TextField
              label={`${unit} in one`}
              value={packSize}
              onChange={setPackSize}
              inputMode="decimal"
              error={errors.packSize}
              hint="Lets you count 3 cases + 2"
            />
          </div>
          <TextField
            label="Minimum for the whole site (optional)"
            value={min}
            onChange={setMin}
            inputMode="decimal"
            error={errors.minQty}
            hint="Below this, the count turns red so you know to order"
          />
          <TextField
            label="Order up to (optional)"
            value={par}
            onChange={setPar}
            inputMode="decimal"
            error={errors.parQty}
            hint="Orders suggest enough to get back to this"
          />
          {view && view.locations.length > 1 ? (
            <>
              <h2 className="fc-h2">Kept in</h2>
              <MultiFilterChips
                label="Kept in"
                allLabel="Every location"
                value={where}
                onChange={setWhere}
                options={view.locations.map((l) => ({ value: l.id, label: l.name }))}
              />
              {errors.locationIds ? <Notice tone="error">{errors.locationIds}</Notice> : null}
            </>
          ) : null}
          <Actions>
            <Button type="submit" disabled={busy || !ingredientId}>
              {busy ? "Saving…" : id ? "Save" : "Start counting it"}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? "stock/setup" : "stock")}>
              Cancel
            </Button>
          </Actions>
        </form>
        {id && name ? (
          <DeleteButton
            label="Stop counting this"
            confirm={`Yes, stop counting ${name}`}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/stock/items/${id}`, { method: "DELETE" });
              offerUndo(`Stopped counting ${name}. Its counts are kept if you start again.`, out.batchId, `stock/items/${id}`);
              go("stock/setup");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}
