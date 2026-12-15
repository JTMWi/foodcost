import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf, type PeopleList } from "../api.ts";
import { dateName, today, weekdayName } from "../days.ts";
import type { Availability, TimeOff } from "../mine.ts";
import en from "../locales/en/times.json";

const t = textsOf("shifts", en);
type Problem = { message: string; field: string | null };
const WEEKDAYS = ["0", "1", "2", "3", "4", "5", "6"] as const;

/** One entry in words: "Can't work every Monday from 4 Jan 2027". */
export function entryText(a: Availability): string {
  const kind = a.kind === "unavailable" ? t("times.cant") : t("times.can");
  if (a.day !== null) return t("times.oneDay", { kind, day: dateName(a.day) });
  const values = {
    kind,
    weekday: weekdayName(a.weekday ?? 0),
    from: a.startsOn ? dateName(a.startsOn) : "",
    until: a.endsOn ? dateName(a.endsOn) : "",
  };
  if (a.startsOn && a.endsOn) return t("times.everyWeekFromUntil", values);
  if (a.startsOn) return t("times.everyWeekFrom", values);
  if (a.endsOn) return t("times.everyWeekUntil", values);
  return t("times.everyWeek", values);
}

/**
 * When a person can work and their days off: their own (`staffId` null, any role), or someone's as a planner
 * sees and writes it. A planner's days off are approved at once; a person's own wait for an answer.
 */
