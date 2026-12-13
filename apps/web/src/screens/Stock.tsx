import { useEffect, useRef, useState, type FormEvent } from "react";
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
  RecordGate,
  ScreenHeader,
  SelectField,
  Stepper,
  StockGroupChips,
  TextField,
  inStockGroup,
  textsOf,
  useRecord,
  unitShort,
  useStockGroup,
} from "@foodcost/ui";
import { api, ApiError, countsStock, setsUpStock } from "../api.ts";
import { parseNumber, qty, unitOptions } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import en from "../locales/en/stock.json";

const t = textsOf("web", en);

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
    /** The recipe it is made from, for what the kitchen makes itself. */
    recipeId?: string | null;
    /** Cleaning products, packaging and the like rather than food. */
    supply?: boolean;
  }[];
}

/** A recipe that can be kept in stock: it says how much it makes. */
interface MadeHere {
  id: string;
  name: string;
  yield: { qty: number; unit: string } | null;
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
  const [group, setGroup] = useStockGroup("stock");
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
        confirmed.current.clear();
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

  // Taps on a stepper are sent one after the other for the same item and place, so the last tap is the last one saved.
  // When a save fails, that cell goes back to the last amount the server confirmed and the taps queued behind it are dropped;
  // other items are left as they are.
  const confirmed = useRef(new Map<string, number>());
  const queue = useRef(new Map<string, Promise<void>>());
  const failures = useRef(new Map<string, number>());
  const withLevel = (v: StockView, itemId: string, locationId: string, q: number): StockView => ({
    ...v,
    items: v.items.map((i) => {
      if (i.id !== itemId) return i;
      const levels = { ...i.levels, [locationId]: q };
      const total = Math.round(Object.values(levels).reduce((sum, x) => sum + x, 0) * 10_000) / 10_000;
      return { ...i, levels, total, low: i.minQty != null && total < i.minQty };
    }),
  });

  function count(itemId: string, locationId: string, value: number) {
    if (!view) return;
    const key = `${itemId}|${locationId}`;
    if (!confirmed.current.has(key)) confirmed.current.set(key, view.items.find((i) => i.id === itemId)?.levels[locationId] ?? 0);
    const round = failures.current.get(key) ?? 0;
    setView((v) => (v ? withLevel(v, itemId, locationId, value) : v));
    setError(null);
    const send = async () => {
      if ((failures.current.get(key) ?? 0) !== round) return;
      try {
        await api("/kitchen/stock/count", { method: "PUT", body: { itemId, locationId, qty: value } });
        confirmed.current.set(key, value);
      } catch (e) {
        failures.current.set(key, round + 1);
        setView((v) => (v ? withLevel(v, itemId, locationId, confirmed.current.get(key) ?? 0) : v));
        setError(t("stock.theCountWasNotSavedTry", { value: e instanceof Error ? e.message : t("stock.couldnTSaveTheCount") }));
      }
    };
    queue.current.set(key, (queue.current.get(key) ?? Promise.resolve()).then(send));
  }

  if (!view) return <Body>{error ? <Notice tone="error">{error}</Notice> : <p>{t("stock.loading")}</p>}</Body>;
  const setup = setsUpStock(role);
  const shownLocations = view.locations.filter((l) => where.length === 0 || where.includes(l.id));
  const one = shownLocations.length === 1 && view.locations.length > 1 ? shownLocations[0]! : null;
  const lowCount = view.items.filter((i) => i.low).length;
  const rows = shownLocations.flatMap((l) =>
    view.items
      .filter((i) => l.id in i.levels && inStockGroup(!!i.supply, group) && (filter === "all" || i.low))
      .map((i) => ({ item: i, location: l })),
  );
  rows.sort((a, b) => a.item.name.localeCompare(b.item.name) || a.location.name.localeCompare(b.location.name));

