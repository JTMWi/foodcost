import { useEffect, useState } from "react";
import { textsOf } from "@foodcost/ui";
import { ask } from "../api.ts";
import { useAnswer } from "./poll.ts";
import { OrderHistory } from "./OrderHistory.tsx";
import { othersOf, ownLeft } from "./timer.ts";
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
  /** The server's clock when it answered: the timers count on it, not on the screen's own clock. */
  now?: number;
}
/** What the back office chose for the orders of this screen (both on unless switched off). */
export interface OrderLook {
  othersLine: boolean;
  timerNumbers: boolean;
}
export const lookOf = (config: Record<string, unknown>): OrderLook => ({
  othersLine: config.othersLine !== false,
  timerNumbers: config.timerNumbers !== false,
});

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * The orders page of a kitchen display: the orders this display still has work on, and behind a button the history of what was sold.
 * An order is accepted with a tap, which starts the time of this display's dishes; a dish is marked done one at a time or all at
 * once. Never a price (ADR 0013).
 */
export function Orders({ look }: { look: OrderLook }) {
  const [history, setHistory] = useState(false);
  return (
    <>
      <p className="sc-actions">
        <button type="button" className="sc-button sc-button--quiet" onClick={() => setHistory(!history)}>
          {history ? t("tickets.backToOrders") : t("tickets.history")}
        </button>
      </p>
      {history ? <OrderHistory /> : <Tickets look={look} />}
    </>
  );
}

/** The time on the server's clock, ticking every second while orders are shown. */
function useServerNow(answered: number | undefined): number {
  const [ahead, setAhead] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (typeof answered !== "number") return;
    const local = Date.now();
    setAhead(answered - local);
    setNow(local);
  }, [answered]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now + ahead;
}

interface Draft {
  /** How many of each dish, by line id. */
  qty: Record<string, number>;
  off: string[];
  unaccept: boolean;
}

