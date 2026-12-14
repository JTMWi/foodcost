import { useState } from "react";
import { textsOf } from "@foodcost/ui";
import { ask } from "../api.ts";
import { useAnswer } from "./poll.ts";
import { OrderHistory } from "./OrderHistory.tsx";
import en from "../locales/en/tickets.json";

const t = textsOf("screen", en);

export interface TicketLine {
  id: string;
  name: string;
  qty: number;
  note: string | null;
  course: string | null;
  stationId: string | null;
  plateMinutes: number | null;
  acceptedAt: number | null;
  doneAt: number | null;
  own: boolean;
}
export interface Ticket {
  id: string;
  label: string;
  note: string | null;
  at: number;
  lines: TicketLine[];
}
interface Answer {
  orders: Ticket[];
  stations: string[];
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * The orders page of a kitchen display: the orders this display still has work on, and behind a button the history of what was sold.
 * An order is accepted with a tap, which starts the time of this display's dishes; a dish is marked done one at a time or all at
 * once. Never a price (ADR 0013).
 */
export function Orders() {
  const [history, setHistory] = useState(false);
  return (
    <>
      <p className="sc-actions">
        <button type="button" className="sc-button sc-button--quiet" onClick={() => setHistory(!history)}>
          {history ? t("tickets.backToOrders") : t("tickets.history")}
        </button>
      </p>
      {history ? <OrderHistory /> : <Tickets />}
    </>
  );
}

function Tickets() {
  const { data, offline, refresh } = useAnswer<Answer>("/tickets", 5_000);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(path: string, body?: object) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await ask(path, { method: "POST", ...(body ? { body } : {}) });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  return (
    <section>
      <h2>{t("tickets.title")}</h2>
      {data?.stations.length ? <p className="sc-small">{t("tickets.forStations", { stations: data.stations.join(", ") })}</p> : null}
      {offline ? <p className="sc-small">{t("tickets.offline")}</p> : null}
      {failed ? (
        <p className="sc-small" role="alert">
          {t("tickets.failed")}
        </p>
      ) : null}
      {data && data.orders.length === 0 ? <p className="sc-small">{t("tickets.none")}</p> : null}
      <div className="sc-tickets">
        {data?.orders.map((o) => {
          const own = o.lines.filter((l) => l.own);
          const waiting = own.filter((l) => !l.doneAt);
          const fresh = waiting.some((l) => !l.acceptedAt);
          const accepted = Math.min(...own.filter((l) => l.acceptedAt).map((l) => l.acceptedAt!));
          const others = o.lines.filter((l) => !l.own && !l.doneAt);
          return (
            <article key={o.id} className={fresh ? "sc-ticket sc-ticket--new" : "sc-ticket"}>
              <h3>{o.label}</h3>
              <p className="sc-small">
                {t("tickets.booked", { time: time(o.at) })}
                {Number.isFinite(accepted) ? ` · ${t("tickets.accepted", { time: time(accepted) })}` : ""}
              </p>
              {o.note ? <p>{o.note}</p> : null}
              <ul className="sc-list sc-list--tight">
                {own.map((l) => (
                  <li key={l.id} className={l.doneAt ? "sc-ticket__done" : undefined}>
                    <span>
                      <strong>{t("tickets.line", { qty: l.qty, name: l.name })}</strong>
                      {l.note ? <span> · {l.note}</span> : null}
                      {l.plateMinutes && !l.doneAt ? (
                        <span className="sc-small"> · {t("tickets.minutes", { count: l.plateMinutes })}</span>
                      ) : null}
                    </span>
                    {l.doneAt ? (
                      <span className="sc-small">{t("tickets.isDone")}</span>
                    ) : l.acceptedAt ? (
                      <button
                        type="button"
                        className="sc-button"
                        disabled={busy}
                        aria-label={t("tickets.doneNamed", { name: l.name, label: o.label })}
                        onClick={() => void send(`/tickets/${o.id}/done`, { lineId: l.id })}
                      >
                        {t("tickets.done")}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {others.length ? (
                <p className="sc-small">
                  {t("tickets.others", { dishes: others.map((l) => t("tickets.line", { qty: l.qty, name: l.name })).join(", ") })}
                </p>
              ) : null}
              {fresh ? (
                <>
                  <button
                    type="button"
                    className="sc-button sc-button--main"
                    disabled={busy}
                    aria-label={t("tickets.acceptNamed", { label: o.label })}
                    onClick={() => void send(`/tickets/${o.id}/accept`)}
                  >
                    {t("tickets.accept")}
                  </button>
                  <p className="sc-small">{t("tickets.tapToAccept")}</p>
                </>
              ) : waiting.length > 1 ? (
                <button
                  type="button"
                  className="sc-button"
                  disabled={busy}
                  aria-label={t("tickets.allDoneNamed", { label: o.label })}
                  onClick={() => void send(`/tickets/${o.id}/done`, {})}
                >
                  {t("tickets.allDone")}
                </button>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
