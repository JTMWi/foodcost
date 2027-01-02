import { useEffect, useState } from "react";
import { textsOf, dateLocale } from "@foodcost/ui";
import { ask } from "../api.ts";
import { useAnswer } from "./poll.ts";
import { OrderHistory } from "./OrderHistory.tsx";
import { minutesOf, othersOf, ownLeft, stateOf, waitingSince, type OrderStatus } from "./timer.ts";
import { ticketClass, ticketsClass, type OrderLook } from "./order-look.ts";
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
  addons?: Addon[];
  addonChoices?: Addon[];
  extraMinutes?: number;
  outAt?: number | null;
  own: boolean;
  /** The dish says how it is served: a tap on it opens that. */
  served?: boolean;
}
interface Serving {
  name: string;
  instructions: string | null;
  photos: string[];
}
interface Addon {
  id: string;
  name: string;
}
export interface Ticket {
  id: string;
  label: string;
  note: string | null;
  /** Said by the booker: dine in or takeout, and how many guests. */
  kind?: "dine_in" | "takeout" | null;
  guests?: number | null;
  at: number;
  /** For an order that was parked: when it is wanted. */
  readyAt?: number | null;
  /** When a parked order turned into a normal one, and when someone let it go early. */
  showsAt?: number | null;
  releasedAt?: number | null;
  lines: TicketLine[];
}
interface Answer {
  orders: Ticket[];
  /** Orders booked for later that wait for their time: not to accept or finish, but to see and to start early. */
  upcoming?: Ticket[];
  /** Orders on the wait time screen that are ready for the guest: a number or first name, nothing else. */
  pickup?: { id: string; number: number | null; name: string | null; since: number }[];
  stations: string[];
  /** The server's clock when it answered: the timers count on it, not on the screen's own clock. */
  now?: number;
}
const STATUSES: OrderStatus[] = ["new", "cooking", "ready"];
const statusWords = (status: OrderStatus): string =>
  status === "new" ? t("tickets.status.new") : status === "cooking" ? t("tickets.status.cooking") : t("tickets.status.ready");

const time = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });

/**
 * The orders page of a kitchen display: the orders this display still has work on, and behind a button the history of what was sold.
 * An order is accepted with a tap, which starts the time of this display's dishes; a dish is marked done one at a time or all at
 * once. "Correct" changes how many, the add-ons, or takes back the accept; "Tell front of house" adds wait to a dish or says it is out
 * of stock, which the person who booked the order gets as a message. Never a price (ADR 0013).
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
  /** The add-ons of a dish as they should be, by line id (only for the dishes that were changed). */
  addons: Record<string, string[]>;
  unaccept: boolean;
}
const WAIT_STEPS = [1, 2, 5];

