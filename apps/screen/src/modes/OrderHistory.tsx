import { useState } from "react";
import { textsOf, useAttemptId, dateLocale } from "@foodcost/ui";
import { ask } from "../api.ts";
import { useAnswer } from "./poll.ts";
import en from "../locales/en/orders.json";

const t = textsOf("screen", en);

interface Order {
  id: string;
  at: number;
  name: string;
  qty: number;
  sentBackQty: number;
  sentBackAt: number | null;
}

const time = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });

/**
 * What front of house sold today, as the kitchen sees it: names, amounts and times, never a price (ADR 0013). A guest sending a dish
 * back is marked here with two taps; it is booked as a throw-away with that reason, linked to the entry.
 */
export function OrderHistory() {
  const { data, refresh } = useAnswer<{ orders: Order[]; stations?: string[] }>("/orders", 15_000);
  const [asking, setAsking] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const attempt = useAttemptId();

  async function send(o: Order) {
    setFailed(false);
    try {
      await ask(`/orders/${o.id}/sent-back`, {
        method: "POST",
        body: { qty: Math.min(1, o.qty - o.sentBackQty), eventId: attempt.idFor([o.id, o.sentBackQty]) },
      });
      attempt.settled();
      setAsking(null);
      refresh();
    } catch {
      setFailed(true);
    }
  }

  return (
    <section>
      <h2>{t("orders.title")}</h2>
      {data?.stations?.length ? <p className="sc-small">{t("orders.forStations", { stations: data.stations.join(", ") })}</p> : null}
      {failed ? <p className="sc-small">{t("orders.failed")}</p> : null}
      {data && data.orders.length === 0 ? <p className="sc-small">{t("orders.none")}</p> : null}
      <ul className="sc-list">
        {data?.orders.map((o) => {
          const left = o.qty - o.sentBackQty;
          return (
            <li key={o.id}>
              <span>
                {t("orders.line", { qty: o.qty, name: o.name })} <span className="sc-small">{time(o.at)}</span>
                {o.sentBackQty > 0 ? <span className="sc-small"> · {t("orders.sentBack", { count: o.sentBackQty })}</span> : null}
              </span>
              {left <= 1e-9 ? (
                <span className="sc-small">{t("orders.allBack")}</span>
              ) : asking === o.id ? (
                <span className="sc-actions">
                  <button type="button" className="sc-button" onClick={() => void send(o)}>
                    {t("orders.confirmSentBack")}
                  </button>
                  <button type="button" className="sc-button sc-button--quiet" onClick={() => setAsking(null)}>
                    {t("orders.cancel")}
                  </button>
                </span>
              ) : (
                <button type="button" className="sc-button" onClick={() => setAsking(o.id)}>
                  {t("orders.markSentBack")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
