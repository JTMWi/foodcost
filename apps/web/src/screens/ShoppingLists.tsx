import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Check, Line, Notice, Stepper, TextAreaField, TextField, textsOf, useAttemptId } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/mealplan.json";

const t = textsOf("web", en);

interface Summary {
  id: string;
  from: string;
  status: "open" | "done";
  note: string | null;
  lines: number;
  ticked: number;
}
interface TripLine {
  id: string;
  name: string;
  vendorName: string;
  unit: string;
  need: number;
  packs: string;
  step: number;
  bought: number;
  note: string | null;
}
interface Trip extends Summary {
  items: TripLine[];
  stockOn: boolean;
  mayShop: boolean;
  mayNote: boolean;
  mayMake: boolean;
  changes: { added: number; changed: number; removed: number } | null;
}

const amount = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
/** How often an open list looks at the server again, so a second shopper's ticks turn up. */
const POLL_MS = 5000;

/** The saved shopping lists of the site: make one from the week on show, open one to shop with it. */
export function ShoppingLists({ siteId, from, mayMake }: { siteId: string; from: string; mayMake: boolean }) {
  const [lists, setLists] = useState<Summary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setLists(await api<Summary[]>(`/kitchen/mealplan/lists?siteId=${encodeURIComponent(siteId)}`));
    } catch (e) {
      setError(errorText(e));
    }
  }, [siteId]);
  useEffect(() => {
    void load();
  }, [load, open]);
  async function save() {
    setError(null);
    try {
      const r = await api<{ id: string }>("/kitchen/mealplan/lists", { method: "POST", body: { siteId, from } });
      setOpen(r.id);
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <section className="fc-mealplan__lists" aria-label={t("mealplan.lists.title")}>
      <h2>{t("mealplan.lists.title")}</h2>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {open ? (
        <ShoppingTrip key={open} id={open} onClose={() => setOpen(null)} />
      ) : (
        <>
          <p className="fc-line__sub">{t("mealplan.lists.intro")}</p>
          {mayMake ? (
            <p className="fc-mealplan__shopactions">
              <Button variant="secondary" onClick={() => void save()}>
                {t("mealplan.lists.save")}
              </Button>
            </p>
          ) : null}
          {lists && lists.length === 0 ? <p>{t("mealplan.lists.none")}</p> : null}
          {(lists ?? []).map((l) => (
            <div key={l.id} className="fc-mealplan__listrow">
              <Line
                label={<strong>{t("mealplan.lists.week", { day: l.from })}</strong>}
                sub={[
                  t("mealplan.lists.progress", { done: l.ticked, count: l.lines }),
                  l.status === "done" ? t("mealplan.lists.done") : "",
                  l.note ?? "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value=""
              />
              <Button variant="secondary" onClick={() => setOpen(l.id)} label={t("mealplan.lists.openWeek", { day: l.from })}>
                {t("mealplan.lists.open")}
              </Button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** One saved list in use: tick what was bought, change the amount, add notes. Looks at the server every few seconds while it is open. */
function ShoppingTrip({ id, onClose }: { id: string; onClose: () => void }) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const busy = useRef(0);
  const attempt = useAttemptId();
  const path = `/kitchen/mealplan/lists/${id}`;
  const load = useCallback(async () => {
    try {
      const d = await api<Trip>(path);
      if (busy.current === 0) setTrip(d);
    } catch (e) {
      setError(errorText(e));
    }
  }, [path]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function act(fn: () => Promise<void>) {
    busy.current++;
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      busy.current--;
    }
    await load();
  }
  const edit = (lineId: string, change: Partial<TripLine>) =>
    setTrip((d) => (d ? { ...d, items: d.items.map((l) => (l.id === lineId ? { ...l, ...change } : l)) } : d));
  const buy = (line: TripLine, bought: number) => {
    edit(line.id, { bought });
    void act(async () => {
      const r = await api<{ notInStock: boolean }>(`${path}/lines/${line.id}`, {
        method: "PUT",
        body: { bought, eventId: attempt.idFor({ line: line.id, bought }) },
      });
      attempt.settled();
      setInfo(r.notInStock ? t("mealplan.trip.notInStock", { name: line.name }) : null);
    });
  };
  const saveNote = (line: TripLine, note: string) =>
    act(async () => {
      await api(`${path}/lines/${line.id}`, { method: "PUT", body: { note } });
    });
  const saveListNote = (note: string) =>
    act(async () => {
      await api(path, { method: "PUT", body: { note } });
    });

  if (!trip) return error ? <Notice tone="error">{error}</Notice> : <p>{t("mealplan.trip.loading")}</p>;
  const sections = [...new Set(trip.items.map((l) => l.vendorName))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  const moves = trip.changes ? trip.changes.added + trip.changes.changed + trip.changes.removed : 0;
  return (
    <div className="fc-mealplan__trip">
      <p className="fc-mealplan__shopactions">
        <Button variant="secondary" onClick={onClose}>
          {t("mealplan.trip.back")}
        </Button>
      </p>
      <h3>{t("mealplan.lists.week", { day: trip.from })}</h3>
      <p className="fc-line__sub" role="status">
        {t("mealplan.lists.progress", { done: trip.ticked, count: trip.lines })}
        {trip.status === "done" ? ` · ${t("mealplan.lists.done")}` : ""}
      </p>
      {!trip.stockOn ? <p className="fc-line__sub">{t("mealplan.trip.stockOff")}</p> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {info ? <Notice>{info}</Notice> : null}
      {moves > 0 && trip.mayMake ? (
        <Notice>
          {t("mealplan.trip.planChanged")}{" "}
          <Button
            variant="secondary"
            onClick={() =>
              void act(async () => {
                await api(`${path}/refresh`, { method: "POST", body: {} });
              })
            }
          >
            {t("mealplan.trip.refresh")}
          </Button>
        </Notice>
      ) : moves > 0 ? (
        <Notice>{t("mealplan.trip.planChangedAsk")}</Notice>
      ) : null}
      {trip.mayNote ? (
        <TextAreaField
          label={t("mealplan.trip.listNote")}
          value={trip.note ?? ""}
          rows={2}
          onChange={(v) => setTrip({ ...trip, note: v })}
          onBlur={() => void saveListNote(trip.note ?? "")}
        />
      ) : trip.note ? (
        <p>{trip.note}</p>
      ) : null}
      {sections.map((vendor) => (
        <div key={vendor} className="fc-mealplan__shopgroup">
          <h3>{vendor || t("mealplan.shop.noSupplier")}</h3>
          {trip.items
            .filter((l) => l.vendorName === vendor)
            .map((l) => (
              <div key={l.id} className="fc-mealplan__tripline">
                <Check
                  label={l.name}
                  hint={[t("mealplan.trip.toBuy", { amount: `${amount(l.need)} ${l.unit}` }), l.packs].filter(Boolean).join(" · ")}
                  checked={l.bought > 0}
                  disabled={!trip.mayShop}
                  onChange={(on) => buy(l, on ? l.need : 0)}
                />
                {trip.mayShop ? (
                  <div className="fc-mealplan__bought">
                    <Stepper
                      label={t("mealplan.trip.bought", { name: l.name })}
                      value={l.bought}
                      step={l.step}
                      format={amount}
                      onChange={(v) => buy(l, v)}
                    />
                    <span className="fc-line__sub">{l.unit}</span>
                  </div>
                ) : l.bought > 0 ? (
                  <span className="fc-line__sub">{t("mealplan.trip.boughtRead", { amount: `${amount(l.bought)} ${l.unit}` })}</span>
                ) : null}
                {trip.mayNote ? (
                  <TextField
                    label={t("mealplan.trip.lineNote", { name: l.name })}
                    value={l.note ?? ""}
                    onChange={(v) => edit(l.id, { note: v })}
                    onBlur={() => void saveNote(l, l.note ?? "")}
                  />
                ) : l.note ? (
                  <span className="fc-line__sub">{l.note}</span>
                ) : null}
              </div>
            ))}
        </div>
      ))}
      <p className="fc-mealplan__shopactions">
        {trip.mayNote ? (
          <Button
            variant="secondary"
            onClick={() =>
              void act(async () => {
                await api(path, { method: "PUT", body: { status: trip.status === "done" ? "open" : "done" } });
              })
            }
          >
            {trip.status === "done" ? t("mealplan.trip.reopen") : t("mealplan.trip.finish")}
          </Button>
        ) : null}
        {trip.mayMake && !asking ? (
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {t("mealplan.trip.delete")}
          </Button>
        ) : null}
      </p>
      {asking ? (
        <Notice>
          {t("mealplan.trip.deleteAsk")}{" "}
          <Button
            variant="secondary"
            onClick={() =>
              void act(async () => {
                await api(path, { method: "DELETE" });
                onClose();
              })
            }
          >
            {t("mealplan.trip.deleteYes")}
          </Button>{" "}
          <Button variant="secondary" onClick={() => setAsking(false)}>
            {t("mealplan.trip.deleteNo")}
          </Button>
        </Notice>
      ) : null}
    </div>
  );
}