function Tickets({ look }: { look: OrderLook }) {
  const { data, offline, refresh } = useAnswer<Answer>("/tickets", 5_000);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null);
  const [telling, setTelling] = useState<string | null>(null);
  // How a dish is served is fetched and shown only after a tap on that dish, and for one dish at a time.
  const [serving, setServing] = useState<{ orderId: string; lineId: string; answer: Serving | "loading" | "failed" } | null>(null);
  const [show, setShow] = useState<"all" | OrderStatus>("all");
  const now = useServerNow(data?.now);
  const counts: Record<OrderStatus, number> = { new: 0, cooking: 0, ready: 0 };
  for (const o of data?.orders ?? []) counts[stateOf(waitingSince(o), o.lines, now).status]++;

  async function showServing(orderId: string, lineId: string) {
    if (serving?.lineId === lineId) return setServing(null);
    setServing({ orderId, lineId, answer: "loading" });
    const answer = await ask<Serving>(`/tickets/${orderId}/lines/${lineId}/served`).catch(() => "failed" as const);
    setServing((now) => (now?.lineId === lineId ? { orderId, lineId, answer } : now));
  }

  async function send(path: string, body?: object) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await ask(path, { method: "POST", ...(body ? { body } : {}) });
      setEditing(null);
      setTelling(null);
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
      <details className="sc-help">
        <summary>{t("tickets.help")}</summary>
        <ul>
          <li>{t("tickets.helpNew")}</li>
          <li>{t("tickets.helpDone")}</li>
          <li>{t("tickets.helpLate")}</li>
          <li>{t("tickets.helpFix")}</li>
        </ul>
      </details>
      {data?.stations.length ? <p className="sc-small">{t("tickets.forStations", { stations: data.stations.join(", ") })}</p> : null}
      {offline ? <p className="sc-small">{t("tickets.offline")}</p> : null}
      {failed ? (
        <p className="sc-small" role="alert">
          {t("tickets.failed")}
        </p>
      ) : null}
      {data && data.orders.length === 0 ? <p className="sc-small">{t("tickets.none")}</p> : null}
      {data && data.orders.length > 0 ? (
        <div className="sc-filter" role="group" aria-label={t("tickets.filter")}>
          <button type="button" className="sc-tab" aria-pressed={show === "all"} onClick={() => setShow("all")}>
            {t("tickets.tabAll")} <span className="sc-count">{data.orders.length}</span>
          </button>
          {STATUSES.map((status) => (
            <button key={status} type="button" className="sc-tab" aria-pressed={show === status} onClick={() => setShow(status)}>
              {statusWords(status)}{" "}
              <span className={`sc-count${status === "new" && counts.new > 0 ? " sc-count--new" : ""}`}>{counts[status]}</span>
            </button>
          ))}
        </div>
      ) : null}
      {show !== "all" && show !== "new" && counts.new > 0 ? (
        <p className="sc-alert" role="status">
          <span>{t("tickets.newWaiting", { count: counts.new })}</span>
          <button type="button" className="sc-button" onClick={() => setShow("new")}>
            {t("tickets.showNew")}
          </button>
        </p>
      ) : null}
      {data && data.orders.length > 0 && show !== "all" && counts[show] === 0 ? <p className="sc-small">{t("tickets.noneHere")}</p> : null}
      <div className={ticketsClass(look.kitchen)}>
        {data?.orders
          .filter(
            (o) => show === "all" || stateOf(waitingSince(o), o.lines, now).status === show || editing?.id === o.id || telling === o.id,
          )
          .map((o) => {
            const own = o.lines.filter((l) => l.own);
            const waiting = own.filter((l) => !l.doneAt && !l.outAt);
            const fresh = waiting.some((l) => !l.acceptedAt);
            const accepted = Math.min(...own.filter((l) => l.acceptedAt).map((l) => l.acceptedAt!));
            const others = othersOf(o.lines, now);
            const state = stateOf(waitingSince(o), o.lines, now);
            const draft = editing?.id === o.id ? editing.draft : null;
            const tell = telling === o.id;
            const set = (d: Draft) => setEditing({ id: o.id, draft: d });
            const withChoices = waiting.filter((l) => l.addonChoices?.length && !draft?.off.includes(l.id));
            return (
              <article
                key={o.id}
                className={`${ticketClass(look.kitchen)}${fresh ? " sc-ticket--new" : ""}${draft || tell ? " sc-ticket--tools" : ""}`}
              >
                <div className="sc-ticket__head">
                  <h3>{o.label}</h3>
                  {o.guests ? <span className="sc-guests">{t("tickets.guests", { count: o.guests })}</span> : null}
                  <span className={`sc-age${state.overdue ? " sc-age--late" : ""}`}>
                    {t(state.overdue ? "tickets.ageLate" : "tickets.age", { count: state.elapsed })}
                  </span>
                </div>
                <p className="sc-chips">
                  <span className={`sc-chip sc-chip--${state.status}`}>{statusWords(state.status)}</span>
                  {o.kind ? (
                    <span className={`sc-chip sc-kind sc-chip--${o.kind}`}>
                      {o.kind === "takeout" ? t("tickets.takeout") : t("tickets.dineIn")}
                    </span>
                  ) : null}
                </p>
                <p className="sc-small sc-ticket__times">
                  {t("tickets.booked", { time: time(o.at) })}
                  {Number.isFinite(accepted) ? ` · ${t("tickets.accepted", { time: time(accepted) })}` : ""}
                </p>
                {o.note ? <p className="sc-note">{o.note}</p> : null}
                {draft ? <h4 className="sc-ticket__part">{t("tickets.changeQty")}</h4> : null}
                <ul className="sc-list sc-list--tight">
                  {own.map((l) => {
                    const left = ownLeft(l, now);
                    const qty = draft?.qty[l.id] ?? l.qty;
                    const off = draft?.off.includes(l.id) ?? false;
                    const total = minutesOf(l);
                    return (
                      <li key={l.id} className={l.doneAt || l.outAt || off ? "sc-ticket__done" : undefined}>
                        <span>
                          {l.served ? (
                            <button
                              type="button"
                              className="sc-ticket__dish"
                              aria-expanded={serving?.lineId === l.id}
                              aria-label={t("tickets.servedNamed", { name: l.name })}
                              onClick={() => void showServing(o.id, l.id)}
                            >
                              <strong>{t("tickets.line", { qty, name: l.name })}</strong>
                              <span className="sc-small"> ({t("tickets.howServed")})</span>
                            </button>
                          ) : (
                            <strong>{t("tickets.line", { qty, name: l.name })}</strong>
                          )}
                          {l.addons?.length ? (
                            <span className="sc-line__extra">
                              {" "}
                              · {t("tickets.with", { addons: l.addons.map((a) => a.name).join(", ") })}
                            </span>
                          ) : null}
                          {l.note ? <span className="sc-line__extra"> · {l.note}</span> : null}
                          {l.extraMinutes && !l.doneAt && !l.outAt ? (
                            <span className="sc-small"> · {t("tickets.extraWait", { count: l.extraMinutes })}</span>
                          ) : null}
                          {l.doneAt || l.outAt || draft || !total || !look.timerNumbers ? null : left == null ? (
                            <span className="sc-small"> · {t("tickets.minutes", { count: total })}</span>
                          ) : left > 0 ? (
                            <span className="sc-small"> · {t("tickets.left", { count: left })}</span>
                          ) : (
                            <span className="sc-small sc-late"> · {t("tickets.late")}</span>
                          )}
                        </span>
                        {l.doneAt ? (
                          <span className="sc-small">{t("tickets.isDone")}</span>
                        ) : l.outAt ? (
                          tell ? (
                            <button
                              type="button"
                              className="sc-button"
                              disabled={busy}
                              aria-label={t("tickets.backInNamed", { name: l.name })}
                              onClick={() => void send(`/tickets/${o.id}/out`, { lineId: l.id, out: false })}
                            >
                              {t("tickets.backIn")}
                            </button>
                          ) : (
                            <span className="sc-small sc-late">{t("tickets.isOut")}</span>
                          )
                        ) : tell ? (
                          <span className="sc-actions">
                            {WAIT_STEPS.map((m) => (
                              <button
                                key={m}
                                type="button"
                                className="sc-button"
                                disabled={busy}
                                aria-label={t("tickets.waitNamed", { count: m, name: l.name })}
                                onClick={() => void send(`/tickets/${o.id}/wait`, { lineId: l.id, minutes: m })}
                              >
                                {t("tickets.wait", { count: m })}
                              </button>
                            ))}
                            {WAIT_STEPS.filter((m) => m < (l.extraMinutes ?? 0)).map((m) => (
                              <button
                                key={`less${m}`}
                                type="button"
                                className="sc-button"
                                disabled={busy}
                                aria-label={t("tickets.lessNamed", { count: m, name: l.name })}
                                onClick={() => void send(`/tickets/${o.id}/wait`, { lineId: l.id, minutes: -m })}
                              >
                                {t("tickets.less", { count: m })}
                              </button>
                            ))}
                            {l.extraMinutes ? (
                              <button
                                type="button"
                                className="sc-button sc-button--quiet"
                                disabled={busy}
                                aria-label={t("tickets.noWaitNamed", { name: l.name })}
                                onClick={() => void send(`/tickets/${o.id}/wait`, { lineId: l.id, minutes: -l.extraMinutes! })}
                              >
                                {t("tickets.noWait")}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="sc-button sc-button--quiet"
                              disabled={busy}
                              aria-label={t("tickets.outNamed", { name: l.name })}
                              onClick={() => void send(`/tickets/${o.id}/out`, { lineId: l.id, out: true })}
                            >
                              {t("tickets.out")}
                            </button>
                          </span>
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
                            className={waiting.length === 1 ? "sc-button sc-button--main" : "sc-button"}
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
                {serving?.orderId === o.id ? (
                  <ServingPanel orderId={o.id} lineId={serving.lineId} answer={serving.answer} onClose={() => setServing(null)} />
                ) : null}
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
                    <h4 className="sc-ticket__part">{t("tickets.addons")}</h4>
                    {withChoices.length === 0 ? <p className="sc-small">{t("tickets.noAddons")}</p> : null}
                    {withChoices.map((l) => {
                      const has = draft.addons[l.id] ?? (l.addons ?? []).map((a) => a.id);
                      return (
                        <p key={l.id} className="sc-actions">
                          <span className="sc-small">{l.name}</span>
                          {l.addonChoices!.map((a) => {
                            const on = has.includes(a.id);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                className={on ? "sc-button sc-button--main" : "sc-button"}
                                aria-pressed={on}
                                aria-label={t("tickets.addonNamed", { addon: a.name, name: l.name })}
                                onClick={() =>
                                  set({
                                    ...draft,
                                    addons: { ...draft.addons, [l.id]: on ? has.filter((x) => x !== a.id) : [...has, a.id] },
                                  })
                                }
                              >
                                {a.name}
                              </button>
                            );
                          })}
                        </p>
                      );
                    })}
                    {waiting.some((l) => l.acceptedAt) ? (
                      <>
                        <h4 className="sc-ticket__part">{t("tickets.unaccept")}</h4>
                        <button
                          type="button"
                          className={draft.unaccept ? "sc-button sc-button--main" : "sc-button"}
                          aria-pressed={draft.unaccept}
                          onClick={() => set({ ...draft, unaccept: !draft.unaccept })}
                        >
                          {t("tickets.unacceptDo")}
                        </button>
                      </>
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
                                .filter((l) => !draft.off.includes(l.id))
                                .map((l) => ({
                                  lineId: l.id,
                                  ...(draft.qty[l.id] != null && draft.qty[l.id] !== l.qty ? { qty: draft.qty[l.id] } : {}),
                                  ...(draft.addons[l.id] ? { addons: draft.addons[l.id] } : {}),
                                }))
                                .filter((l) => "qty" in l || "addons" in l),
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
                ) : tell ? (
                  <>
                    <p className="sc-small">{t("tickets.tellHint")}</p>
                    <button type="button" className="sc-button sc-button--quiet" onClick={() => setTelling(null)}>
                      {t("tickets.cancelEdit")}
                    </button>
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
                    <span className="sc-actions">
                      <button
                        type="button"
                        className="sc-button sc-button--quiet"
                        aria-label={t("tickets.editNamed", { label: o.label })}
                        onClick={() => {
                          setTelling(null);
                          set({ qty: {}, off: [], addons: {}, unaccept: false });
                        }}
                      >
                        {t("tickets.edit")}
                      </button>
                      <button
                        type="button"
                        className="sc-button sc-button--quiet"
                        aria-label={t("tickets.tellNamed", { label: o.label })}
                        onClick={() => {
                          setEditing(null);
                          setTelling(o.id);
                        }}
                      >
                        {t("tickets.tell")}
                      </button>
                    </span>
                  </>
                )}
              </article>
            );
          })}
      </div>
      {data?.pickup?.length ? (
        <>
          <h2>{t("tickets.pickup")}</h2>
          <p className="sc-small">{t("tickets.pickupHint")}</p>
          <ul className="sc-list">
            {data.pickup.map((o) => {
              const who = o.name ?? (o.number != null ? t("tickets.pickupNumber", { number: o.number }) : t("tickets.pickupNone"));
              return (
                <li key={o.id}>
                  <strong>{who}</strong>{" "}
                  <button
                    type="button"
                    className="sc-button"
                    disabled={busy}
                    aria-label={t("tickets.handedOverNamed", { who })}
                    onClick={() => void send(`/tickets/${o.id}/handed-over`)}
                  >
                    {t("tickets.handedOver")}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {data?.upcoming?.length ? (
        <>
          <h2>{t("tickets.upcoming")}</h2>
          <p className="sc-small">{t("tickets.upcomingHint")}</p>
          <div className={ticketsClass(look.kitchen)}>
            {data.upcoming.map((o) => (
              <article key={o.id} className={`${ticketClass(look.kitchen)} sc-ticket--parked`}>
                <h3>{o.label}</h3>
                <p className="sc-small">{t("tickets.wantedAt", { time: o.readyAt ? time(o.readyAt) : "" })}</p>
                {o.note ? <p>{o.note}</p> : null}
                <ul className="sc-list sc-list--tight">
                  {o.lines
                    .filter((l) => l.own)
                    .map((l) => (
                      <li key={l.id}>
                        <strong>{t("tickets.line", { qty: l.qty, name: l.name })}</strong>
                        {l.addons?.length ? (
                          <span className="sc-line__extra"> · {t("tickets.with", { addons: l.addons.map((a) => a.name).join(", ") })}</span>
                        ) : null}
                        {l.note ? <span className="sc-line__extra"> · {l.note}</span> : null}
                      </li>
                    ))}
                </ul>
                <button
                  type="button"
                  className="sc-button"
                  disabled={busy}
                  aria-label={t("tickets.startNowNamed", { label: o.label })}
                  onClick={() => void send(`/tickets/${o.id}/release`)}
                >
                  {t("tickets.startNow")}
                </button>
              </article>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

/** How one dish is served, under the order it belongs to: shown after a tap on the dish, closed with a tap. */
function ServingPanel({
  orderId,
  lineId,
  answer,
  onClose,
}: {
  orderId: string;
  lineId: string;
  answer: Serving | "loading" | "failed";
  onClose: () => void;
}) {
  return (
    <div className="sc-serving" role="region" aria-label={t("tickets.servedTitle")}>
      {answer === "loading" ? (
        <p className="sc-small">{t("tickets.servedLoading")}</p>
      ) : answer === "failed" ? (
        <p className="sc-small" role="alert">
          {t("tickets.servedFailed")}
        </p>
      ) : (
        <>
          <h4 className="sc-ticket__part">{t("tickets.servedFor", { name: answer.name })}</h4>
          {answer.instructions ? <p className="sc-serving__words">{answer.instructions}</p> : null}
          {answer.photos.map((id, i) => (
            <img
              key={id}
              src={`/api/screen/tickets/${encodeURIComponent(orderId)}/lines/${encodeURIComponent(lineId)}/served-picture/${encodeURIComponent(id)}`}
              alt={t("tickets.servedPicture", { n: i + 1, name: answer.name })}
            />
          ))}
          {!answer.instructions && !answer.photos.length ? <p className="sc-small">{t("tickets.servedNone")}</p> : null}
        </>
      )}
      <button type="button" className="sc-button sc-button--quiet" onClick={onClose}>
        {t("tickets.servedClose")}
      </button>
    </div>
  );
}
