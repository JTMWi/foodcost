import { useEffect, useMemo, useState } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  FilterChips,
  inStockGroup,
  Notice,
  productName,
  ScreenHeader,
  StatusMark,
  Stepper,
  textsOf,
  unitShort,
  useStockGroup,
} from "@foodcost/ui";
import { BarcodeInput } from "@foodcost/ui/scanner";
import { inWalkOrder, type WalkMark } from "@foodcost/ui/walk-order";
import { GroupChips } from "../GroupChips.tsx";
import { api, ApiError, type Barcode, type StockItem, type StockView, type StocktakeView } from "../api.ts";
import type { Company } from "../App.tsx";
import { packsAndLoose, plural, qty, time } from "../format.ts";
import { addCount, cached, keep, useOffline, type PendingCount } from "../offline.ts";
import { cachedStock, keepStock } from "../site.ts";
import { SyncBar } from "./SyncBar.tsx";
import en from "../locales/en/stocktake.json";

const t = textsOf("inventory", en);

type Counted = { qty: number; packs: number | null; open?: number | null };
const key = (itemId: string, locationId: string) => `${itemId}|${locationId}`;
/** Leading zeros differ between EAN-13, UPC-A and hand scanners; compare without them. */
const core = (code: string) => code.trim().replace(/^0+/, "");

/**
 * Counting a stocktake, one location at a time in the order they are set up.
 * The expected amount is not shown on purpose: people count what is there,
 * not what the screen says should be there. Works without signal once the
 * stocktake was opened here: counts stay on the phone until they are sent.
 */