export function TimesForm({ staffId, go }: { staffId: string | null; go: (path: string) => void }) {
  const mine = staffId === null;
  const [data, setData] = useState<{ name: string | null; linked: boolean; availability: Availability[]; timeOff: TimeOff[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Availability["kind"]>("unavailable");
  const [when, setWhen] = useState<"day" | "week">("day");
  const [day, setDay] = useState("");
  const [weekday, setWeekday] = useState<(typeof WEEKDAYS)[number]>("0");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const base = mine ? "/kitchen/my" : "/kitchen";

  const load = useCallback(async () => {
    try {
      if (staffId === null) {
        const own = await api<{ me: { name: string } | null; availability: Availability[]; timeOff: TimeOff[] }>(
          "/kitchen/my/availability",
        );
        setData({ name: null, linked: own.me !== null, availability: own.availability, timeOff: own.timeOff });
      } else {
        const id = encodeURIComponent(staffId);
        const [a, off, people] = await Promise.all([
          api<{ availability: Availability[] }>(`/kitchen/availability?staffId=${id}`),
          api<{ timeOff: TimeOff[] }>(`/kitchen/time-off?staffId=${id}`),
          api<PeopleList>("/kitchen/people"),
        ]);
        setData({
          name: people.people.find((p) => p.id === staffId)?.name ?? null,
          linked: true,
          availability: a.availability,
          timeOff: off.timeOff,
        });
      }
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [staffId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(run: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    setProblem(null);
    setError(null);
    try {
      await run();
      done?.();
      await load();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  const who = mine ? {} : { staffId };
  const add = () =>
    act(
      () =>
        api(`${base}/availability`, {
          method: "POST",
          body: {
            ...who,
            kind,
            ...(when === "day" ? { day } : { weekday: Number(weekday), startsOn: startsOn || null, endsOn: endsOn || null }),
            start: start || null,
            end: end || null,
            note,
          },
        }),
      () => {
        setDay("");
        setStart("");
        setEnd("");
        setNote("");
      },
    );
  const askOff = () =>
    act(
      () => api(`${base}/time-off`, { method: "POST", body: { ...who, from, to: to || null, note: reason } }),
      () => {
        setFrom("");
        setTo("");
        setReason("");
      },
    );

  const title = mine ? t("times.mine") : t("times.of", { name: data?.name ?? "" });
  const header = <ScreenHeader kicker={mine ? t("times.myShifts") : t("times.roster")} title={title} />;
  const back = () => go(mine ? "my" : "roster/asks");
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
            <p>{t("times.loading")}</p>
          )}
        </Body>
      </>
    );
  if (!data.linked)
    return (
      <>
        {header}
        <Body>
          <p>{t("times.notLinked")}</p>
        </Body>
      </>
    );
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  const FIELDS = ["kind", "day", "weekday", "startsOn", "endsOn", "start", "end", "note", "from", "to"];
  const placed = problem?.field != null && FIELDS.includes(problem.field) && !(problem.field === "day" && when === "week");
  const statusNames = { asked: t("times.asked"), approved: t("times.approved"), refused: t("times.refused") };
  const now = today();
  const upcoming = data.timeOff.filter((r) => r.to >= now);

  return (
    <>
      {header}
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {problem && !placed ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        <p className="fc-lead">{mine ? t("times.lead") : t("times.leadPlanner")}</p>
        {data.availability.length === 0 ? <p className="fc-muted">{t("times.nothingYet")}</p> : null}
        {data.availability.map((a) => {
          const entry = entryText(a);
          return (
            <div key={a.id} className="sh-template">
              <Line label={entry} sub={a.note} value={a.start && a.end ? `${a.start}–${a.end}` : t("times.allDay")} />
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void act(() => api(`${base}/availability/${a.id}`, { method: "DELETE" }))}
              >
                {t("times.delete", { entry })}
              </Button>
            </div>
          );
        })}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <SelectField<Availability["kind"]>
            label={t("times.what")}
            value={kind}
            onChange={setKind}
            options={[
              { value: "unavailable", label: t("times.cant") },
              { value: "available", label: t("times.can") },
            ]}
            error={at("kind")}
          />
          <SelectField<"day" | "week">
            label={t("times.when")}
            value={when}
            onChange={setWhen}
            options={[
              { value: "day", label: t("times.onOneDay") },
              { value: "week", label: t("times.everyWeekOn") },
            ]}
          />
          {when === "day" ? (
            <TextField label={t("times.day")} type="date" value={day} onChange={setDay} error={at("day")} />
          ) : (
            <>
              <SelectField
                label={t("times.weekday")}
                value={weekday}
                onChange={setWeekday}
                options={WEEKDAYS.map((w) => ({ value: w, label: weekdayName(Number(w)) }))}
                error={at("weekday")}
              />
              <TextField label={t("times.fromDay")} type="date" value={startsOn} onChange={setStartsOn} error={at("startsOn")} />
              <TextField label={t("times.untilDay")} type="date" value={endsOn} onChange={setEndsOn} error={at("endsOn")} />
            </>
          )}
          <div className="fc-row">
            <TextField label={t("times.fromTime")} type="time" value={start} onChange={setStart} error={at("start")} />
            <TextField label={t("times.untilTime")} type="time" value={end} onChange={setEnd} error={at("end")} />
          </div>
          <p className="fc-muted">{t("times.timesHint")}</p>
          <TextField label={t("times.note")} value={note} onChange={setNote} error={at("note")} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {t("times.add")}
            </Button>
          </Actions>
        </form>

        <h2 className="fc-h2">{t("times.daysOff")}</h2>
        <p className="fc-muted">{mine ? t("times.daysOffLead") : t("times.daysOffLeadPlanner")}</p>
        {upcoming.length === 0 ? <p className="fc-muted">{t("times.noDaysOff")}</p> : null}
        {upcoming.map((r) => {
          const days = r.from === r.to ? dateName(r.from) : t("times.fromTo", { from: dateName(r.from), to: dateName(r.to) });
          return (
            <div key={r.id} className="sh-template">
              <Line
                label={days}
                sub={[r.note, r.answer].filter(Boolean).join(" · ")}
                value={statusNames[r.status]}
                {...(r.status === "asked" ? { status: "attention" as const } : {})}
              />
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void act(() => api(`${base}/time-off/${r.id}`, { method: "DELETE" }))}
              >
                {t("times.takeBack", { days })}
              </Button>
            </div>
          );
        })}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askOff();
          }}
        >
          <TextField label={t("times.firstDay")} type="date" value={from} onChange={setFrom} error={at("from")} />
          <TextField label={t("times.lastDay")} type="date" value={to} onChange={setTo} error={at("to")} />
          <TextField label={mine ? t("times.reason") : t("times.reasonPlanner")} value={reason} onChange={setReason} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {mine ? t("times.ask") : t("times.writeDown")}
            </Button>
            <Button variant="secondary" onClick={back}>
              {t("times.back")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