  return (
    <>
      <ScreenHeader kicker={t("stock.countingNow", { name: view.site.name })} title={one ? one.name : t("stock.stock")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {view.locations.length === 0 ? (
          <p>{setup ? t("stock.addThePlacesWhereYouKeep") : t("stock.nobodyHasSetUpStockLocations")}</p>
        ) : (
          <>
            {view.locations.length > 1 ? (
              <MultiFilterChips
                label={t("stock.locations")}
                allLabel={t("stock.allLocations")}
                value={where}
                onChange={pick}
                options={view.locations.map((l) => ({ value: l.id, label: l.name }))}
              />
            ) : null}
            <StockGroupChips
              words={{
                label: t("stock.kindOfItems"),
                all: t("stock.everything"),
                food: t("stock.stockFood"),
                nonfood: t("stock.inventoryNonFood"),
              }}
              value={group}
              onChange={setGroup}
              both={view.items.some((i) => i.supply) && view.items.some((i) => !i.supply)}
            />
            {lowCount ? (
              <FilterChips
                label={t("stock.show")}
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: t("stock.everything") },
                  { value: "low", label: t("stock.belowMinimum", { lowCount }) },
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
                        {t("stock.belowOrderNow", { minQty: qty(item.minQty!), unit: unitShort(item.unit) })}
                      </span>
                    ) : (
                      `${unitShort(item.unit)}${item.minQty != null ? t("stock.keep", { minQty: qty(item.minQty) }) : ""}`
                    )}
                    {one ? null : (
                      <span className="fc-block">
                        {location.name}
                        {Object.keys(item.levels).length > 1 ? t("stock.inAll", { total: qty(item.total) }) : ""}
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
              <p>{view.items.length === 0 ? t("stock.noIngredientsAreKeptTrackOf") : t("stock.nothingHereWithThisFilter")}</p>
            ) : null}
          </>
        )}
        <Actions>
          {inventory ? (
            <ButtonLink href="/inventory/" variant="primary">
              {t("stock.stocktakeInTheInventoryApp")}
            </ButtonLink>
          ) : null}
          {view.items.length && countsStock(role) ? (
            <Button variant={inventory ? "secondary" : "primary"} onClick={() => go("stock/used")}>
              {t("stock.takeStockOff")}
            </Button>
          ) : null}
          {countsStock(role) ? (
            <Button variant="secondary" onClick={() => go("stock/scan")}>
              {t("stock.scanABarcode")}
            </Button>
          ) : null}
          {setup && view.locations.length ? (
            <Button variant={view.items.length ? "secondary" : "primary"} onClick={() => go("stock/items/new")}>
              {t("stock.keepTrackOfAnIngredient")}
            </Button>
          ) : null}
          {setup ? (
            <Button variant={view.locations.length ? "secondary" : "primary"} onClick={() => go("stock/locations/new")}>
              {t("stock.addALocation")}
            </Button>
          ) : null}
          {setup && view.locations.length ? (
            <Button variant="secondary" onClick={() => go("stock/setup")}>
              {t("stock.changePlacesAndItems")}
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
  if (!view) return <Body>{error ? <Notice tone="error">{error}</Notice> : <p>{t("stock.loading")}</p>}</Body>;
  const where = (i: StockView["items"][number]) =>
    view.locations
      .filter((l) => l.id in i.levels)
      .map((l) => l.name)
      .join(", ");
  return (
    <>
      <ScreenHeader kicker={view.site.name} title={t("stock.placesAndItems")} />
      <Body>
        <h2 className="fc-h2">{t("stock.places")}</h2>
        {view.locations.map((l) => (
          <LinkLine
            key={l.id}
            href={`#stock/locations/${l.id}`}
            onOpen={() => go(`stock/locations/${l.id}`)}
            label={l.name}
            value={t("stock.items", { length: view.items.filter((i) => l.id in i.levels).length })}
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/locations/new")}>
            {t("stock.addALocation")}
          </Button>
        </Actions>
        <h2 className="fc-h2">{t("stock.itemsYouCount")}</h2>
        {view.items.length === 0 ? <p>{t("stock.noIngredientsAreKeptTrackOf")}</p> : null}
        {view.items.map((i) => (
          <LinkLine
            key={i.id}
            href={`#stock/items/${i.id}`}
            onOpen={() => go(`stock/items/${i.id}`)}
            label={i.name}
            sub={[where(i), i.minQty != null ? `keep ${qty(i.minQty)} ${unitShort(i.unit)}` : null].filter(Boolean).join(" · ")}
            value={
              i.packName ? t("stock.of", { packName: i.packName, packSize: qty(i.packSize!), unit: unitShort(i.unit) }) : unitShort(i.unit)
            }
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/items/new")}>
            {t("stock.keepTrackOfAnIngredient")}
          </Button>
          <Button variant="secondary" onClick={() => go("stock")}>
            {t("stock.backToCounting")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

export function LocationForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  // The place is loaded before the form is drawn, so it can't be saved empty over the real one (hardening plan 2.2).
  const record = useRecord(
    id
      ? async () => {
          const l = (await api<StockView>("/kitchen/stock")).locations.find((x) => x.id === id);
          if (!l) throw new Error(t("stock.thatLocationDoesnTExistAny"));
          return l;
        }
      : null,
    id ?? "new",
  );
  return <RecordGate record={record}>{(l) => <LocationFormBody id={id} go={go} was={l?.name ?? ""} />}</RecordGate>;
}

function LocationFormBody({ id, go, was }: { id: string | null; go: (path: string) => void; was: string }) {
  const [name, setName] = useState(was);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
      setError(err instanceof Error ? err.message : t("stock.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("stock.stock")} title={id ? was || t("stock.location") : t("stock.newLocation")} />
      <Body>
        <form onSubmit={submit} noValidate>
          <TextField
            label={t("stock.name")}
            value={name}
            onChange={setName}
            error={error}
            hint={t("stock.forExampleWalkInCoolerFreezer")}
            required
          />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("stock.saving") : id ? t("stock.save") : t("stock.addLocation")}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? "stock/setup" : "stock")}>
              {t("stock.cancel")}
            </Button>
          </Actions>
        </form>
        {id && was ? (
          <DeleteButton
            label={t("stock.stopUsingThisPlace")}
            confirm={t("stock.yesStopUsing", { was })}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/stock/locations/${id}`, { method: "DELETE" });
              offerUndo(t("stock.stoppedUsing", { was }), out.batchId, `stock/locations/${id}`);
              go("stock/setup");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}

export function TrackForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  // The stock is loaded before the form is drawn, so an item can't be saved empty over the real one (hardening plan 2.2).
  const record = useRecord(async () => {
    const view = await api<StockView>("/kitchen/stock");
    if (id && !view.items.some((i) => i.id === id)) throw new Error(t("stock.thisItemIsnTKeptTrack"));
    return view;
  }, id ?? "new");
  return <RecordGate record={record}>{(view) => <TrackFormBody id={id} go={go} view={view!} />}</RecordGate>;
}

function TrackFormBody({ id, go, view }: { id: string | null; go: (path: string) => void; view: StockView }) {
  const item = id ? (view.items.find((i) => i.id === id) ?? null) : null;
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  // Recipes that say how much they make can be kept in stock too: what the kitchen makes itself.
  const [recipes, setRecipes] = useState<MadeHere[]>([]);
  // An ingredient id, or "r:" and a recipe id.
  const [ingredientId, setIngredientId] = useState(item?.ingredientId ?? "");
  const [unit, setUnit] = useState(item?.unit ?? "each");
  const [min, setMin] = useState(item?.minQty != null ? String(item.minQty) : "");
  const [par, setPar] = useState(item?.parQty != null ? String(item.parQty) : "");
  const [step, setStep] = useState(item ? String(item.step) : "1");
  const [packName, setPackName] = useState(item?.packName ?? "");
  const [packSize, setPackSize] = useState(item?.packSize != null ? String(item.packSize) : "");
  const [where, setWhere] = useState<string[]>(() => {
    if (!item) return view.locations[0] ? [view.locations[0].id] : [];
    const at = view.locations.filter((l) => l.id in item.levels).map((l) => l.id);
    return at.length === view.locations.length ? [] : at;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [name] = useState(item?.name ?? "");
  useEffect(() => {
    if (!id) {
      api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
      api<MadeHere[]>("/kitchen/recipes").then(
        (list) => setRecipes(list.filter((r) => r.yield)),
        () => {},
      );
    }
  }, [id]);
  const tracked = new Set(view.items.flatMap((i) => [i.ingredientId, ...(i.recipeId ? [`r:${i.recipeId}`] : [])]));
  function choose(value: string) {
    setIngredientId(value);
    // Its stock is counted in what the recipe says it makes.
    const made = value.startsWith("r:") ? recipes.find((r) => r.id === value.slice(2))?.yield : null;
    if (made) setUnit(made.unit);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const minQty = min.trim() ? parseNumber(min) : null;
    if (min.trim() && minQty == null) return setErrors({ minQty: t("stock.enterANumberOrLeaveIt") });
    const parQty = par.trim() ? parseNumber(par) : null;
    if (par.trim() && parQty == null) return setErrors({ parQty: t("stock.enterANumberOrLeaveIt") });
    const size = packSize.trim() ? parseNumber(packSize) : null;
    if (packSize.trim() && (size == null || size <= 0)) return setErrors({ packSize: t("stock.enterHowMuchOnePackHolds") });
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
        const what = ingredientId.startsWith("r:") ? { recipeId: ingredientId.slice(2) } : { ingredientId };
        await api("/kitchen/stock/items", { method: "POST", body: { ...what, unit, ...settings } });
        go("stock");
      }
    } catch (err) {
      const field = err instanceof ApiError && err.field ? err.field : "form";
      setErrors({ [field === "recipeId" ? "ingredientId" : field]: err instanceof Error ? err.message : t("stock.somethingWentWrong") });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("stock.stock")} title={id ? name || t("stock.item") : t("stock.keepTrackOfAnIngredient")} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          {id ? null : (
            <SelectField
              label={t("stock.ingredient")}
              value={ingredientId}
              onChange={choose}
              error={errors.ingredientId}
              options={[
                { value: "", label: t("stock.choose") },
                ...ingredients.filter((i) => !tracked.has(i.id)).map((i) => ({ value: i.id, label: i.name })),
                ...recipes
                  .filter((r) => !tracked.has(`r:${r.id}`))
                  .map((r) => ({ value: `r:${r.id}`, label: t("stock.madeHere", { name: r.name }) })),
              ]}
            />
          )}
          {id ? null : <p className="fc-muted">{t("stock.recipesThatSayHowMuch")}</p>}
          <div className="fc-row">
            {id ? (
              <div className="fc-field">
                <span className="fc-field__label">{t("stock.countedIn")}</span>
                <strong className="fc-field__fixed">{unitShort(unit)}</strong>
                <span className="fc-field__hint">{t("stock.fixedOnceCountingStarts")}</span>
              </div>
            ) : (
              <SelectField label={t("stock.countedIn")} value={unit} onChange={setUnit} error={errors.unit} options={unitOptions()} />
            )}
            <TextField label={t("stock.buttonsChangeItBy")} value={step} onChange={setStep} inputMode="decimal" error={errors.step} />
          </div>
          <div className="fc-row">
            <TextField
              label={t("stock.boughtInOptional")}
              value={packName}
              onChange={setPackName}
              error={errors.packName}
              hint={t("stock.forExampleCaseBoxOrSack")}
            />
            <TextField
              label={t("stock.inOne", { unit: unitShort(unit) })}
              value={packSize}
              onChange={setPackSize}
              inputMode="decimal"
              error={errors.packSize}
              hint={t("stock.letsYouCount3Cases2")}
            />
          </div>
          <TextField
            label={t("stock.minimumForTheWholeSiteOptional")}
            value={min}
            onChange={setMin}
            inputMode="decimal"
            error={errors.minQty}
            hint={t("stock.belowThisTheCountTurnsRed")}
          />
          <TextField
            label={t("stock.orderUpToOptional")}
            value={par}
            onChange={setPar}
            inputMode="decimal"
            error={errors.parQty}
            hint={t("stock.ordersSuggestEnoughToGetBack")}
          />
          {view && view.locations.length > 1 ? (
            <>
              <h2 className="fc-h2">{t("stock.keptIn")}</h2>
              <MultiFilterChips
                label={t("stock.keptIn")}
                allLabel={t("stock.everyLocation")}
                value={where}
                onChange={setWhere}
                options={view.locations.map((l) => ({ value: l.id, label: l.name }))}
              />
              {errors.locationIds ? <Notice tone="error">{errors.locationIds}</Notice> : null}
            </>
          ) : null}
          <Actions>
            <Button type="submit" disabled={busy || !ingredientId}>
              {busy ? t("stock.saving") : id ? t("stock.save") : t("stock.startCountingIt")}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? "stock/setup" : "stock")}>
              {t("stock.cancel")}
            </Button>
          </Actions>
        </form>
        {id && name ? (
          <DeleteButton
            label={t("stock.stopCountingThis")}
            confirm={t("stock.yesStopCounting", { name })}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/stock/items/${id}`, { method: "DELETE" });
              offerUndo(t("stock.stoppedCountingItsCountsAreKept", { name }), out.batchId, `stock/items/${id}`);
              go("stock/setup");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}