export function Stocktake({ id, company, go }: { id: string; company: Company; go: (path: string) => void }) {
  const [take, setTake] = useState<StocktakeView | null>(() => cached(company.id, `take.${id}`));
  // The places and items of the site this stocktake is for, which is not always the first one.
  const [stock, setStock] = useState<StockView | null>(() =>
    cachedStock(company.id, cached<StocktakeView>(company.id, `take.${id}`)?.siteId ?? ""),
  );
  const siteId = take?.siteId ?? "";
  const [group, setGroup] = useStockGroup("inventory");
  const [barcodes, setBarcodes] = useState<Barcode[]>(() => cached(company.id, "barcodes") ?? []);
  const [loc, setLoc] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const { queue, problems, lastSent } = useOffline();
  const [sent, setSent] = useState<PendingCount[]>([]);
  // The storage places on the site's kitchen plan, for counting in the order they are walked; nothing when there is no plan to read.
  const [plan, setPlan] = useState<WalkMark[]>([]);
  const [walk, setWalk] = useState(false);
  // The items of one place being put in the order they stand, before it is saved; null when not arranging.
  const [arranging, setArranging] = useState<string[] | null>(null);

  useEffect(() => {
    api<StocktakeView>(`/kitchen/stocktakes/${id}`).then(
      (got) => {
        setTake(got);
        keep(company.id, `take.${id}`, got);
      },
      (e: Error) => {
        if (!(e instanceof ApiError && e.status === 0)) setMessage({ tone: "error", text: e.message });
      },
    );
    api<Barcode[]>("/kitchen/barcodes").then(
      (b) => {
        const slim = b.map(({ code, ingredientId, ingredient }) => ({ code, ingredientId, ingredient }));
        setBarcodes(slim);
        keep(company.id, "barcodes", slim);
      },
      () => {},
    );
  }, [company.id, id]);
  useEffect(() => {
    if (!siteId) return;
    api<StockView>(`/kitchen/stock?site=${siteId}`).then(
      (v) => {
        setStock(v);
        keepStock(company.id, siteId, v);
      },
      () => {},
    );
  }, [company.id, siteId]);
  useEffect(() => {
    if (!siteId) return;
    api<{ marks: (WalkMark & { kind: string })[] }>(`/kitchen/floor?siteId=${encodeURIComponent(siteId)}&room=kitchen`).then(
      (p) => setPlan(p.marks.filter((m) => m.kind === "storage")),
      () => setPlan([]),
    );
  }, [siteId]);
  // A sent count leaves the phone's queue, so fetch the stocktake again to keep showing it as counted.
  useEffect(() => {
    if (lastSent == null) return;
    api<StocktakeView>(`/kitchen/stocktakes/${id}`).then(
      (got) => {
        setTake(got);
        keep(company.id, `take.${id}`, got);
      },
      () => {},
    );
  }, [lastSent, company.id, id]);

  // What has been counted in this stocktake: the server's counts, the ones still on this phone, and the ones
  // sent from this screen since the stocktake was last fetched. The latest count of each item and place wins.
  const counted = useMemo(() => {
    const m = new Map<string, Counted & { at: number }>();
    const put = (k: string, c: Counted & { at: number }) => {
      const was = m.get(k);
      if (!was || c.at >= was.at) m.set(k, c);
    };
    for (const c of take?.counts ?? []) put(key(c.itemId, c.locationId), { qty: c.qty, packs: c.packs, open: c.open ?? null, at: c.at });
    const refused = new Set(problems.map((p) => p.count.eventId));
    for (const c of [...sent, ...queue])
      if (c.stocktakeId === id && !refused.has(c.eventId)) {
        const item = stock?.items.find((i) => i.id === c.itemId);
        put(key(c.itemId, c.locationId), {
          qty: Math.round(((c.packs ?? 0) * (item?.packSize ?? 0) + (c.open ?? 0) * (item?.packSize ?? 0) + c.qty) * 10_000) / 10_000,
          packs: c.packs,
          open: c.open ?? null,
          at: c.at,
        });
      }
    return m;
  }, [take, queue, problems, sent, id, stock]);

  if (!stock || !take) {
    return (
      <Body>
        {message ? (
          <Notice tone="error" toast>
            {message.text}
          </Notice>
        ) : (
          <p>{take || stock ? t("stocktake.loading") : t("stocktake.openingTheStocktake")}</p>
        )}
      </Body>
    );
  }
  if (take.status !== "open") {
    return (
      <Body>
        <Notice>
          {t("stocktake.thisStocktakeIs")} {take.status === "finished" ? t("stocktake.finished") : t("stocktake.cancelled")}.
        </Notice>
        <Actions>
          <Button onClick={() => go(`take/${id}/review`)}>{t("stocktake.seeWhatChanged")}</Button>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("stocktake.back")}
          </Button>
        </Actions>
      </Body>
    );
  }

  // Walk order is offered when at least two of this site's places are on its kitchen plan.
  const onPlan = stock.locations.filter((l) => plan.some((m) => m.locationId === l.id));
  const canWalk = onPlan.length >= 2;
  const locations = walk && canWalk ? inWalkOrder(stock.locations, plan) : stock.locations;
  const here = loc && locations.some((l) => l.id === loc) ? loc : (locations[0]?.id ?? null);
  // Items placed on the shelf order come first, in that order; the rest follow as they were listed.
  const itemsAt = (l: string) =>
    stock.items
      .filter((i) => l in i.levels && inStockGroup(i.supply, group))
      .map((i, n) => ({ i, n }))
      .sort((a, b) => (a.i.shelf?.[l] ?? Infinity) - (b.i.shelf?.[l] ?? Infinity) || a.n - b.n)
      .map((x) => x.i);
  const done = (l: string) => itemsAt(l).filter((i) => counted.has(key(i.id, l))).length;
  const places = locations.reduce((sum, l) => sum + itemsAt(l.id).length, 0);
  const countedPlaces = locations.reduce((sum, l) => sum + done(l.id), 0);
  const index = locations.findIndex((l) => l.id === here);
  const next = locations[index + 1];
  const items = here ? itemsAt(here) : [];
  const location = locations[index];

  function startArranging() {
    setOpen(null);
    setArranging(items.map((i) => i.id));
  }
  function moveItem(at: number, by: number) {
    setArranging((order) => {
      if (!order || at + by < 0 || at + by >= order.length) return order;
      const next = [...order];
      [next[at], next[at + by]] = [next[at + by]!, next[at]!];
      return next;
    });
  }
  async function saveArranging() {
    if (!arranging || !here) return;
    try {
      await api(`/kitchen/stock/locations/${here}/shelf-order`, { method: "PUT", body: { itemIds: arranging } });
      const v = await api<StockView>(`/kitchen/stock?site=${siteId}`);
      setStock(v);
      keepStock(company.id, siteId, v);
      setArranging(null);
      setMessage({ tone: "info", text: t("stocktake.shelfOrderSaved", { place: location?.name ?? "" }) });
    } catch (e) {
      setMessage({
        tone: "error",
        text: e instanceof ApiError && e.status === 0 ? t("stocktake.shelfOrderNeedsSignal") : (e as Error).message,
      });
    }
  }

  function saved(item: StockItem, l: string) {
    // Straight on to the next item not counted yet in this location.
    const rest = itemsAt(l).filter((i) => i.id !== item.id && !counted.has(key(i.id, l)));
    setOpen(rest[0]?.id ?? null);
    setMessage(null);
  }

  function scanned(code: string) {
    const c = core(code);
    const hit = barcodes.find((b) => core(b.code) === c);
    const item = hit ? stock!.items.find((i) => i.ingredientId === hit.ingredientId) : undefined;
    if (!hit) return setMessage({ tone: "error", text: t("stocktake.noItemHasBarcodeLinkIt", { code, product: productName() }) });
    if (!item)
      return setMessage({
        tone: "error",
        text: t("stocktake.isnTCountedAtThisSite", { ingredient: hit.ingredient, product: productName() }),
      });
    const where = here && here in item.levels ? here : (Object.keys(item.levels).find((l) => locations.some((x) => x.id === l)) ?? here);
    setLoc(where);
    setOpen(item.id);
    setScanning(false);
    setMessage({
      tone: "info",
      text: where !== here ? t("stocktake.in", { name: item.name, place: locations.find((l) => l.id === where)?.name }) : item.name,
    });
  }

  return (
    <>
      <ScreenHeader
        kicker={t("stocktake.stocktakeSinceOfCounted", { startedAt: time(take.startedAt), countedPlaces, places })}
        title={location?.name ?? t("stocktake.stocktake")}
      />
      <Body>
        <SyncBar />
        <GroupChips value={group} onChange={setGroup} both={stock.items.some((i) => i.supply) && stock.items.some((i) => !i.supply)} />
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        {canWalk ? (
          <Button variant="secondary" onClick={() => setWalk((on) => !on)}>
            {walk ? t("stocktake.setUpOrder") : t("stocktake.walkOrder")}
          </Button>
        ) : null}
        {locations.length > 1 ? (
          <FilterChips
            label={t("stocktake.location")}
            value={here ?? ""}
            onChange={(v) => {
              setLoc(v);
              setOpen(null);
              setMessage(null);
            }}
            options={locations.map((l) => ({ value: l.id, label: `${l.name} ${done(l.id)}/${itemsAt(l.id).length}` }))}
          />
        ) : null}
        <div className="inv-scan">
          {scanning ? (
            <BarcodeInput label={t("stocktake.barcodeOnThePack")} onCode={scanned} autoFocus />
          ) : (
            <Button variant="secondary" onClick={() => setScanning(true)}>
              {t("stocktake.findByBarcode")}
            </Button>
          )}
        </div>
        {items.length === 0 ? <EmptyState>{t("stocktake.nothingIsCountedInThisLocation")}</EmptyState> : null}
        {arranging && here ? (
          <>
            <p className="fc-muted">{t("stocktake.shelfOrderExplain", { place: location?.name ?? "" })}</p>
            <ol className="inv-items">
              {arranging.map((itemId, at) => {
                const name = stock.items.find((x) => x.id === itemId)?.name ?? "";
                return (
                  <li key={itemId} className="inv-item">
                    <span className="fc-line inv-item__row">
                      <span className="fc-line__label">
                        <strong>{name}</strong>
                      </span>
                      <Button variant="secondary" disabled={at === 0} onClick={() => moveItem(at, -1)}>
                        {t("stocktake.moveUp", { name })}
                      </Button>
                      <Button variant="secondary" disabled={at === arranging.length - 1} onClick={() => moveItem(at, 1)}>
                        {t("stocktake.moveDown", { name })}
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ol>
            <Actions>
              <Button onClick={() => void saveArranging()}>{t("stocktake.saveShelfOrder")}</Button>
              <Button variant="secondary" onClick={() => setArranging(null)}>
                {t("stocktake.cancelShelfOrder")}
              </Button>
            </Actions>
          </>
        ) : null}
        {!arranging && items.length > 1 ? (
          <Button variant="secondary" onClick={startArranging}>
            {t("stocktake.setShelfOrder", { place: location?.name ?? "" })}
          </Button>
        ) : null}
        <ul className="inv-items" hidden={!!arranging}>
          {items.map((item) => {
            const c = here ? counted.get(key(item.id, here)) : undefined;
            const isOpen = open === item.id;
            return (
              <li key={item.id} className={isOpen ? "inv-item inv-item--open" : "inv-item"}>
                {/* Same layout as Line, in a button: tap the row to count it. */}
                <button
                  type="button"
                  className="fc-line inv-item__row"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : item.id)}
                >
                  <StatusMark status={c ? "good" : "attention"} />
                  <span className="fc-line__label">
                    <strong>{item.name}</strong>
                    <span className="fc-line__sub">{c ? t("stocktake.counted") : t("stocktake.notCountedYet")}</span>
                  </span>
                  <span className="fc-line__leader" aria-hidden="true" />
                  <span className="fc-line__value">
                    {c
                      ? c.open != null
                        ? t("stocktake.aboutAmount", { amount: packsAndLoose(c.qty, item.unit, item.packName, item.packSize) })
                        : packsAndLoose(c.qty, item.unit, item.packName, item.packSize)
                      : t("stocktake.count")}
                  </span>
                </button>
                {isOpen && here ? (
                  <CountPanel
                    key={`${item.id}:${here}`}
                    item={item}
                    start={c}
                    onSave={(packs, loose, openShare) => {
                      const made = addCount({
                        itemId: item.id,
                        locationId: here,
                        packs,
                        qty: loose,
                        open: openShare,
                        stocktakeId: id,
                        label: t("stocktake.in2", { name: item.name, value: location?.name ?? "" }),
                      });
                      setSent((all) => [...all, made]);
                      saved(item, here);
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
        <Actions>
          {next ? (
            <Button
              variant={here && done(here) === items.length ? "primary" : "secondary"}
              onClick={() => {
                setLoc(next.id);
                setOpen(null);
                window.scrollTo(0, 0);
              }}
            >
              {t("stocktake.next", { name: next.name })}
            </Button>
          ) : null}
          <Button variant={next ? "secondary" : "primary"} onClick={() => go(`take/${id}/review`)}>
            {t("stocktake.reviewAndFinish")}
          </Button>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("stocktake.pauseCarryOnLater")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** The shares of an open pack to choose from, by eye: eighths and quarters are as close as anyone can tell. */
const OPEN_SHARES: [
  number,
  (
    | "stocktake.shareEighth"
    | "stocktake.shareQuarter"
    | "stocktake.shareHalf"
    | "stocktake.shareThreeQuarters"
    | "stocktake.shareSevenEighths"
  ),
][] = [
  [0.125, "stocktake.shareEighth"],
  [0.25, "stocktake.shareQuarter"],
  [0.5, "stocktake.shareHalf"],
  [0.75, "stocktake.shareThreeQuarters"],
  [0.875, "stocktake.shareSevenEighths"],
];

/** Packs and loose units for one item in one place. Starts empty: count what you see. */
function CountPanel({
  item,
  start,
  onSave,
}: {
  item: StockItem;
  start?: Counted | undefined;
  onSave: (packs: number | null, loose: number, open: number | null) => void;
}) {
  const hasPacks = !!(item.packName && item.packSize);
  const startPacks = hasPacks ? (start?.packs ?? 0) : 0;
  const [packs, setPacks] = useState(startPacks);
  // An open pack counted by eye: what share of one pack is left. While one is chosen the loose amount is not asked.
  const [openShare, setOpenShare] = useState<number | null>(hasPacks ? (start?.open ?? null) : null);
  const [loose, setLoose] = useState(
    start && start.open == null ? Math.round((start.qty - startPacks * (item.packSize ?? 0)) * 1000) / 1000 : 0,
  );
  const total =
    Math.round((packs * (item.packSize ?? 0) + (openShare ?? 0) * (item.packSize ?? 0) + (openShare == null ? loose : 0)) * 1000) / 1000;
  return (
    <div className="inv-panel">
      {hasPacks ? (
        <div className="inv-panel__row">
          <span>
            {plural(item.packName!)}{" "}
            <span className="fc-muted">{t("stocktake.of", { packSize: qty(item.packSize!), unit: unitShort(item.unit) })}</span>
          </span>
          <Stepper
            label={`${item.name}, ${plural(item.packName!)}`}
            value={packs}
            step={1}
            onChange={(v) => setPacks(Math.round(v))}
            format={qty}
          />
        </div>
      ) : null}
      {openShare == null ? (
        <div className="inv-panel__row">
          <span>{hasPacks ? t("stocktake.loose", { unit: unitShort(item.unit) }) : unitShort(item.unit)}</span>
          <Stepper
            label={`${item.name}, ${hasPacks ? t("stocktake.loose", { unit: unitShort(item.unit) }) : unitShort(item.unit)}`}
            value={loose}
            step={item.step}
            onChange={setLoose}
            format={qty}
          />
        </div>
      ) : null}
      {hasPacks ? (
        <div className="fc-chips" role="group" aria-label={t("stocktake.openHowFull", { pack: item.packName! })}>
          <span className="fc-muted">{t("stocktake.openHowFull", { pack: item.packName! })}</span>
          <button type="button" className="fc-chip" aria-pressed={openShare == null} onClick={() => setOpenShare(null)}>
            {t("stocktake.noneOpen")}
          </button>
          {OPEN_SHARES.map(([share, key]) => (
            <button type="button" key={share} className="fc-chip" aria-pressed={openShare === share} onClick={() => setOpenShare(share)}>
              {t(key)}
            </button>
          ))}
        </div>
      ) : null}
      {hasPacks ? (
        <p className="fc-muted">
          {t(openShare == null ? "stocktake.inAll" : "stocktake.inAllAbout", { total: qty(total), unit: unitShort(item.unit) })}
        </p>
      ) : null}
      <Button onClick={() => onSave(hasPacks ? packs : null, openShare == null ? loose : 0, openShare)}>{t("stocktake.saveCount")}</Button>
    </div>
  );
}
