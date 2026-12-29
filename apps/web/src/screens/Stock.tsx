import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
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
import { api, ApiError, countsStock, booksOrders, seesOrders, setsUpStock } from "../api.ts";
import { useAtTill } from "../at-till.ts";
import { parseNumber, qty, unitOptions } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import en from "../locales/en/stock.json";

const StockMap = lazy(() => import("./StockMap.tsx"));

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
    /** One glass or measure in `unit` and what is lost to foam and dregs (bar), when set. */
    servingSize?: number | null;
    lossPercent?: number | null;
    levels: Record<string, number>;
    total: number;
    low: boolean;
    /** The recipe it is made from, for what the kitchen makes itself. */
    recipeId?: string | null;
    /** Made here: the whole servings the total still is (rounded down), and how much one serving is in `unit`. */
    servings?: number | null;
    servingQty?: number | null;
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
  const atTill = useAtTill();
  const [view, setView] = useState<StockView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [where, setWhere] = useState<string[]>(savedLocations);
  const [filter, setFilter] = useState<"all" | "low">("all");
  const [group, setGroup] = useStockGroup("stock");
  const [inventory, setInventory] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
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
      // Whole servings left follow the new total, rounded down like the server does.
      const servings = i.servingQty ? Math.max(0, Math.floor(total / i.servingQty + 1e-6)) : i.servings;
      return { ...i, levels, total, low: i.minQty != null && total < i.minQty, ...(i.servings === undefined ? {} : { servings }) };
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

  if (!view)
    return (
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("stock.loading")}</p>
        )}
      </Body>
    );
  const setup = setsUpStock(role);
  const shownLocations = view.locations.filter((l) => where.length === 0 || where.includes(l.id));
  const one = shownLocations.length === 1 && view.locations.length > 1 ? shownLocations[0]! : null;
  // Only the next useful step is filled; no inactive button is black (John, 29 Dec).
  const main =
    setup && !view.locations.length
      ? "location"
      : setup && !view.items.length
        ? "item"
        : inventory
          ? "count"
          : countsStock(role)
            ? "used"
            : "";
  const lowCount = view.items.filter((i) => i.low).length;
  const rows = shownLocations.flatMap((l) =>
    view.items
      .filter((i) => l.id in i.levels && inStockGroup(!!i.supply, group) && (filter === "all" || i.low))
      .map((i) => ({ item: i, location: l })),
  );
  rows.sort((a, b) => a.item.name.localeCompare(b.item.name) || a.location.name.localeCompare(b.location.name));

  return (
    <>
      <ScreenHeader
        kicker={t("stock.countingNow", { name: view.site.name })}
        title={one ? one.name : t("stock.stock")}
        actionMenu={
          <>
            {inventory ? (
              <ButtonLink href="/inventory/" variant={main === "count" ? "primary" : "secondary"}>
                {t("stock.takeStock")}
              </ButtonLink>
            ) : null}
            {view.items.length && countsStock(role) ? (
              <Button variant={main === "used" ? "primary" : "secondary"} onClick={() => go("stock/used")}>
                {t("stock.takeStockOff")}
              </Button>
            ) : null}
            {booksOrders(role) && !atTill.all ? (
              <Button variant="secondary" onClick={() => go("stock/orders/new")}>
                {t("stock.bookOrder")}
              </Button>
            ) : null}
            {seesOrders(role) ? (
              <Button variant="secondary" onClick={() => go("stock/orders")}>
                {t("stock.orderHistory")}
              </Button>
            ) : null}
            {countsStock(role) ? (
              <Button variant="secondary" onClick={() => go("stock/scan")}>
                {t("stock.scanABarcode")}
              </Button>
            ) : null}
            {setup && view.locations.length ? (
              <Button variant={main === "item" ? "primary" : "secondary"} onClick={() => go("stock/items/new")}>
                {t("stock.keepTrackOfAnIngredient")}
              </Button>
            ) : null}
            {setup ? (
              <Button variant={main === "location" ? "primary" : "secondary"} onClick={() => go("stock/locations/new")}>
                {t("stock.addALocation")}
              </Button>
            ) : null}
          </>
        }
      />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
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
            <Button variant="secondary" onClick={() => setMapOpen((on) => !on)}>
              {mapOpen ? t("stock.hideThePlan") : t("stock.whereIsIt")}
            </Button>
            {mapOpen ? (
              <Suspense fallback={null}>
                <StockMap siteId={view.site.id} places={shownLocations} />
              </Suspense>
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
                label={
                  setup ? (
                    <a
                      className="fc-namelink"
                      href={`#stock/items/${item.id}/count`}
                      aria-label={t("stock.editItem", { name: item.name })}
                      onClick={(e) => {
                        e.preventDefault();
                        go(`stock/items/${item.id}/count`);
                      }}
                    >
                      <strong>{item.name}</strong>
                    </a>
                  ) : (
                    <strong>{item.name}</strong>
                  )
                }
                sub={
                  <>
                    {item.low ? (
                      <span className="fc-delta--bad">
                        {t("stock.belowOrderNow", { minQty: qty(item.minQty!), unit: unitShort(item.unit) })}
                      </span>
                    ) : item.minQty != null ? (
                      t("stock.keep", { unit: unitShort(item.unit), minQty: qty(item.minQty) })
                    ) : (
                      unitShort(item.unit)
                    )}
                    {item.servings != null ? (
                      <span className="fc-block">
                        {t("stock.servingsLeft", { count: item.servings, total: qty(item.total), unit: unitShort(item.unit) })}
                      </span>
                    ) : null}
                    {one ? null : (
                      <span className="fc-block">
                        {Object.keys(item.levels).length > 1
                          ? t("stock.inAll", { place: location.name, total: qty(item.total) })
                          : location.name}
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
  if (!view)
    return (
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("stock.loading")}</p>
        )}
      </Body>
    );
  const where = (i: StockView["items"][number]) =>
    view.locations
      .filter((l) => l.id in i.levels)
      .map((l) => l.name)
      .join(", ");
  return (
    <>
      <ScreenHeader
        kicker={view.site.name}
        title={t("stock.placesAndItems")}
        actionMenu={
          <>
            <Button variant={view.locations.length ? "secondary" : "primary"} onClick={() => go("stock/locations/new")}>
              {t("stock.addALocation")}
            </Button>
            <Button variant={view.locations.length && !view.items.length ? "primary" : "secondary"} onClick={() => go("stock/items/new")}>
              {t("stock.keepTrackOfAnIngredient")}
            </Button>
          </>
        }
      />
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
      </Body>
    </>
  );
}

/** Stock > Change places and items > a place: the items counted there, each opening its form, and a pen for the place itself. */
export function LocationItems({ id, go }: { id: string; go: (path: string) => void }) {
  const [view, setView] = useState<StockView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<StockView>("/kitchen/stock").then(setView, (e: Error) => setError(e.message));
  }, []);
  if (!view)
    return (
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("stock.loading")}</p>
        )}
      </Body>
    );
  const place = view.locations.find((l) => l.id === id);
  if (!place)
    return (
      <Body>
        <Notice tone="error">{t("stock.thatLocationDoesnTExistAny")}</Notice>
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/setup")}>
            {t("stock.backToPlacesAndItems")}
          </Button>
        </Actions>
      </Body>
    );
  const items = view.items.filter((i) => id in i.levels).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <ScreenHeader
        kicker={t("stock.place")}
        title={place.name}
        action={
          <a
            className="fc-iconlink"
            href={`#stock/locations/${id}/edit`}
            aria-label={t("stock.editPlace")}
            onClick={(e) => {
              e.preventDefault();
              go(`stock/locations/${id}/edit`);
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 20h9" strokeLinecap="round" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" strokeLinejoin="round" />
            </svg>
          </a>
        }
      />
      <Body>
        {items.length === 0 ? <p>{t("stock.nothingIsKeptTrackOfHereYet")}</p> : null}
        {items.map((i) => (
          <LinkLine
            key={i.id}
            href={`#stock/items/${i.id}/in-${id}`}
            onOpen={() => go(`stock/items/${i.id}/in-${id}`)}
            label={i.name}
            sub={i.minQty != null ? t("stock.keepAtLeast", { minQty: qty(i.minQty), unit: unitShort(i.unit) }) : undefined}
            value={`${qty(i.levels[id]!)} ${unitShort(i.unit)}`}
            status={i.low ? "bad" : undefined}
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("stock/items/new")}>
            {t("stock.keepTrackOfAnIngredient")}
          </Button>
          <Button variant="secondary" onClick={() => go("stock/setup")}>
            {t("stock.backToPlacesAndItems")}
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
        go(`stock/locations/${id}`);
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
            <Button variant="secondary" onClick={() => go(id ? `stock/locations/${id}` : "stock")}>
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

/** `back` is where saving, cancelling and stopping go: the count list when the item was opened from it, else the setup list. */
export function TrackForm({ id, go, back = "stock/setup" }: { id: string | null; go: (path: string) => void; back?: string }) {
  // The stock is loaded before the form is drawn, so an item can't be saved empty over the real one (hardening plan 2.2).
  const record = useRecord(async () => {
    const view = await api<StockView>("/kitchen/stock");
    if (id && !view.items.some((i) => i.id === id)) throw new Error(t("stock.thisItemIsnTKeptTrack"));
    return view;
  }, id ?? "new");
  return <RecordGate record={record}>{(view) => <TrackFormBody id={id} go={go} back={back} view={view!} />}</RecordGate>;
}

function TrackFormBody({ id, go, back, view }: { id: string | null; go: (path: string) => void; back: string; view: StockView }) {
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
  const [servingSize, setServingSize] = useState(item?.servingSize != null ? String(item.servingSize) : "");
  const [lossPercent, setLossPercent] = useState(item?.lossPercent != null ? String(item.lossPercent) : "");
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
    const glass = servingSize.trim() ? parseNumber(servingSize) : null;
    if (servingSize.trim() && (glass == null || glass <= 0)) return setErrors({ servingSize: t("stock.enterTheSizeOfAGlass") });
    const loss = lossPercent.trim() ? parseNumber(lossPercent) : null;
    if (lossPercent.trim() && (loss == null || loss < 0 || loss > 50)) return setErrors({ lossPercent: t("stock.enterWhatIsLost") });
    setBusy(true);
    try {
      const settings = {
        minQty,
        parQty,
        step: parseNumber(step) ?? 1,
        packName: packName.trim() || null,
        packSize: size,
        servingSize: glass,
        lossPercent: loss,
        locationIds: where.length ? where : (view?.locations.map((l) => l.id) ?? []),
      };
      if (id) {
        await api(`/kitchen/stock/items/${id}`, { method: "PATCH", body: settings });
        go(back);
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
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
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
          </div>
          <details className="fc-details" open={!!errors.step}>
            <summary>{t("stock.moreOptions")}</summary>
            <TextField
              label={t("stock.plusAndMinusMoveItBy")}
              value={step}
              onChange={setStep}
              inputMode="decimal"
              error={errors.step}
              hint={t("stock.plusAndMinusHint")}
            />
          </details>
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
          <div className="fc-row">
            <TextField
              label={t("stock.glassHolds", { unit: unitShort(unit) })}
              value={servingSize}
              onChange={setServingSize}
              inputMode="decimal"
              error={errors.servingSize}
              hint={t("stock.glassHint")}
            />
            <TextField
              label={t("stock.lostToFoam")}
              value={lossPercent}
              onChange={setLossPercent}
              inputMode="decimal"
              error={errors.lossPercent}
              hint={t("stock.lostHint")}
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
            <Button variant="secondary" onClick={() => go(id ? back : "stock")}>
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
              go(back);
            }}
          />
        ) : null}
      </Body>
    </>
  );
}
