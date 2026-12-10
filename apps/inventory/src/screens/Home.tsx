import { useEffect, useState } from "react";
import { Actions, Body, Button, ButtonLink, Figure, LinkLine, Notice, ScreenHeader, secureConnection } from "@foodcost/ui";
import { api, ApiError, countsStock, seesNumbers, type StockView, type StocktakeHead } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, money, packsAndLoose, qty } from "../format.ts";
import { cached, keep } from "../offline.ts";
import { SyncBar } from "./SyncBar.tsx";

interface Takes {
  open: StocktakeHead | null;
  recent: StocktakeHead[];
}

export function Home({ company, go }: { company: Company; go: (path: string) => void }) {
  const [stock, setStock] = useState<StockView | null>(() => cached(company.id, "stock"));
  const [takes, setTakes] = useState<Takes | null>(() => cached(company.id, "stocktakes"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setStock(v);
        keep(company.id, "stock", v);
      },
      (e: Error) => {
        if (!(e instanceof ApiError && e.status === 0)) setError(e.message);
      },
    );
    api<Takes>("/kitchen/stocktakes").then(
      (t) => {
        setTakes(t);
        keep(company.id, "stocktakes", t);
      },
      () => {},
    );
  }, [company.id]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ stocktake: StocktakeHead }>("/kitchen/stocktakes", { method: "POST", body: {} });
      go(`take/${r.stocktake.id}`);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 0
          ? "Starting a stocktake needs signal, once. After that you can count without it."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }

  const low = stock?.items.filter((i) => i.low) ?? [];
  const finished = takes?.recent.filter((t) => t.status === "finished") ?? [];
  return (
    <>
      <ScreenHeader kicker={stock ? `${company.name}, ${stock.site.name}` : company.name} title="Inventory" />
      <Body>
        <SyncBar />
        {!secureConnection() ? (
          <Notice>
            Foodcost is opened over plain http here, so this app can't be opened without signal and the camera can't read barcodes. Counts
            you make while it is open are still kept on this phone and sent later. Both work once Foodcost runs on https.
          </Notice>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {!stock ? (
          <p>Loading…</p>
        ) : stock.locations.length === 0 ? (
          <>
            <p>
              Nobody has set up where you keep stock yet. Add locations (Walk-in cooler, Dry store) and the items you count in Foodcost,
              under Stock.
            </p>
            <Actions>
              <ButtonLink href="/#stock" variant="primary">
                Set up stock in Foodcost
              </ButtonLink>
            </Actions>
          </>
        ) : (
          <>
            {takes?.open ? (
              <div className="inv-card">
                <p className="inv-card__title">A stocktake is running</p>
                <p className="fc-muted">
                  Started {dayAndTime(takes.open.startedAt)}
                  {takes.open.note ? `: ${takes.open.note}` : ""}
                </p>
                <Button onClick={() => go(`take/${takes.open!.id}`)}>Carry on counting</Button>
              </div>
            ) : countsStock(company.role) ? (
              <div className="inv-card">
                <p className="inv-card__title">Count everything</p>
                <p className="fc-muted">
                  Walk the locations in order and count what you see. The app compares it with what it expected afterwards.
                </p>
                <Button onClick={() => void start()} disabled={busy}>
                  {busy ? "Starting…" : "Start a stocktake"}
                </Button>
              </div>
            ) : null}

            {stock.valueCents != null ? (
              <Figure
                value={money(stock.valueCents, company.currency)}
                caption={
                  <>
                    stock on hand at today's prices
                    {stock.unpriced ? (
                      <span className="fc-block fc-muted">
                        {stock.unpriced === 1 ? "1 item has" : `${stock.unpriced} items have`} no price and isn't counted in
                      </span>
                    ) : null}
                  </>
                }
              />
            ) : null}
            <LinkLine
              href="#orders"
              onOpen={() => go("orders")}
              label={<strong>Orders</strong>}
              sub="What to order per supplier, and deliveries to tick off"
              value=""
            />
            {seesNumbers(company.role) ? (
              <LinkLine
                href="#numbers"
                onOpen={() => go("numbers")}
                label={<strong>Numbers</strong>}
                sub="Worth per place, usage between stocktakes, what was thrown away"
                value=""
              />
            ) : null}

            {countsStock(company.role) ? (
              <div className="inv-quick">
                <Button variant="secondary" onClick={() => go("move/received")}>
                  A delivery came in
                </Button>
                <Button variant="secondary" onClick={() => go("move/moved")}>
                  Move stock
                </Button>
                <Button variant="secondary" onClick={() => go("move/wasted")}>
                  Throw away
                </Button>
                <Button variant="secondary" onClick={() => go("items")}>
                  Everything in stock
                </Button>
              </div>
            ) : (
              <Actions>
                <Button variant="secondary" onClick={() => go("items")}>
                  Everything in stock
                </Button>
              </Actions>
            )}

            <h2 className="fc-h2">Below the minimum</h2>
            {low.length === 0 ? (
              <p className="fc-muted">Nothing. Everything is at or above its minimum.</p>
            ) : (
              low.map((i) => (
                <LinkLine
                  key={i.id}
                  href={`#item/${i.id}`}
                  onOpen={() => go(`item/${i.id}`)}
                  status="bad"
                  label={<strong>{i.name}</strong>}
                  sub={`keep ${qty(i.minQty!)} ${i.unit}`}
                  value={packsAndLoose(i.total, i.unit, i.packName, i.packSize)}
                />
              ))
            )}

            {finished.length ? (
              <>
                <h2 className="fc-h2">Earlier stocktakes</h2>
                {finished.slice(0, 8).map((t) => (
                  <LinkLine
                    key={t.id}
                    href={`#take/${t.id}/review`}
                    label={dayAndTime(t.endedAt ?? t.startedAt)}
                    sub={t.note ?? undefined}
                    value="See what changed"
                    onOpen={() => go(`take/${t.id}/review`)}
                  />
                ))}
              </>
            ) : null}
          </>
        )}
        <Actions>
          <ButtonLink href="/">Back to Foodcost</ButtonLink>
        </Actions>
      </Body>
    </>
  );
}
