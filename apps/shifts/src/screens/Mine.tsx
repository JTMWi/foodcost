import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import type { Company } from "../App.tsx";
import { dateName, dayName, today } from "../days.ts";
import { clock, lookAhead, tellOf, timesOf, type MyRoster, type ToldShift } from "../mine.ts";
import en from "../locales/en/mine.json";

const t = textsOf("shifts", en);
/** What staff are told of a shift's times: an open-ended shift has only its start. */
const timesFor = (s: { startMin: number; endMin: number; hideEnd?: boolean }) =>
  s.hideEnd ? t("mine.from", { start: clock(s.startMin) }) : timesOf(s);

/**
 * A person's own screen: what the last publish changed for them, their shifts of the next six weeks, who
 * else works then, and the open shifts they can ask for. Only what was published is here.
 */
export function MyShifts({ company, go }: { company: Company; go: (path: string) => void }) {
  const [data, setData] = useState<MyRoster | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = today();

  const load = useCallback(async () => {
    const { from, to } = lookAhead(now);
    try {
      setData(await api<MyRoster>(`/kitchen/my/roster?from=${from}&to=${to}&today=${now}`));
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [now]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(run: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      setSaid(await run());
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const seen = (eventId: string) =>
    act(async () => {
      await api(`/kitchen/my/notices/${eventId}/seen`, { method: "POST" });
      return null;
    });
  const ask = (shiftId: string) =>
    act(async () => {
      await api(`/kitchen/my/shift-requests?today=${now}`, { method: "POST", body: { shiftId } });
      return t("mine.askedDone");
    });
  const takeBack = (id: string) =>
    act(async () => {
      await api(`/kitchen/my/shift-requests/${id}`, { method: "DELETE" });
      return t("mine.takenBack");
    });

  const header = <ScreenHeader kicker={company.name} title={t("mine.myShifts")} />;
  if (!data)
    return (
      <>
        {header}
        <Body>{error ? <Notice tone="error">{error}</Notice> : <p>{t("mine.loading")}</p>}</Body>
      </>
    );
  if (!data.me)
    return (
      <>
        {header}
        <Body>
          <p>{t("mine.notLinked")}</p>
        </Body>
      </>
    );
  const me = data.me.id;
  const { names } = data;
  const about = (s: ToldShift, who = false) =>
    [who && s.staffId ? names.staff[s.staffId] : null, s.positionId ? names.positions[s.positionId] : null, names.sites[s.siteId], s.note]
      .filter(Boolean)
      .join(" · ");
  const byDay = (a: ToldShift, b: ToldShift) => a.day.localeCompare(b.day) || a.startMin - b.startMin;
  const news = data.notices.filter((n) => n.seenAt === null);
  const requestOf = new Map(data.requests.map((r) => [r.shiftId, r]));

  return (
    <>
      {header}
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {said ? <Notice>{said}</Notice> : null}
        {news.map((n) => (
          <section key={n.eventId} className="sh-news" aria-label={t("mine.newRoster", { from: dateName(n.from), to: dateName(n.to) })}>
            <h2 className="fc-h2">{t("mine.newRoster", { from: dateName(n.from), to: dateName(n.to) })}</h2>
            <ul className="sh-list">
              {n.changes.map((c) => {
                const tell = tellOf(c, me);
                if (!tell) return null;
                const values = { day: dayName(tell.shift.day), times: timesFor(tell.shift) };
                return (
                  <li key={c.shiftId}>
                    {tell.kind === "new"
                      ? t("mine.new", values)
                      : tell.kind === "gone"
                        ? t("mine.gone", values)
                        : t("mine.changed", { ...values, wasDay: dayName(tell.was!.day), wasTimes: timesFor(tell.was!) })}
                  </li>
                );
              })}
            </ul>
            <Button disabled={busy} onClick={() => void seen(n.eventId)}>
              {t("mine.seen")}
            </Button>
          </section>
        ))}

        <h2 className="fc-h2">{t("mine.comingUp")}</h2>
        {data.shifts.length === 0 ? <p className="fc-muted">{t("mine.noShifts")}</p> : null}
        {[...data.shifts].sort(byDay).map((s) => (
          <Line key={s.id} label={dayName(s.day)} sub={about(s)} value={timesFor(s)} />
        ))}
        {data.colleagues.length > 0 ? (
          <details className="sh-filters">
            <summary>{t("mine.whoElse")}</summary>
            {[...data.colleagues].sort(byDay).map((s) => (
              <Line key={s.id} label={dayName(s.day)} sub={about(s, true)} value={timesFor(s)} />
            ))}
          </details>
        ) : null}

        {data.open.length > 0 ? (
          <>
            <h2 className="fc-h2">{t("mine.openShifts")}</h2>
            <p className="fc-muted">{t("mine.openShiftsHint")}</p>
            {[...data.open].sort(byDay).map((s) => {
              const request = requestOf.get(s.id);
              const values = { day: dayName(s.day), times: timesFor(s) };
              const state =
                request?.status === "asked"
                  ? t("mine.asked")
                  : request?.status === "refused"
                    ? t("mine.refused")
                    : request
                      ? t("mine.accepted")
                      : "";
              return (
                <div key={s.id} className="sh-template">
                  <Line label={`${values.day}, ${values.times}`} sub={about(s) || t("mine.anyPosition")} value={state} />
                  {!request ? (
                    <Button variant="secondary" disabled={busy} onClick={() => void ask(s.id)}>
                      {t("mine.askFor", values)}
                    </Button>
                  ) : request.status === "asked" ? (
                    <Button variant="secondary" disabled={busy} onClick={() => void takeBack(request.id)}>
                      {t("mine.takeBack", values)}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : null}

        <Actions>
          <Button variant="secondary" onClick={() => go("my/times")}>
            {t("mine.timesAndDaysOff")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
