import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, LinkLine, Notice, ScreenHeader, TextField, serverText, textsOf, type Say } from "@foodcost/ui";
import { api, changesPeople, plansRoster, problemOf } from "../api.ts";
import { addDays, dateName, dayName, mondayOf } from "../days.ts";
import { Check, day as plainDay } from "../form.tsx";
import { loadSite } from "../roster.ts";
import en from "../locales/en/checks.json";

const t = textsOf("shifts", en);

export interface Finding {
  check: string;
  level: "block" | "warn";
  overridden: boolean;
  shiftId: string;
  staffId: string;
  day: string;
  message: string;
  say?: Say;
}
interface Override {
  shiftId: string;
  reason: string;
}
interface Checked {
  checked: boolean;
  blocked: number;
  findings: Finding[];
  overrides: Override[];
}
interface Late {
  eventId: string;
  shiftId: string;
  staffId: string;
  name: string;
  day: string;
  toldOn: string;
  kind: "late" | "owed";
  workingDays: number;
  notice: number;
}
interface Counters {
  students: { staffId: string; name: string; planned: number; elsewhere: number; total: number; limit: number; ordinary: boolean }[];
  extras: { staffId: string; name: string; days: number; limit: number }[];
  extraDays: { days: number; limit: number };
  overtime: { staffId: string; name: string; minutes: number; limitMinutes: number }[];
}
const hours = (minutes: number) => String(Math.round(minutes / 6) / 10);
const siteQuery = () => {
  const site = loadSite();
  return site ? `&siteId=${encodeURIComponent(site)}` : "";
};

