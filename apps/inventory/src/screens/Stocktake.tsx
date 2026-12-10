import { useEffect, useMemo, useState } from "react";
import { Actions, Body, Button, FilterChips, Notice, ScreenHeader, StatusMark, Stepper } from "@foodcost/ui";
import { BarcodeInput } from "@foodcost/ui/scanner";
import { api, ApiError, type Barcode, type StockItem, type StockView, type StocktakeView } from "../api.ts";
import type { Company } from "../App.tsx";
import { packsAndLoose, plural, qty, time } from "../format.ts";
import { addCount, cached, keep, useOffline, type PendingCount } from "../offline.ts";
import { SyncBar } from "./SyncBar.tsx";

type Counted = { qty: number; packs: number | null };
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
  const [stock, setStock] = useState<StockView | null>(() => cached(company.id, "stock"));
  const [take, setTake] = useState<StocktakeView | null>(() => cached(company.id, `take.${id}`));
  const [barcodes, setBarcodes] = useState<Barcode[]>(() => cached(company.id, "barcodes") ?? []);
  const [loc, setLoc] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const { queue, problems, lastSent } = useOffline();
  const [sent, setSent] = useState<PendingCount[]>([]);

  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setStock(v);
        keep(company.id, "stock", v);
      },
      () => {},
    );
    api<StocktakeView>(`/kitchen/stocktakes/${id}`).then(
      (t) => {
        setTake(t);
        keep(company.id, `take.${id}`, t);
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
  // A sent count leaves the phone's queue, so fetch the stocktake again to keep showing it as counted.
  useEffect(() => {
    if (lastSent == null) return;
    api<StocktakeView>(`/kitchen/stocktakes/${id}`).then(
      (t) => {
        setTake(t);
        keep(company.id, `take.${id}`, t);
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
    for (const c of take?.counts ?? []) put(key(c.itemId, c.locationId), { qty: c.qty, packs: c.packs, at: c.at });
    const refused = new Set(problems.map((p) => p.count.eventId));
    for (const c of [...sent, ...queue])
      if (c.stocktakeId === id && !refused.has(c.eventId)) {
        const item = stock?.items.find((i) => i.id === c.itemId);
        put(key(c.itemId, c.locationId), {
          qty: Math.round(((c.packs ?? 0) * (item?.packSize ?? 0) + c.qty) * 10_000) / 10_000,
          packs: c.packs,
          at: c.at,
        });
      }
    return m;
  }, [take, queue, problems, sent, id, stock]);

  if (!stock || !take) {
    return (
      <Body>{message ? <Notice tone="error">{message.text}</Notice> : <p>{take || stock ? "Loading…" : "Opening the stocktake…"}</p>}</Body>
    );
  }
  if (take.status !== "open") {
    return (
      <Body>
        <Notice>This stocktake is {take.status === "finished" ? "finished" : "cancelled"}.</Notice>
        <Actions>
          <Button onClick={() => go(`take/${id}/review`)}>See what changed</Button>
          <Button variant="secondary" onClick={() => go("home")}>
            Back
          </Button>
        </Actions>
      </Body>
    );
  }

  const locations = stock.locations;
  const here = loc && locations.some((l) => l.id === loc) ? loc : (locations[0]?.id ?? null);
  const itemsAt = (l: string) => stock.items.filter((i) => l in i.levels);
  const done = (l: string) => itemsAt(l).filter((i) => counted.has(key(i.id, l))).length;
  const places = locations.reduce((t, l) => t + itemsAt(l.id).length, 0);
  const countedPlaces = locations.reduce((t, l) => t + done(l.id), 0);
  const index = locations.findIndex((l) => l.id === here);
  const next = locations[index + 1];
  const items = here ? itemsAt(here) : [];
  const location = locations[index];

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
    if (!hit)
      return setMessage({ tone: "error", text: `No item has barcode ${code}. Link it to an ingredient in Foodcost, under Stock > Scan.` });
    if (!item) return setMessage({ tone: "error", text: `${hit.ingredient} isn't counted at this site. Add it in Foodcost, under Stock.` });
    const where = here && here in item.levels ? here : (Object.keys(item.levels).find((l) => locations.some((x) => x.id === l)) ?? here);
    setLoc(where);
    setOpen(item.id);
    setScanning(false);
    setMessage({ tone: "info", text: `${item.name}${where !== here ? `, in ${locations.find((l) => l.id === where)?.name}` : ""}` });
  }

  return (
    <>
      <ScreenHeader
        kicker={`Stocktake since ${time(take.startedAt)}, ${countedPlaces} of ${places} counted`}
        title={location?.name ?? "Stocktake"}
      />
      <Body>
        <SyncBar />
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        {locations.length > 1 ? (
          <FilterChips
            label="Location"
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
            <BarcodeInput label="Barcode on the pack" onCode={scanned} autoFocus />
          ) : (
            <Button variant="secondary" onClick={() => setScanning(true)}>
              Find by barcode
            </Button>
          )}
        </div>
        {items.length === 0 ? <p className="fc-muted">Nothing is counted in this location.</p> : null}
        <ul className="inv-items">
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
                    <span className="fc-line__sub">{c ? "counted" : "not counted yet"}</span>
                  </span>
                  <span className="fc-line__leader" aria-hidden="true" />
                  <span className="fc-line__value">{c ? packsAndLoose(c.qty, item.unit, item.packName, item.packSize) : "Count"}</span>
                </button>
                {isOpen && here ? (
                  <CountPanel
                    key={`${item.id}:${here}`}
                    item={item}
                    start={c}
                    onSave={(packs, loose) => {
                      const made = addCount({
                        itemId: item.id,
                        locationId: here,
                        packs,
                        qty: loose,
                        stocktakeId: id,
                        label: `${item.name} in ${location?.name ?? ""}`,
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
              Next: {next.name}
            </Button>
          ) : null}
          <Button variant={next ? "secondary" : "primary"} onClick={() => go(`take/${id}/review`)}>
            Review and finish
          </Button>
          <Button variant="secondary" onClick={() => go("home")}>
            Pause, carry on later
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** Packs and loose units for one item in one place. Starts empty: count what you see. */
function CountPanel({
  item,
  start,
  onSave,
}: {
  item: StockItem;
  start?: Counted | undefined;
  onSave: (packs: number | null, loose: number) => void;
}) {
  const hasPacks = !!(item.packName && item.packSize);
  const startPacks = hasPacks ? (start?.packs ?? 0) : 0;
  const [packs, setPacks] = useState(startPacks);
  const [loose, setLoose] = useState(start ? Math.round((start.qty - startPacks * (item.packSize ?? 0)) * 1000) / 1000 : 0);
  const total = Math.round((packs * (item.packSize ?? 0) + loose) * 1000) / 1000;
  return (
    <div className="inv-panel">
      {hasPacks ? (
        <div className="inv-panel__row">
          <span>
            {plural(item.packName!)}{" "}
            <span className="fc-muted">
              of {qty(item.packSize!)} {item.unit}
            </span>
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
      <div className="inv-panel__row">
        <span>{hasPacks ? `loose ${item.unit}` : item.unit}</span>
        <Stepper
          label={`${item.name}, ${hasPacks ? "loose " : ""}${item.unit}`}
          value={loose}
          step={item.step}
          onChange={setLoose}
          format={qty}
        />
      </div>
      {hasPacks ? (
        <p className="fc-muted">
          {qty(total)} {item.unit} in all
        </p>
      ) : null}
      <Button onClick={() => onSave(hasPacks ? packs : null, loose)}>Save count</Button>
    </div>
  );
}
