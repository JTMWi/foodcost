import { useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  dateLocale,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { useAtTill } from "../at-till.ts";
import { api, errorText, seesOrders } from "../api.ts";
import en from "../locales/en/bookOrder.json";

const t = textsOf("web", en);
const clock = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
/** The time, and the day before it when it is not today. */
const moment = (ms: number) =>
  new Date(ms).toDateString() === new Date().toDateString()
    ? clock(ms)
    : `${new Date(ms).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" })} ${clock(ms)}`;

interface Site {
  id: string;
  name: string;
}
interface Dish {
  id: string;
  name: string;
  category: string | null;
  addons?: Addon[];
  soldOut: boolean;
}
interface Addon {
  id: string;
  name: string;
}
interface OpenLine {
  id: string;
  name: string;
  qty: number;
  acceptedAt: number | null;
  doneAt: number | null;
  addons?: Addon[];
  extraMinutes?: number;
  outAt?: number | null;
}
interface BoardEntry {
  id: string;
  number: number | null;
  name: string | null;
  state: "received" | "preparing" | "ready";
}

interface OpenOrder {
  id: string;
  label: string;
  lines: OpenLine[];
}
interface ParkedOrder {
  id: string;
  label: string;
  readyAt: number;
  lines: { id: string; name: string; qty: number }[];
}
interface Chosen {
  menuItemId: string;
  name: string;
  qty: number;
  note: string;
  /** What the dish can get on top, and the ids of what this order's dish gets. */
  choices: Addon[];
  addons: string[];
}

/**
 * Front of house books the dishes of one table as one order for the kitchen (before a till does it). The screen has no prices: the
 * switch that opens it can be given to someone who sees none.
 */
export function BookOrder({ role, go }: { role: string; go: (path: string) => void }) {
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "book-order-sites");
  const [chosen, setChosen] = useState<string | null>(null);
  const atTill = useAtTill();
  return (
    <>
      <ScreenHeader kicker={t("bookOrder.kicker")} title={t("bookOrder.title")} />
      <Body>
        <p className="fc-line__sub">{t("bookOrder.intro")}</p>
        <RecordGate record={sites}>
          {(loaded) => {
            const list = loaded!.filter((s) => !atTill.siteIds.includes(s.id));
            const siteId = chosen && list.some((s) => s.id === chosen) ? chosen : (list[0]?.id ?? "");
            return (
              <>
                {list.length > 1 ? (
                  <SelectField
                    label={t("bookOrder.site")}
                    value={siteId}
                    onChange={setChosen}
                    options={list.map((s) => ({ value: s.id, label: s.name }))}
                  />
                ) : null}
                {!siteId && atTill.all ? <Notice tone="info">{t("bookOrder.atTill")}</Notice> : null}
                {siteId ? <OrderForm key={siteId} siteId={siteId} seesOpen={seesOrders(role)} /> : null}
              </>
            );
          }}
        </RecordGate>
        <Actions>
          {seesOrders(role) ? (
            <Button variant="secondary" onClick={() => go("stock/orders")}>
              {t("bookOrder.history")}
            </Button>
          ) : null}
        </Actions>
      </Body>
    </>
  );
}

function boardState(state: BoardEntry["state"]): string {
  return state === "ready"
    ? t("bookOrder.board_ready")
    : state === "preparing"
      ? t("bookOrder.board_preparing")
      : t("bookOrder.board_received");
}