/** The checks of one week at the site the roster is on: what blocks, what warns, who was told late, where everyone stands. */
export function Checks({
  role,
  day,
  go,
  dimona = true,
}: {
  role: string;
  day: string;
  go: (path: string) => void;
  /** False when the business hides the Dimona list. */
  dimona?: boolean;
}) {
  const from = mondayOf(day);
  const to = addDays(from, 6);
  const plans = plansRoster(role);
  const overrides = changesPeople(role);
  const [data, setData] = useState<Checked | null>(null);
  const [late, setLate] = useState<Late[]>([]);
  const [counters, setCounters] = useState<{ year: number; counters: Counters | null } | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ message: string; shiftId: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api<Checked>(`/kitchen/roster/checks?from=${from}&to=${to}${siteQuery()}`));
      if (plans) {
        setLate((await api<{ late: Late[] }>(`/kitchen/roster/late?from=${from}&to=${to}${siteQuery()}`)).late);
        setCounters(await api<{ year: number; counters: Counters | null }>(`/kitchen/roster/counters?year=${from.slice(0, 4)}`));
      }
    } catch (e) {
      setProblem({ message: problemOf(e).message, shiftId: null });
    }
  }, [from, to, plans]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  async function change(shiftId: string, send: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      await send();
      await load();
    } catch (e) {
      setProblem({ message: problemOf(e).message, shiftId });
    } finally {
      setBusy(false);
    }
  }

  // One block per shift: its findings, and one place to let it through.
  const shifts = new Map<string, Finding[]>();
  for (const f of data?.findings ?? []) shifts.set(f.shiftId, [...(shifts.get(f.shiftId) ?? []), f]);
  const c = counters?.counters;
  const empty = c && c.students.length === 0 && c.extras.length === 0 && c.overtime.length === 0;

  return (
    <>
      <ScreenHeader kicker={t("checks.roster")} title={t("checks.title")} />
      <Body>
        {problem && problem.shiftId === null ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        <h2 className="fc-h2">{t("checks.weekOf", { day: dateName(from) })}</h2>
        <Actions>
          <Button variant="secondary" onClick={() => go(`roster/checks/${addDays(from, -7)}`)}>
            {t("checks.previousWeek")}
          </Button>
          <Button variant="secondary" onClick={() => go(`roster/checks/${addDays(from, 7)}`)}>
            {t("checks.nextWeek")}
          </Button>
        </Actions>
        {!data ? (
          problem ? null : (
            <p>{t("checks.loading")}</p>
          )
        ) : !data.checked ? (
          <Notice>{t("checks.notChecked")}</Notice>
        ) : (
          <>
            <p className="fc-lead">{t("checks.lead")}</p>
            {shifts.size === 0 ? <p>{t("checks.nothing")}</p> : null}
            {[...shifts].map(([shiftId, list]) => {
              const first = list[0]!;
              const blocked = list.some((f) => f.level === "block" && !f.overridden);
              const kept = data.overrides.find((o) => o.shiftId === shiftId);
              const name = dayName(first.day);
              return (
                <section key={shiftId} className="sh-finding">
                  <LinkLine
                    href={`#roster/shift/${shiftId}`}
                    label={t("checks.openShift", { day: name })}
                    value=""
                    onOpen={() => go(`roster/shift/${shiftId}`)}
                  />
                  <ul>
                    {list.map((f) => (
                      <li key={f.check}>
                        <strong>
                          {f.level === "warn" ? t("checks.warning") : f.overridden ? t("checks.letThrough") : t("checks.blocks")}
                        </strong>{" "}
                        {serverText(f.message, f.say)}
                      </li>
                    ))}
                  </ul>
                  {kept ? <p className="fc-muted">{t("checks.letThroughBecause", { reason: kept.reason })}</p> : null}
                  {problem?.shiftId === shiftId ? (
                    <Notice tone="error" toast>
                      {problem.message}
                    </Notice>
                  ) : null}
                  {blocked && overrides ? (
                    <>
                      <TextField
                        label={t("checks.why", { day: name })}
                        hint={t("checks.whyHint")}
                        value={reasons[shiftId] ?? ""}
                        onChange={(v) => setReasons((all) => ({ ...all, [shiftId]: v }))}
                      />
                      <Actions>
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            void change(shiftId, () =>
                              api(`/kitchen/shifts/${shiftId}/override`, { method: "POST", body: { reason: reasons[shiftId] ?? "" } }),
                            )
                          }
                        >
                          {t("checks.letItThrough")}
                        </Button>
                      </Actions>
                    </>
                  ) : blocked ? (
                    <p className="fc-muted">{t("checks.askOwner")}</p>
                  ) : kept && overrides ? (
                    <Actions>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void change(shiftId, () => api(`/kitchen/shifts/${shiftId}/override`, { method: "DELETE" }))}
                      >
                        {t("checks.blockAgain")}
                      </Button>
                    </Actions>
                  ) : null}
                </section>
              );
            })}
            {late.length > 0 ? (
              <>
                <h2 className="fc-h2">{t("checks.toldLate")}</h2>
                <p className="fc-muted">{t("checks.toldLateLead")}</p>
                <ul>
                  {late.map((l) => (
                    <li key={`${l.eventId}|${l.shiftId}|${l.staffId}|${l.kind}`}>
                      {t(l.kind === "owed" ? "checks.owed" : "checks.late", {
                        name: l.name,
                        day: plainDay(l.day),
                        told: plainDay(l.toldOn),
                        days: l.workingDays,
                        notice: l.notice,
                      })}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {c ? (
              <>
                <h2 className="fc-h2">{t("checks.thisYear", { year: counters.year })}</h2>
                {empty ? <p>{t("checks.noCounters")}</p> : null}
                <ul>
                  {c.students.map((s) => (
                    <li key={`s${s.staffId}`}>
                      {t("checks.studentHours", { name: s.name, total: s.total, limit: s.limit })}
                      <span className="fc-muted">
                        {" "}
                        {t(s.ordinary ? "checks.studentOrdinary" : "checks.studentHoursSub", {
                          planned: s.planned,
                          elsewhere: s.elsewhere,
                        })}
                      </span>
                    </li>
                  ))}
                  {c.extras.map((e) => (
                    <li key={`e${e.staffId}`}>{t("checks.extraDays", { name: e.name, days: e.days, limit: e.limit })}</li>
                  ))}
                  {c.extraDays.days > 0 ? (
                    <li>{t("checks.businessExtraDays", { days: c.extraDays.days, limit: c.extraDays.limit })}</li>
                  ) : null}
                  {c.overtime.map((o) => (
                    <li key={`o${o.staffId}`}>
                      {t("checks.overtime", { name: o.name, hours: hours(o.minutes), limit: hours(o.limitMinutes) })}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </>
        )}
        <Actions>
          {plans && dimona ? (
            <Button variant="secondary" onClick={() => go(`dimona/${from}`)}>
              {t("checks.dimona")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("roster/rules")}>
            {t("checks.rules")}
          </Button>
          <Button variant="secondary" onClick={() => go(`roster/week/${from}`)}>
            {t("checks.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

interface Rule {
  id: string;
  value: number;
  from: string;
  what: string;
  source: string;
  checked: string;
  doubt?: string;
}
interface Switch {
  id: string;
  level: "block" | "warn";
  on: boolean;
}
const checkNames = (): Record<string, string> => ({
  no_contract: t("checks.name.no_contract"),
  student_contract: t("checks.name.student_contract"),
  student_enrolment: t("checks.name.student_enrolment"),
  student_hours: t("checks.name.student_hours"),
  student_hours_near: t("checks.name.student_hours_near"),
  flexi_framework: t("checks.name.flexi_framework"),
  flexi_ok: t("checks.name.flexi_ok"),
  minor_late: t("checks.name.minor_late"),
  minor_sundays: t("checks.name.minor_sundays"),
  extra_third_day: t("checks.name.extra_third_day"),
  extra_days_person: t("checks.name.extra_days_person"),
  extra_days_business: t("checks.name.extra_days_business"),
  extra_short: t("checks.name.extra_short"),
  rest_daily: t("checks.name.rest_daily"),
  rest_weekly: t("checks.name.rest_weekly"),
  break_missing: t("checks.name.break_missing"),
  short_shift: t("checks.name.short_shift"),
  late_notice: t("checks.name.late_notice"),
  overtime: t("checks.name.overtime"),
  dimona_unfiled: t("checks.name.dimona_unfiled"),
});
/**
 * Every limit the checks use, with where it comes from: so nobody has to take a number on trust. And which
 * checks are on: an owner or admin can switch each off for the business.
 */
export function Rules({ role, go }: { role: string; go: (path: string) => void }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [switches, setSwitches] = useState<Switch[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const owner = changesPeople(role);
  useEffect(() => {
    api<{ rules: Rule[]; checks?: Switch[] }>("/kitchen/roster/rules").then(
      (r) => {
        setRules(r.rules);
        setSwitches(r.checks ?? []);
      },
      (e: unknown) => setProblem(problemOf(e).message),
    );
  }, []);
  /** The whole list of what is off goes at once; the screen shows the change only when the server kept it. */
  async function flip(id: string, on: boolean) {
    const next = switches.map((x) => (x.id === id ? { ...x, on } : x));
    setBusy(true);
    setProblem(null);
    try {
      await api("/kitchen/roster/checks", { method: "PUT", body: { off: next.filter((x) => !x.on).map((x) => x.id) } });
      setSwitches(next);
    } catch (e) {
      setProblem(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const names = checkNames();
  const off = switches.filter((x) => !x.on).map((x) => names[x.id] ?? x.id);
  return (
    <>
      <ScreenHeader kicker={t("checks.roster")} title={t("checks.rulesTitle")} />
      <Body>
        {problem ? (
          <Notice tone="error" toast>
            {problem}
          </Notice>
        ) : null}
        {!rules ? (
          problem ? null : (
            <p>{t("checks.loading")}</p>
          )
        ) : rules.length === 0 ? (
          <p>{t("checks.noRules")}</p>
        ) : (
          <>
            <h2 className="fc-h2">{t("checks.switches")}</h2>
            {owner ? (
              <>
                <p className="fc-muted">{t("checks.switchesLead")}</p>
                {switches.map((x) => (
                  <Check
                    key={x.id}
                    label={names[x.id] ?? x.id}
                    hint={x.level === "block" ? t("checks.switchBlock") : t("checks.switchWarn")}
                    checked={x.on}
                    disabled={busy}
                    onChange={(on) => void flip(x.id, on)}
                  />
                ))}
              </>
            ) : (
              <p className="fc-muted">
                {off.length === 0 ? t("checks.switchesAllOn") : t("checks.switchesReadOnly", { names: off.join(", ") })}
              </p>
            )}
            <h2 className="fc-h2">{t("checks.rulesTitle")}</h2>
            <p className="fc-lead">{t("checks.rulesLead")}</p>
            {rules.map((r) => (
              <section key={`${r.id}|${r.from}`} className="sh-finding">
                <p>
                  <strong>{r.what}</strong>
                </p>
                <p>{t("checks.ruleValue", { value: r.value, from: plainDay(r.from) })}</p>
                <p className="fc-muted">{t("checks.ruleSource", { source: r.source, checked: plainDay(r.checked) })}</p>
                {r.doubt ? <Notice>{t("checks.ruleDoubt", { doubt: r.doubt })}</Notice> : null}
              </section>
            ))}
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("roster/checks")}>
            {t("checks.backToChecks")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** On the roster: how the days on the screen stand with the checks, and the way to them. Shows nothing until it knows. */
export function ChecksLine({
  from,
  to,
  siteId,
  version,
  go,
  onBlocked,
}: {
  from: string;
  to: string;
  siteId: string;
  version: number;
  go: (path: string) => void;
  /** Told which shifts a check stops (not let through), so the roster can mark them. */
  onBlocked?: (shiftIds: string[]) => void;
}) {
  const [data, setData] = useState<Checked | null>(null);
  useEffect(() => {
    let live = true;
    api<Checked>(`/kitchen/roster/checks?from=${from}&to=${to}&siteId=${encodeURIComponent(siteId)}`).then(
      (d) => {
        if (!live) return;
        setData(d);
        onBlocked?.([...new Set(d.findings.filter((f) => f.level === "block" && !f.overridden).map((f) => f.shiftId))]);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // The roster hands in a state setter, which never changes.
  }, [from, to, siteId, version, onBlocked]);
  if (!data?.checked) return null;
  const warnings = data.findings.filter((f) => f.level === "warn").length;
  return (
    <Button variant="secondary" onClick={() => go(`roster/checks/${from}`)}>
      {data.blocked > 0
        ? t("checks.line", { count: data.blocked })
        : warnings > 0
          ? t("checks.lineWarnings", { count: warnings })
          : t("checks.lineNone")}
    </Button>
  );
}

interface Reminders {
  dimona: unknown[];
  flexiOk: { staffId: string; name: string; quarter: string }[];
  expiring: { staffId: string; name: string; kind: string; to: string }[];
  blocked: number;
}
/** On the first screen, for planners: what should not be forgotten. Shows nothing when there is nothing. */
export function RemindersList({ role, go }: { role: string; go: (path: string) => void }) {
  const [r, setR] = useState<Reminders | null>(null);
  useEffect(() => {
    api<{ reminders: Reminders | null }>("/kitchen/roster/reminders").then(
      (d) => setR(d.reminders),
      () => undefined,
    );
  }, []);
  if (!r) return null;
  const papers = (staffId: string) => (changesPeople(role) ? `people/${staffId}/papers` : "people");
  const kinds: Record<string, string> = {
    student_contract: t("checks.kind.student_contract"),
    enrolment: t("checks.kind.enrolment"),
    flexi_framework: t("checks.kind.flexi_framework"),
    contract: t("checks.kind.contract"),
  };
  return (
    <>
      {r.dimona.length > 0 ? (
        <LinkLine
          href="#dimona"
          label={t("checks.remindDimona", { count: r.dimona.length })}
          sub={t("checks.remindDimonaSub")}
          value=""
          onOpen={() => go("dimona")}
        />
      ) : null}
      {r.blocked > 0 ? (
        <LinkLine
          href="#roster/checks"
          label={t("checks.remindBlocked", { count: r.blocked })}
          sub={t("checks.remindBlockedSub")}
          value=""
          onOpen={() => go("roster/checks")}
        />
      ) : null}
      {r.flexiOk.map((f) => (
        <LinkLine
          key={`${f.staffId}|${f.quarter}`}
          href={`#${papers(f.staffId)}`}
          label={t("checks.remindFlexi", { name: f.name, quarter: f.quarter })}
          sub={t("checks.remindFlexiSub")}
          value=""
          onOpen={() => go(papers(f.staffId))}
        />
      ))}
      {r.expiring.map((e) => (
        <LinkLine
          key={`${e.staffId}|${e.kind}|${e.to}`}
          href={`#${papers(e.staffId)}`}
          label={t("checks.remindExpiring", { name: e.name, kind: kinds[e.kind] ?? t("checks.kind.other"), day: plainDay(e.to) })}
          sub={t("checks.remindExpiringSub")}
          value=""
          onOpen={() => go(papers(e.staffId))}
        />
      ))}
    </>
  );
}
