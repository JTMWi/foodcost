import { useCallback, useEffect, useState } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  ButtonLink,
  Line,
  LinkLine,
  Notice,
  ScreenHeader,
  TextField,
  textsOf,
  type Status,
  dateLocale,
} from "@foodcost/ui";
import { api, changesPeople, problemOf, type TeamView } from "../api.ts";
import { addDays, dateName, dayName, today } from "../days.ts";
import { duration, timeOfDay, type Attendance, type DayLine, type Timesheet } from "../clocking.ts";
import { clock } from "../mine.ts";
import enClock from "../locales/en/clock.json";
import en from "../locales/en/timesheets.json";

const t = textsOf("shifts", en);
const tc = textsOf("shifts", enClock);
const kindName = (kind: string): string =>
  ({
    cancelled: tc("clock.kind.cancelled"),
    no_show: tc("clock.kind.no_show"),
    sick: tc("clock.kind.sick"),
    other: tc("clock.kind.other"),
  })[kind] ?? kind;
const weekTitle = (start: string) => t("timesheets.week", { from: dateName(start), to: dateName(addDays(start, 6)) });
const atName = (at: number) =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);

function Days({ lines }: { lines: DayLine[] }) {
  return (
    <>
      {lines.map((l) => {
        const notes = [
          l.flags.includes("no_clock") ? t("timesheets.noClock") : null,
          l.flags.includes("no_shift") ? t("timesheets.noShift") : null,
          l.flags.includes("open") ? t("timesheets.stillOpen") : null,
          l.absence ? t("timesheets.away", { kind: kindName(l.absence) }) : null,
        ].filter(Boolean);
        const status: Status | undefined = l.flags.length > 0 ? "attention" : undefined;
        return (
          <div key={l.day} className="sh-template">
            <Line
              label={dayName(l.day)}
              sub={notes.join(" · ") || undefined}
              value={t("timesheets.line", { planned: duration(l.plannedMin), worked: duration(l.workedMin) })}
              {...(status ? { status } : {})}
            />
            {l.shifts.map((s) => (
              <p key={s.id} className="fc-muted">
                {t("timesheets.planned", { planned: `${clock(s.startMin)}–${clock(s.endMin)}` })}
              </p>
            ))}
            {l.sessions.map((s) => (
              <p key={s.inAt} className="fc-muted">
                {s.outAt === null
                  ? t("timesheets.sessionOpen", { from: timeOfDay(s.inAt) })
                  : t("timesheets.session", {
                      from: timeOfDay(s.inAt),
                      to: timeOfDay(s.outAt),
                      break: duration(s.breakMin),
                      worked: duration(s.workedMin),
                    })}
                {s.corrected ? ` · ${t("timesheets.moved")}` : ""}
              </p>
            ))}
          </div>
        );
      })}
    </>
  );
}