function OrderForm({ siteId, seesOpen }: { siteId: string; seesOpen: boolean }) {
  const [reload, setReload] = useState(0);
  const menu = useRecord<{ dishes: Dish[] }>(
    () => api<{ dishes: Dish[] }>(`/kitchen/orders/menu?siteId=${encodeURIComponent(siteId)}`),
    `book-menu-${siteId}`,
  );
  const open = useRecord<{ orders: OpenOrder[] }>(
    () =>
      seesOpen
        ? api<{ orders: OpenOrder[] }>(`/kitchen/orders/open?siteId=${encodeURIComponent(siteId)}`)
        : Promise.resolve({ orders: [] }),
    `book-open-${siteId}-${reload}`,
  );
  const parked = useRecord<{ orders: ParkedOrder[] }>(
    () =>
      seesOpen
        ? api<{ orders: ParkedOrder[] }>(`/kitchen/orders/parked?siteId=${encodeURIComponent(siteId)}`)
        : Promise.resolve({ orders: [] }),
    `book-parked-${siteId}-${reload}`,
  );
  const onBoard = useRecord<{ orders: BoardEntry[] }>(
    () =>
      seesOpen
        ? api<{ orders: BoardEntry[] }>(`/kitchen/orders/board?siteId=${encodeURIComponent(siteId)}`)
        : Promise.resolve({ orders: [] }),
    `book-board-${siteId}-${reload}`,
  );
  const [wanted, setWanted] = useState("");
  const [wantedDay, setWantedDay] = useState("");
  const [wantedError, setWantedError] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState("");
  const [guests, setGuests] = useState("");
  // The wait time screen: "" = as the kind decides (takeout is on it, the rest is not), or said either way; and a first name for it.
  const [board, setBoard] = useState("");
  const [boardName, setBoardName] = useState("");
  const [lines, setLines] = useState<Chosen[]>([]);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const add = (d: Dish) =>
    setLines((now) =>
      now.some((l) => l.menuItemId === d.id)
        ? now.map((l) => (l.menuItemId === d.id ? { ...l, qty: l.qty + 1 } : l))
        : [...now, { menuItemId: d.id, name: d.name, qty: 1, note: "", choices: d.addons ?? [], addons: [] }],
    );
  const less = (id: string) =>
    setLines((now) => now.flatMap((l) => (l.menuItemId !== id ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : [])));

  /** The guest has their order: it leaves the wait time screen. */
  async function handedOver(id: string) {
    setMessage(null);
    try {
      await api(`/kitchen/orders/${encodeURIComponent(id)}/handed-over?siteId=${encodeURIComponent(siteId)}`, { method: "POST" });
      setReload((n) => n + 1);
    } catch (err) {
      setMessage({ tone: "error", text: errorText(err) });
    }
  }

  /** Lets a parked order go to the kitchen now, or takes it off. */
  async function act(id: string, what: "release" | "cancel") {
    setMessage(null);
    try {
      const q = `siteId=${encodeURIComponent(siteId)}`;
      if (what === "release") await api(`/kitchen/orders/${encodeURIComponent(id)}/release?${q}`, { method: "POST" });
      else await api(`/kitchen/orders/${encodeURIComponent(id)}?${q}`, { method: "DELETE" });
      setReload((n) => n + 1);
    } catch (err) {
      setMessage({ tone: "error", text: errorText(err) });
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setLabelError(label.trim() ? null : t("bookOrder.needLabel"));
    // The wanted time is on this phone's clock, today unless a day is chosen; a minute of slack for a clock a little ahead.
    let readyAt: number | null = null;
    if (wantedDay && !wanted) {
      setWantedError(t("bookOrder.needTime"));
      return;
    }
    if (wanted) {
      const [h, m] = wanted.split(":").map(Number);
      const at = new Date();
      if (wantedDay) {
        const [y, mo, d] = wantedDay.split("-").map(Number);
        at.setFullYear(y ?? 0, (mo ?? 1) - 1, d ?? 1);
      }
      at.setHours(h ?? 0, m ?? 0, 0, 0);
      readyAt = at.getTime();
      if (readyAt < Date.now() - 60_000) {
        setWantedError(t("bookOrder.needFuture"));
        return;
      }
    }
    setWantedError(null);
    if (!label.trim()) return;
    if (lines.length === 0) return setMessage({ tone: "error", text: t("bookOrder.needDish") });
    setSending(true);
    try {
      await api("/kitchen/orders", {
        method: "POST",
        body: {
          siteId,
          label: label.trim(),
          ...(readyAt ? { readyAt } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(kind ? { kind } : {}),
          ...(Number(guests) >= 1 ? { guests: Math.floor(Number(guests)) } : {}),
          ...(board ? { board: board === "on" } : {}),
          ...(boardName.trim() ? { boardName: boardName.trim() } : {}),
          lines: lines.map((l) => ({
            menuItemId: l.menuItemId,
            qty: l.qty,
            ...(l.note.trim() ? { note: l.note.trim() } : {}),
            ...(l.addons.length ? { addons: l.addons } : {}),
          })),
        },
      });
      setMessage({
        tone: "info",
        text: readyAt
          ? t("bookOrder.sentLater", { label: label.trim(), time: moment(readyAt) })
          : t("bookOrder.sent", { label: label.trim() }),
      });
      setWanted("");
      setWantedDay("");
      setLabel("");
      setNote("");
      setKind("");
      setGuests("");
      setBoard("");
      setBoardName("");
      setLines([]);
      setReload((n) => n + 1);
    } catch (err) {
      setMessage({ tone: "error", text: errorText(err) });
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <RecordGate record={menu}>
        {(loaded) => {
          const dishes = loaded!.dishes;
          const categories = [...new Set(dishes.map((d) => d.category ?? ""))].sort((a, b) =>
            a === "" ? 1 : b === "" ? -1 : a.localeCompare(b),
          );
          return (
            <form onSubmit={(e) => void send(e)}>
              <TextField
                label={t("bookOrder.label")}
                value={label}
                onChange={setLabel}
                hint={t("bookOrder.labelHint")}
                error={labelError}
                required
              />
              <SelectField
                label={t("bookOrder.kind")}
                value={kind}
                onChange={setKind}
                options={[
                  { value: "", label: t("bookOrder.kindNone") },
                  { value: "dine_in", label: t("bookOrder.kindDineIn") },
                  { value: "takeout", label: t("bookOrder.kindTakeout") },
                ]}
              />
              <TextField label={t("bookOrder.guests")} type="number" value={guests} onChange={setGuests} />
              <SelectField
                label={t("bookOrder.board")}
                value={board}
                onChange={setBoard}
                options={[
                  { value: "", label: t("bookOrder.boardAuto") },
                  { value: "on", label: t("bookOrder.boardOn") },
                  { value: "off", label: t("bookOrder.boardOff") },
                ]}
              />
              {board === "off" ? null : (
                <TextField label={t("bookOrder.boardName")} value={boardName} onChange={setBoardName} hint={t("bookOrder.boardNameHint")} />
              )}
              <TextField label={t("bookOrder.wantedDay")} type="date" value={wantedDay} onChange={setWantedDay} />
              <TextField
                label={t("bookOrder.wanted")}
                type="time"
                value={wanted}
                onChange={setWanted}
                hint={t("bookOrder.wantedHint")}
                error={wantedError}
              />
              <h2>{t("bookOrder.dishes")}</h2>
              {dishes.length === 0 ? <p>{t("bookOrder.noDishes")}</p> : null}
              {categories.map((category) => (
                <section key={category}>
                  <h3>{category || t("bookOrder.noCategory")}</h3>
                  <Actions>
                    {dishes
                      .filter((d) => (d.category ?? "") === category)
                      .map((d) =>
                        d.soldOut ? (
                          <span key={d.id} className="fc-line__sub">
                            {t("bookOrder.soldOut", { name: d.name })}
                          </span>
                        ) : (
                          <Button key={d.id} variant="secondary" label={t("bookOrder.add", { name: d.name })} onClick={() => add(d)}>
                            {d.name}
                          </Button>
                        ),
                      )}
                  </Actions>
                </section>
              ))}
              <h2>{t("bookOrder.chosen")}</h2>
              {lines.length === 0 ? <p className="fc-line__sub">{t("bookOrder.nothing")}</p> : null}
              {lines.map((l) => (
                <div key={l.menuItemId}>
                  <Line label={t("bookOrder.line", { qty: l.qty, name: l.name })} value="" />
                  <TextField
                    label={t("bookOrder.lineNote", { name: l.name })}
                    value={l.note}
                    onChange={(v) => setLines((now) => now.map((x) => (x.menuItemId === l.menuItemId ? { ...x, note: v } : x)))}
                  />
                  <Actions>
                    {l.choices.map((a) => {
                      const on = l.addons.includes(a.id);
                      return (
                        <Button
                          key={a.id}
                          variant={on ? "primary" : "secondary"}
                          label={t(on ? "bookOrder.addonOff" : "bookOrder.addonOn", { addon: a.name, name: l.name })}
                          onClick={() =>
                            setLines((now) =>
                              now.map((x) =>
                                x.menuItemId === l.menuItemId
                                  ? { ...x, addons: on ? x.addons.filter((i) => i !== a.id) : [...x.addons, a.id] }
                                  : x,
                              ),
                            )
                          }
                        >
                          {a.name}
                        </Button>
                      );
                    })}
                    <Button variant="secondary" label={t("bookOrder.oneLess", { name: l.name })} onClick={() => less(l.menuItemId)}>
                      {t("bookOrder.one")}
                    </Button>
                  </Actions>
                </div>
              ))}
              <TextField label={t("bookOrder.note")} value={note} onChange={setNote} />
              {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
              <Actions>
                <Button type="submit" disabled={sending}>
                  {wanted ? t("bookOrder.sendLater") : t("bookOrder.send")}
                </Button>
              </Actions>
            </form>
          );
        }}
      </RecordGate>
      {seesOpen ? (
        <RecordGate record={parked}>
          {(loaded) =>
            loaded!.orders.length === 0 ? null : (
              <section>
                <h2>{t("bookOrder.parked")}</h2>
                {loaded!.orders.map((o) => (
                  <div key={o.id}>
                    <Line
                      label={o.label}
                      sub={t("bookOrder.parkedLine", {
                        time: moment(o.readyAt),
                        dishes: o.lines.map((l) => t("bookOrder.line", { qty: l.qty, name: l.name })).join(" · "),
                      })}
                      value=""
                    />
                    <Actions>
                      <Button
                        variant="secondary"
                        label={t("bookOrder.sendNowNamed", { label: o.label })}
                        onClick={() => void act(o.id, "release")}
                      >
                        {t("bookOrder.sendNow")}
                      </Button>
                      <Button
                        variant="secondary"
                        label={t("bookOrder.takeOffNamed", { label: o.label })}
                        onClick={() => void act(o.id, "cancel")}
                      >
                        {t("bookOrder.takeOff")}
                      </Button>
                    </Actions>
                  </div>
                ))}
              </section>
            )
          }
        </RecordGate>
      ) : null}
      {seesOpen ? (
        <RecordGate record={onBoard}>
          {(loaded) =>
            loaded!.orders.length === 0 ? null : (
              <section>
                <h2>{t("bookOrder.onBoard")}</h2>
                {loaded!.orders.map((o) => {
                  const who = o.name ?? t("bookOrder.boardNumber", { number: o.number ?? 0 });
                  return (
                    <div key={o.id}>
                      <Line label={who} sub={boardState(o.state)} value="" />
                      <Actions>
                        <Button variant="secondary" label={t("bookOrder.handedOverNamed", { who })} onClick={() => void handedOver(o.id)}>
                          {t("bookOrder.handedOver")}
                        </Button>
                      </Actions>
                    </div>
                  );
                })}
              </section>
            )
          }
        </RecordGate>
      ) : null}
      {seesOpen ? (
        <RecordGate record={open}>
          {(loaded) => (
            <section>
              <h2>{t("bookOrder.open")}</h2>
              {loaded!.orders.length === 0 ? <p className="fc-line__sub">{t("bookOrder.openNone")}</p> : null}
              {loaded!.orders.map((o) => (
                <Line
                  key={o.id}
                  label={o.label}
                  sub={o.lines
                    .map((l) =>
                      t("bookOrder.openLine", {
                        qty: l.qty,
                        name: l.addons?.length
                          ? t("bookOrder.withAddons", { name: l.name, addons: l.addons.map((a) => a.name).join(", ") })
                          : l.name,
                        state: l.outAt
                          ? t("bookOrder.stateOut")
                          : l.doneAt
                            ? t("bookOrder.stateDone")
                            : l.extraMinutes
                              ? t("bookOrder.stateWait", { count: l.extraMinutes })
                              : l.acceptedAt
                                ? t("bookOrder.stateAccepted")
                                : t("bookOrder.stateNew"),
                      }),
                    )
                    .join(" · ")}
                  value=""
                />
              ))}
            </section>
          )}
        </RecordGate>
      ) : null}
    </>
  );
}
