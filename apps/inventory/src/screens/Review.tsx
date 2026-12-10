import { useEffect, useState } from "react";
import { Actions, Body, Button, Figure, Line, Notice, ScreenHeader } from "@foodcost/ui";
import { api, ApiError, countsStock, setsUpStock, type StocktakeView } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, money, qty, signedMoney, signedQty } from "../format.ts";
import { keep, send, useOffline } from "../offline.ts";
import { SyncBar } from "./SyncBar.tsx";

/**
 * What a stocktake found: per item what the app expected and what was
 * counted, the places nobody counted, and (for those who see costs) what the
 * differences are worth. An open stocktake is finished from here.
 */
export function Review({ id, company, go }: { id: string; company: Company; go: (path: string) => void }) {
  const [take, setTake] = useState<StocktakeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { queue } = useOffline();
  const waiting = queue.filter((c) => c.stocktakeId === id).length;

  useEffect(() => {
    // Send what this phone still holds first, so the comparison includes it.
    void send()
      .then(() => api<StocktakeView>(`/kitchen/stocktakes/${id}`))
      .then(
        (t) => {
          setTake(t);
          keep(company.id, `take.${id}`, t);
        },
        (e: Error) => {
          setError(
            e instanceof ApiError && e.status === 0
              ? "The comparison needs signal. Your counts are safe on this phone; come back here when you have signal."
              : e.message,
          );
        },
      );
  }, [id, company.id, waiting]);

  async function end(kind: "finish" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      if (kind === "finish") setTake(await api<StocktakeView>(`/kitchen/stocktakes/${id}/finish`, { method: "POST" }));
      else {
        await api(`/kitchen/stocktakes/${id}/cancel`, { method: "POST" });
        go("home");
      }
    } catch (e) {
      setError(e instanceof ApiError && e.status === 0 ? "Finishing needs signal. Try again when you have it." : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!take)
    return (
      <Body>
        <SyncBar />
        {error ? <Notice tone="error">{error}</Notice> : <p>Comparing…</p>}
        <Actions>
          <Button variant="secondary" onClick={() => go(`take/${id}`)}>
            Back to counting
          </Button>
        </Actions>
      </Body>
    );
  const open = take.status === "open";
  const changed = take.items.filter((i) => i.difference !== 0);
  const same = take.items.length - changed.length;
  return (
    <>
      <ScreenHeader
        kicker={`Stocktake ${dayAndTime(take.startedAt)}${take.note ? `, ${take.note}` : ""}`}
        title={open ? "Check and finish" : take.status === "finished" ? "Finished" : "Cancelled"}
      />
      <Body>
        <SyncBar />
        {error ? <Notice tone="error">{error}</Notice> : null}
        <p className="fc-lead">
          {take.counted} of {take.places} places counted.
          {take.notCounted.length && open ? " Places you don't count keep the amount they had." : ""}
        </p>
        {take.differenceCents != null ? (
          <Figure
            value={money(Math.abs(take.differenceCents), company.currency)}
            caption={
              <>
                {take.differenceCents < 0 ? "less than expected" : take.differenceCents > 0 ? "more than expected" : "difference"}, at
                today's prices
                <span className="fc-block fc-muted">
                  stock now worth {money(take.valueCents ?? 0, company.currency)}
                  {take.unpriced ? `; ${take.unpriced} without a price left out` : ""}
                </span>
              </>
            }
          />
        ) : null}

        <h2 className="fc-h2">{changed.length ? "Different from what was expected" : "Nothing different"}</h2>
        {changed.map((i) => (
          <Line
            key={i.itemId}
            status={i.difference < 0 ? "bad" : "attention"}
            label={<strong>{i.name}</strong>}
            sub={`expected ${qty(i.expected)}, counted ${qty(i.found)} ${i.unit}`}
            value={
              <>
                {signedQty(i.difference)} {i.unit}
                {i.differenceCents != null ? (
                  <span className="fc-block fc-muted">{signedMoney(i.differenceCents, company.currency)}</span>
                ) : null}
              </>
            }
          />
        ))}
        {same ? <p className="fc-muted">{same === 1 ? "1 item matched" : `${same} items matched`} exactly.</p> : null}

        {take.notCounted.length ? (
          <details className="fc-details" open={open && take.notCounted.length <= 8}>
            <summary>Not counted ({take.notCounted.length})</summary>
            {take.notCounted.map((n) => (
              <Line key={`${n.itemId}:${n.locationId}`} status="attention" label={n.name} value={n.location} />
            ))}
          </details>
        ) : null}

        <Actions>
          {open && countsStock(company.role) ? (
            <>
              {waiting ? (
                <Notice>{waiting === 1 ? "1 count is" : `${waiting} counts are`} still on this phone. They'll be sent first.</Notice>
              ) : null}
              <Button onClick={() => void end("finish")} disabled={busy || waiting > 0}>
                {busy ? "Finishing…" : "Finish stocktake"}
              </Button>
              <Button variant="secondary" onClick={() => go(`take/${id}`)}>
                Back to counting
              </Button>
              {setsUpStock(company.role) ? (
                <Button variant="secondary" onClick={() => void end("cancel")} disabled={busy}>
                  Cancel this stocktake
                </Button>
              ) : null}
            </>
          ) : (
            <Button variant={open ? "secondary" : "primary"} onClick={() => go("home")}>
              Back to the start
            </Button>
          )}
        </Actions>
      </Body>
    </>
  );
}