function Tickets({ look }: { look: OrderLook }) {
  const { data, offline, refresh } = useAnswer<Answer>("/tickets", 5_000);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null);
  const now = useServerNow(data?.now);

  async function send(path: string, body?: object) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await ask(path, { method: "POST", ...(body ? { body } : {}) });
      setEditing(null);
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
          const others = othersOf(o.lines, now);
          const draft = editing?.id === o.id ? editing.draft : null;
          const set = (d: Draft) => setEditing({ id: o.id, draft: d });
          return (
            <article key={o.id} className={fresh ? "sc-ticket sc-ticket--new" : "sc-ticket"}>
              <h3>{o.label}</h3>
              <p className="sc-small">
                {t("tickets.booked", { time: time(o.at) })}
                {Number.isFinite(accepted) ? ` · ${t("tickets.accepted", { time: time(accepted) })}` : ""}
              </p>
              {o.note ? <p>{o.note}</p> : null}
              <ul className="sc-list sc-list--tight">
                {own.map((l) => {
                  const left = ownLeft(l, now);
                  const qty = draft?.qty[l.id] ?? l.qty;
                  const off = draft?.off.includes(l.id) ?? false;
                  return (
                    <li key={l.id} className={l.doneAt || off ? "sc-ticket__done" : undefined}>
                      <span>
                        <strong>{t("tickets.line", { qty, name: l.name })}</strong>
                        {l.note ? <span> · {l.note}</span> : null}
                        {l.doneAt || draft || !l.plateMinutes || !look.timerNumbers ? null : left == null ? (
                          <span className="sc-small"> · {t("tickets.minutes", { count: l.plateMinutes })}</span>
                        ) : left > 0 ? (
                          <span className="sc-small"> · {t("tickets.left", { count: left })}</span>
                        ) : (
                          <span className="sc-small sc-late"> · {t("tickets.late")}</span>
                        )}
                      </span>
                      {l.doneAt ? (
                        <span className="sc-small">{t("tickets.isDone")}</span>
                      ) : draft ? (
                        off ? (
                          <button
                            type="button"
                            className="sc-button sc-button--quiet"
                            aria-label={t("tickets.keepNamed", { name: l.name })}
                            onClick={() => set({ ...draft, off: draft.off.filter((x) => x !== l.id) })}
                          >
                            {t("tickets.keep")}
                          </button>
                        ) : (
                          <span className="sc-actions">
                            <button
                              type="button"
                              className="sc-button"
                              disabled={qty <= 1}
                              aria-label={t("tickets.lessNamed", { name: l.name })}
                              onClick={() => set({ ...draft, qty: { ...draft.qty, [l.id]: qty - 1 } })}
                            >
                              {t("tickets.less")}
                            </button>
                            <button
                              type="button"
                              className="sc-button"
                              disabled={qty >= 99}
                              aria-label={t("tickets.moreNamed", { name: l.name })}
                              onClick={() => set({ ...draft, qty: { ...draft.qty, [l.id]: qty + 1 } })}
                            >
                              {t("tickets.more")}
                            </button>
                            <button
                              type="button"
                              className="sc-button sc-button--quiet"
                              aria-label={t("tickets.offNamed", { name: l.name })}
                              onClick={() => set({ ...draft, off: [...draft.off, l.id] })}
                            >
                              {t("tickets.off")}
                            </button>
                          </span>
                        )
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
                  );
                })}
              </ul>
              {look.othersLine && others.lines.length ? (
                <div className="sc-others">
                  <p className="sc-small">
                    {t("tickets.others", {
                      dishes: others.lines.map((l) => t("tickets.line", { qty: l.qty, name: l.name })).join(", "),
                    })}
                    {others.state === "waiting"
                      ? ` · ${t("tickets.othersWaiting")}`
                      : others.state === "late"
                        ? ` · ${t("tickets.othersLate")}`
                        : others.state === "running" && look.timerNumbers
                          ? ` · ${t("tickets.left", { count: others.minutesLeft })}`
                          : ""}
                  </p>
                  {others.state === "none" ? null : (
                    <progress
                      className={`sc-timer sc-timer--${others.fraction > 0.5 ? "good" : others.fraction > 0.2 ? "attention" : "bad"}`}
                      aria-label={t("tickets.timerOf", { label: o.label })}
                      max={1000}
                      value={Math.round(others.fraction * 1000)}
                    />
                  )}
                </div>
              ) : null}
              {draft ? (
                <>
                  {waiting.some((l) => l.acceptedAt) ? (
                    <button
                      type="button"
                      className="sc-button sc-button--quiet"
                      aria-pressed={draft.unaccept}
                      onClick={() => set({ ...draft, unaccept: !draft.unaccept })}
                    >
                      {t("tickets.unaccept")}
                    </button>
                  ) : null}
                  <p className="sc-small">{t("tickets.editHint")}</p>
                  <span className="sc-actions">
                    <button
                      type="button"
                      className="sc-button sc-button--main"
                      disabled={busy}
                      onClick={() =>
                        void send(`/tickets/${o.id}/correct`, {
                          unaccept: draft.unaccept,
                          lines: [
                            ...draft.off.map((lineId) => ({ lineId, remove: true })),
                            ...waiting
                              .filter((l) => !draft.off.includes(l.id) && draft.qty[l.id] != null && draft.qty[l.id] !== l.qty)
                              .map((l) => ({ lineId: l.id, qty: draft.qty[l.id] })),
                          ],
                        })
                      }
                    >
                      {t("tickets.saveEdit")}
                    </button>
                    <button type="button" className="sc-button sc-button--quiet" onClick={() => setEditing(null)}>
                      {t("tickets.cancelEdit")}
                    </button>
                  </span>
                </>
              ) : (
                <>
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
                  <button
                    type="button"
                    className="sc-button sc-button--quiet"
                    aria-label={t("tickets.editNamed", { label: o.label })}
                    onClick={() => set({ qty: {}, off: [], unaccept: false })}
                  >
                    {t("tickets.edit")}
                  </button>
                </>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
