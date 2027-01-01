import { useCallback, useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField, textsOf, dateLocale } from "@foodcost/ui";
import { api, problemOf, type PeopleList, type Person, type Position, type Site } from "../api.ts";
import { dateName, dayName, today } from "../days.ts";
import { timesOf, type ShiftRequest, type TimeOff } from "../mine.ts";
import { loadSite, saveSite, type Shift } from "../roster.ts";
import en from "../locales/en/asks.json";
import { SwapAnswers } from "./Swaps.tsx";

const t = textsOf("shifts", en);
interface Publish {
  eventId: string;
  at: number;
  from: string;
  to: string;
  people: { staffId: string; seenAt: number | null }[];
}
interface Loaded {
  sites: Site[];
  people: Person[];
  positions: Position[];
  timeOff: TimeOff[];
  requests: ShiftRequest[];
  shifts: Shift[];
}
const atName = (at: number) =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);

/**
 * What waits for a planner: days off to approve or refuse, requests for open shifts, and who has confirmed
 * seeing the last publishes of a site. Also the way to one person's times and days off.
 */
export function Asks({ go }: { go: (path: string) => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [siteId, setSiteId] = useState(loadSite);
  const [publishes, setPublishes] = useState<Publish[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [person, setPerson] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [sites, people, positions, off, asked] = await Promise.all([
        api<Site[]>("/kitchen/sites"),
        api<PeopleList>("/kitchen/people"),
        api<Position[]>("/kitchen/positions"),
        api<{ timeOff: TimeOff[] }>(`/kitchen/time-off?from=${today()}`),
        api<{ requests: ShiftRequest[]; shifts: Shift[] }>("/kitchen/shift-requests"),
      ]);
      setData({ sites, people: people.people, positions, timeOff: off.timeOff, requests: asked.requests, shifts: asked.shifts });
      setSiteId((kept) => (sites.some((s) => s.id === kept) ? kept : (sites[0]?.id ?? "")));
      setPerson((kept) => kept || (people.people[0]?.id ?? ""));
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const ready = data !== null;
  useEffect(() => {
    if (!ready || !siteId) return;
    setPublishes(null);
    api<{ publishes: Publish[] }>(`/kitchen/roster/seen?siteId=${encodeURIComponent(siteId)}`).then(
      (r) => setPublishes(r.publishes),
      (e: unknown) => setError(problemOf(e).message),
    );
  }, [ready, siteId]);

  async function act(run: () => Promise<string>) {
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

  const header = <ScreenHeader kicker={t("asks.roster")} title={t("asks.title")} />;
  if (!data)
    return (
      <>
        {header}
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : (
            <p>{t("asks.loading")}</p>
          )}
        </Body>
      </>
    );
  const nameOf = (id: string) => data.people.find((p) => p.id === id)?.name ?? t("asks.someone");
  const waiting = data.timeOff.filter((r) => r.status === "asked");
  const decide = (r: TimeOff, approve: boolean) =>
    act(async () => {
      const done = await api<{ planned: number }>(`/kitchen/time-off/${r.id}/answer`, {
        method: "POST",
        body: { approve, answer: answers[r.id] ?? "" },
      });
      const name = nameOf(r.staffId);
      if (!approve) return t("asks.refused", { name });
      return done.planned > 0 ? t("asks.approvedStillPlanned", { name, count: done.planned }) : t("asks.approved", { name });
    });
  const answer = (r: ShiftRequest, accept: boolean) =>
    act(async () => {
      await api(`/kitchen/shift-requests/${r.id}/answer`, { method: "POST", body: { accept } });
      return accept ? t("asks.given", { name: nameOf(r.staffId) }) : t("asks.saidNo");
    });

  return (
    <>
      {header}
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}

        <SwapAnswers />

        <h2 className="fc-h2">{t("asks.daysOff")}</h2>
        {waiting.length === 0 ? <EmptyState>{t("asks.noDaysOff")}</EmptyState> : null}
        {waiting.map((r) => {
          const name = nameOf(r.staffId);
          const days = r.from === r.to ? dateName(r.from) : t("asks.fromTo", { from: dateName(r.from), to: dateName(r.to) });
          return (
            <div key={r.id} className="sh-template">
              <Line label={name} sub={r.note} value={days} status="attention" />
              <TextField
                label={t("asks.answerFor", { name })}
                value={answers[r.id] ?? ""}
                onChange={(v) => setAnswers((all) => ({ ...all, [r.id]: v }))}
              />
              <div className="fc-row">
                <Button disabled={busy} onClick={() => void decide(r, true)}>
                  {t("asks.approve", { name, days })}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void decide(r, false)}>
                  {t("asks.refuse", { name, days })}
                </Button>
              </div>
            </div>
          );
        })}

        <h2 className="fc-h2">{t("asks.openShifts")}</h2>
        {data.requests.length === 0 ? <EmptyState>{t("asks.noRequests")}</EmptyState> : null}
        {data.requests.map((r) => {
          const shift = data.shifts.find((s) => s.id === r.shiftId);
          if (!shift) return null;
          const values = { name: nameOf(r.staffId), day: dayName(shift.day), times: timesOf(shift) };
          const position = data.positions.find((p) => p.id === shift.positionId)?.name ?? t("asks.anyPosition");
          const site = data.sites.find((s) => s.id === shift.siteId)?.name;
          return (
            <div key={r.id} className="sh-template">
              <Line label={t("asks.wants", values)} sub={[position, site].filter(Boolean).join(" · ")} value="" status="attention" />
              <div className="fc-row">
                <Button disabled={busy} onClick={() => void answer(r, true)}>
                  {t("asks.yes", values)}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void answer(r, false)}>
                  {t("asks.no", values)}
                </Button>
              </div>
            </div>
          );
        })}

        <h2 className="fc-h2">{t("asks.seen")}</h2>
        {data.sites.length > 1 ? (
          <SelectField
            label={t("asks.site")}
            value={siteId}
            onChange={(id) => {
              setSiteId(id);
              saveSite(id);
            }}
            options={data.sites.map((s) => ({ value: s.id, label: s.name }))}
          />
        ) : null}
        {publishes === null ? (
          <p>{t("asks.loading")}</p>
        ) : publishes.length === 0 ? (
          <p className="fc-muted">{t("asks.neverPublished")}</p>
        ) : null}
        {(publishes ?? []).map((p) => (
          <section key={p.eventId} aria-label={t("asks.published", { at: atName(p.at), from: dateName(p.from), to: dateName(p.to) })}>
            <p className="sh-mark">{t("asks.published", { at: atName(p.at), from: dateName(p.from), to: dateName(p.to) })}</p>
            {p.people.length === 0 ? <EmptyState>{t("asks.toldNobody")}</EmptyState> : null}
            {[...p.people]
              .sort((a, b) => nameOf(a.staffId).localeCompare(nameOf(b.staffId)))
              .map((x) => (
                <Line
                  key={x.staffId}
                  label={nameOf(x.staffId)}
                  value={x.seenAt === null ? t("asks.notYet") : t("asks.hasSeen")}
                  {...(x.seenAt === null ? { status: "attention" as const } : {})}
                />
              ))}
          </section>
        ))}

        {data.people.length > 0 ? (
          <>
            <h2 className="fc-h2">{t("asks.aPerson")}</h2>
            <SelectField
              label={t("asks.person")}
              value={person}
              onChange={setPerson}
              options={data.people.filter((p) => !p.archived).map((p) => ({ value: p.id, label: p.name }))}
            />
          </>
        ) : null}
        <Actions>
          {person ? (
            <Button variant="secondary" onClick={() => go(`roster/times/${person}`)}>
              {t("asks.open")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("roster")}>
            {t("asks.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