/** Everyone's week for a manager, and the way to the export. */
export function TimesheetList({ week, go }: { week: string; go: (path: string) => void }) {
  const [sheets, setSheets] = useState<Timesheet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The people under the signed-in person: their weeks come first, and a button can leave the rest out. */
  const [team, setTeam] = useState<Set<string>>(new Set());
  const [onlyTeam, setOnlyTeam] = useState(false);
  useEffect(() => {
    api<TeamView>("/kitchen/my/team").then(
      (v) => setTeam(new Set(v.team.map((p) => p.id))),
      () => setTeam(new Set()),
    );
  }, []);
  const shown = (sheets ?? [])
    .filter((s) => !onlyTeam || team.has(s.staffId))
    .sort((a, b) => Number(team.has(b.staffId)) - Number(team.has(a.staffId)));
  useEffect(() => {
    setSheets(null);
    api<{ sheets: Timesheet[] }>(`/kitchen/timesheets?week=${week}`).then(
      (r) => setSheets(r.sheets),
      (e: unknown) => setError(problemOf(e).message),
    );
  }, [week]);
  const to = addDays(week, 6);
  return (
    <>
      <ScreenHeader kicker={t("timesheets.kicker")} title={t("timesheets.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <h2 className="fc-h2">{weekTitle(week)}</h2>
        <div className="fc-row">
          <Button variant="secondary" onClick={() => go(`timesheets/${addDays(week, -7)}`)}>
            {t("timesheets.previous")}
          </Button>
          <Button variant="secondary" onClick={() => go(`timesheets/${addDays(week, 7)}`)}>
            {t("timesheets.next")}
          </Button>
        </div>
        {team.size > 0 ? (
          <div className="fc-row">
            <Button variant="secondary" aria-pressed={onlyTeam} onClick={() => setOnlyTeam(!onlyTeam)}>
              {onlyTeam ? t("timesheets.everyone") : t("timesheets.onlyTeam")}
            </Button>
          </div>
        ) : null}
        {sheets === null && !error ? <p>{t("timesheets.loading")}</p> : null}
        {sheets?.length === 0 ? <EmptyState>{t("timesheets.nobody")}</EmptyState> : null}
        {shown.map((s) => (
          <LinkLine
            key={s.staffId}
            href={`#timesheets/${week}/${s.staffId}`}
            label={s.name}
            sub={t("timesheets.line", { planned: duration(s.plannedMin), worked: duration(s.workedMin) })}
            value={s.status === "approved" ? t("timesheets.approved") : t("timesheets.open")}
            {...(s.status === "approved"
              ? { status: "good" as const }
              : s.lines.some((l) => l.flags.length > 0)
                ? { status: "attention" as const }
                : {})}
            onOpen={() => go(`timesheets/${week}/${s.staffId}`)}
          />
        ))}
        <Actions>
          <ButtonLink href={`/api/kitchen/hours-export?from=${week}&to=${to}${onlyTeam ? "&team=1" : ""}`} variant="secondary">
            {t("timesheets.export")}
          </ButtonLink>
          <ButtonLink
            href={`/api/kitchen/hours-export?from=${week}&to=${to}&sep=semicolon${onlyTeam ? "&team=1" : ""}`}
            variant="secondary"
          >
            {t("timesheets.exportSemicolon")}
          </ButtonLink>
          <Button variant="secondary" onClick={() => go(`attendance/${week}`)}>
            {t("timesheets.attendance")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** One person's week: planned against worked, their remark, and the approval. */
export function TimesheetDetail({ week, staffId, role, go }: { week: string; staffId: string; role: string; go: (path: string) => void }) {
  const [sheet, setSheet] = useState<Timesheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setSheet((await api<{ sheet: Timesheet }>(`/kitchen/timesheets/${staffId}?week=${week}`)).sheet);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [staffId, week]);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(path: string, done: string) {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      await api(`/kitchen/timesheets/${staffId}/${path}`, { method: "POST", body: { week } });
      setSaid(done);
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const back = () => go(`timesheets/${week}`);
  if (!sheet)
    return (
      <>
        <ScreenHeader kicker={weekTitle(week)} title={t("timesheets.title")} />
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : (
            <p>{t("timesheets.loading")}</p>
          )}
        </Body>
      </>
    );
  return (
    <>
      <ScreenHeader kicker={weekTitle(sheet.weekStart)} title={sheet.name} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <Days lines={sheet.lines} />
        <Line total label={t("timesheets.total", { planned: duration(sheet.plannedMin), worked: duration(sheet.workedMin) })} value="" />
        <p>{sheet.remark ? `${t("timesheets.remark", { name: sheet.name })}: ${sheet.remark}` : t("timesheets.noRemark")}</p>
        {sheet.status === "approved" ? (
          <>
            <Notice>{t("timesheets.approvedBy", { at: atName(sheet.approvedAt ?? 0) })}</Notice>
            {changesPeople(role) ? (
              <Button variant="secondary" disabled={busy} onClick={() => void act("reopen", t("timesheets.reopenedDone"))}>
                {t("timesheets.reopen")}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            {sheet.notReady ? <Notice>{sheet.notReady}</Notice> : null}
            <Actions>
              <Button disabled={busy || sheet.notReady !== null} onClick={() => void act("approve", t("timesheets.approvedDone"))}>
                {t("timesheets.approve")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => go(`clock/${sheet.lines.find((l) => l.flags.length > 0)?.day ?? today()}/${sheet.staffId}`)}
              >
                {t("timesheets.fixTimes")}
              </Button>
            </Actions>
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={back}>
            {t("timesheets.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** A person's own hours: their week, a remark for the manager, and their own attendance figures. */
export function MyHours({ week, go }: { week: string; go: (path: string) => void }) {
  const [sheet, setSheet] = useState<Timesheet | null | "none">(null);
  const [mine, setMine] = useState<Attendance | null>(null);
  const [remark, setRemark] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await api<{ sheet: Timesheet | null }>(`/kitchen/my/timesheet?week=${week}`);
      setSheet(r.sheet ?? "none");
      setRemark(r.sheet?.remark ?? "");
      const t0 = today();
      const f = await api<{ people: Attendance[] }>(`/kitchen/my/attendance?from=${addDays(t0, -30)}&to=${t0}`);
      setMine(f.people[0] ?? null);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [week]);
  useEffect(() => {
    void load();
  }, [load]);
  async function save() {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      await api("/kitchen/my/timesheet/remark", { method: "PUT", body: { week, remark } });
      setSaid(t("timesheets.remarkSaved"));
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const header = <ScreenHeader kicker={weekTitle(week)} title={t("timesheets.mineTitle")} />;
  if (sheet === null)
    return (
      <>
        {header}
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : (
            <p>{t("timesheets.loading")}</p>
          )}
        </Body>
      </>
    );
  if (sheet === "none")
    return (
      <>
        {header}
        <Body>
          <p>{t("timesheets.mineNotLinked")}</p>
        </Body>
      </>
    );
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
        <div className="fc-row">
          <Button variant="secondary" onClick={() => go(`my/hours/${addDays(week, -7)}`)}>
            {t("timesheets.previous")}
          </Button>
          <Button variant="secondary" onClick={() => go(`my/hours/${addDays(week, 7)}`)}>
            {t("timesheets.next")}
          </Button>
        </div>
        <Days lines={sheet.lines} />
        <Line total label={t("timesheets.total", { planned: duration(sheet.plannedMin), worked: duration(sheet.workedMin) })} value="" />
        {sheet.status === "approved" ? (
          <Notice>{t("timesheets.approved")}</Notice>
        ) : (
          <>
            <TextField label={t("timesheets.myRemark")} hint={t("timesheets.myRemarkHint")} value={remark} onChange={setRemark} />
            <Button disabled={busy} onClick={() => void save()}>
              {t("timesheets.saveRemark")}
            </Button>
          </>
        )}
        {mine ? (
          <>
            <h2 className="fc-h2">{t("timesheets.myFigures")}</h2>
            <p>
              {t("timesheets.figures", {
                shifts: mine.shifts,
                away: mine.cancelled + mine.noShow + mine.sick + mine.other,
                earlyIn: mine.earlyIn,
                lateIn: mine.lateIn,
                earlyOut: mine.earlyOut,
                lateOut: mine.lateOut,
              })}
            </p>
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("my")}>
            {t("timesheets.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
