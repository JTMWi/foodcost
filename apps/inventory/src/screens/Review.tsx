import { useEffect, useState } from "react";
import { Actions, Body, Button, Figure, Line, Notice, ScreenHeader, textsOf, unitShort } from "@foodcost/ui";
import { api, ApiError, countsStock, setsUpStock, type StocktakeView } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, money, qty, signedMoney, signedQty } from "../format.ts";
import { keep, send, useOffline } from "../offline.ts";
import { SyncBar } from "./SyncBar.tsx";
import en from "../locales/en/review.json";

const t = textsOf("inventory", en);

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
        (got) => {
          setTake(got);
          keep(company.id, `take.${id}`, got);
        },
        (e: Error) => {
          setError(e instanceof ApiError && e.status === 0 ? t("review.theComparisonNeedsSignalYourCounts") : e.message);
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
      setError(e instanceof ApiError && e.status === 0 ? t("review.finishingNeedsSignalTryAgainWhen") : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!take)
    return (
      <Body>
        <SyncBar />
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("review.comparing")}</p>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go(`take/${id}`)}>
            {t("review.backToCounting")}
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
        kicker={t("review.stocktake", { startedAt: dayAndTime(take.startedAt), value: take.note ? `, ${take.note}` : "" })}
        title={open ? t("review.checkAndFinish") : take.status === "finished" ? t("review.finished") : t("review.cancelled")}
      />
      <Body>
        <SyncBar />
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <p className="fc-lead">
          {t("review.ofPlacesCounted", { counted: take.counted, places: take.places })}
          {take.notCounted.length && open ? ` ${t("review.placesYouDonTCountKeep")}` : ""}
        </p>
        {take.differenceCents != null ? (
          <Figure
            value={money(Math.abs(take.differenceCents), company.currency)}
            caption={
              <>
                {take.differenceCents < 0
                  ? t("review.lessThanExpected")
                  : take.differenceCents > 0
                    ? t("review.moreThanExpected")
                    : t("review.difference")}
                <span className="fc-block fc-muted">
                  {take.unpriced
                    ? t("review.withoutAPriceLeftOut", { money: money(take.valueCents ?? 0, company.currency), unpriced: take.unpriced })
                    : t("review.stockNowWorth", { money: money(take.valueCents ?? 0, company.currency) })}
                </span>
              </>
            }
          />
        ) : null}

        <h2 className="fc-h2">{changed.length ? t("review.differentFromWhatWasExpected") : t("review.nothingDifferent")}</h2>
        {changed.map((i) => (
          <Line
            key={i.itemId}
            status={i.difference < 0 ? "bad" : "attention"}
            label={<strong>{i.name}</strong>}
            sub={t("review.expectedCounted", { expected: qty(i.expected), found: qty(i.found), unit: unitShort(i.unit) })}
            value={
              <>
                {signedQty(i.difference)} {unitShort(i.unit)}
                {i.differenceCents != null ? (
                  <span className="fc-block fc-muted">{signedMoney(i.differenceCents, company.currency)}</span>
                ) : null}
              </>
            }
          />
        ))}
        {same ? <p className="fc-muted">{t("review.itemsMatchedExactly", { count: same })}</p> : null}

        {take.notCounted.length ? (
          <details className="fc-details" open={open && take.notCounted.length <= 8}>
            <summary>{t("review.notCounted", { length: take.notCounted.length })}</summary>
            {take.notCounted.map((n) => (
              <Line key={`${n.itemId}:${n.locationId}`} status="attention" label={n.name} value={n.location} />
            ))}
          </details>
        ) : null}

        <Actions>
          {open && countsStock(company.role) ? (
            <>
              {waiting ? <Notice>{t("review.countsAreStillOnThisPhone", { count: waiting })}</Notice> : null}
              <Button onClick={() => void end("finish")} disabled={busy || waiting > 0}>
                {busy ? t("review.finishing") : t("review.finishStocktake")}
              </Button>
              <Button variant="secondary" onClick={() => go(`take/${id}`)}>
                {t("review.backToCounting")}
              </Button>
              {setsUpStock(company.role) ? (
                <Button variant="secondary" onClick={() => void end("cancel")} disabled={busy}>
                  {t("review.cancelThisStocktake")}
                </Button>
              ) : null}
            </>
          ) : (
            <Button variant={open ? "secondary" : "primary"} onClick={() => go("home")}>
              {t("review.backToTheStart")}
            </Button>
          )}
        </Actions>
      </Body>
    </>
  );
}
