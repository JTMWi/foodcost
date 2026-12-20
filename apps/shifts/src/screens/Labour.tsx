import { useEffect, useState } from "react";
import { Actions, Button, ButtonLink, Notice, TextField, numberFormatter, textsOf } from "@foodcost/ui";
import { api, problemOf, type TeamView } from "../api.ts";
import { addDays, dayName, hoursOf, mondayOf } from "../days.ts";
import en from "../locales/en/labour.json";

const t = textsOf("shifts", en);

interface Week {
  minutes: number;
  openMinutes: number;
  cents: number | null;
  hidden: boolean;
  noWage: number;
  days: { day: string; cents: number | null }[];
  budget: Status | null;
  sales: {
    cents: number | null;
    plannedPercent: number | null;
    worked: { cents: number | null; minutes: number; approved: number; percent: number | null };
  };
}
interface Limit {
  limitMinutes: number;
  usedMinutes: number;
  over: boolean;
}
interface Status {
  hours: Limit | null;
  money: { limitCents: number; usedCents: number | null; over: boolean | null } | null;
  positions: (Limit & { id: string })[];
  kinds: (Limit & { kind: Kind })[];
}
interface Budget {
  hours: number | null;
  cents: number | null;
  positions: Record<string, number>;
  kinds: Partial<Record<Kind, number>>;
}
const hoursText = (minutes: number) => {
  const h = hoursOf(minutes);
  return h.minutes ? `${h.hours} h ${String(h.minutes).padStart(2, "0")}` : `${h.hours} h`;
};
const typedNumber = (v: string | undefined): number | null => (v?.trim() ? Number(v.replace(",", ".")) : null);
type Kind = "OTH" | "STU" | "FLX" | "EXT";
const KINDS: Kind[] = ["OTH", "STU", "FLX", "EXT"];
const KIND_WORDS = (): Record<Kind, string> => ({
  OTH: t("labour.kind_OTH"),
  STU: t("labour.kind_STU"),
  FLX: t("labour.kind_FLX"),
  EXT: t("labour.kind_EXT"),
});

const KIND_NAMES = (): Record<Kind, string> => ({
  OTH: t("labour.name_OTH"),
  STU: t("labour.name_STU"),
  FLX: t("labour.name_FLX"),
  EXT: t("labour.name_EXT"),
});

/** The planned week of the people under the reader, one line; nothing when they have nobody under them. */
function TeamLine({ day, siteId, version, money }: { day: string; siteId: string; version: number; money: (cents: number) => string }) {
  const [week, setWeek] = useState<Week | null>(null);
  const [hasTeam, setHasTeam] = useState(false);
  useEffect(() => {
    api<TeamView>("/kitchen/my/team").then(
      (v) => setHasTeam(v.team.length > 0),
      () => setHasTeam(false),
    );
  }, []);
  useEffect(() => {
    if (!hasTeam) return;
    api<Week>(`/kitchen/roster/labour?day=${day}&siteId=${encodeURIComponent(siteId)}&team=1`).then(setWeek, () => setWeek(null));
  }, [hasTeam, day, siteId, version]);
  if (!hasTeam || !week) return null;
  const hours = hoursText(week.minutes);
  return <p>{week.cents === null ? t("labour.teamHoursOnly", { hours }) : t("labour.team", { hours, amount: money(week.cents) })}</p>;
}

/**
 * What the planned week costs in wages, an estimate worked out by the server (totals only). It is read again whenever the roster is
 * (`refresh`). Someone who may change settings can type the mark-ups per kind of contract.
 */
export function LabourLine({
  siteId,
  day,
  currency,
  refresh,
  perDay,
}: {
  siteId: string;
  day: string;
  currency: string;
  refresh: number;
  perDay: boolean;
}) {
  const [week, setWeek] = useState<Week | null>(null);
  const [markups, setMarkups] = useState<{ values: Partial<Record<Kind, number>>; mayChange: boolean } | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [version, setVersion] = useState(0);
  const [budget, setBudget] = useState<{ value: Budget; mayChange: boolean } | null>(null);
  const [positions, setPositions] = useState<{ id: string; name: string }[]>([]);
  const [limits, setLimits] = useState<{ hours: string; amount: string; positions: Record<string, string>; kinds: Record<string, string> }>(
    {
      hours: "",
      amount: "",
      positions: {},
      kinds: {},
    },
  );
  const [budgetSaved, setBudgetSaved] = useState(false);
  const [salesTyped, setSalesTyped] = useState<string | null>(null);
  const [salesSaved, setSalesSaved] = useState(false);

  useEffect(() => {
    api<Week>(`/kitchen/roster/labour?day=${day}&siteId=${encodeURIComponent(siteId)}`).then(
      (w) => setWeek(w),
      () => setProblem(t("labour.cantLoad")),
    );
  }, [siteId, day, refresh, version]);
  useEffect(() => {
    api<{ markups: Partial<Record<Kind, number>>; mayChange: boolean }>("/kitchen/roster/labour/markups").then(
      (m) => {
        setMarkups({ values: m.markups, mayChange: m.mayChange });
        setTyped(Object.fromEntries(KINDS.map((k) => [k, m.markups[k] === undefined ? "" : String(m.markups[k])])));
      },
      () => undefined,
    );
  }, []);

  useEffect(() => setSalesTyped(null), [siteId, day]);
  useEffect(() => {
    api<{ budget: Budget; mayChange: boolean }>(`/kitchen/roster/labour/budget?siteId=${encodeURIComponent(siteId)}`).then(
      (b) => {
        setBudget({ value: b.budget, mayChange: b.mayChange });
        setLimits({
          hours: b.budget.hours === null ? "" : String(b.budget.hours),
          amount: b.budget.cents === null ? "" : String(b.budget.cents / 100),
          positions: Object.fromEntries(Object.entries(b.budget.positions).map(([id, h]) => [id, String(h)])),
          kinds: Object.fromEntries(Object.entries(b.budget.kinds).map(([k, h]) => [k, String(h)])),
        });
        if (b.mayChange || Object.keys(b.budget.positions).length)
          api<{ id: string; name: string; archived: boolean }[]>("/kitchen/positions").then(
            (list) => setPositions(list.filter((p) => !p.archived).map((p) => ({ id: p.id, name: p.name }))),
            () => undefined,
          );
      },
      () => undefined,
    );
  }, [siteId, version]);

  if (!week) return problem ? <Notice>{problem}</Notice> : null;
  const money = (cents: number) => numberFormatter({ style: "currency", currency, maximumFractionDigits: 0 }).format(cents / 100);
  const h = hoursOf(week.minutes);
  const hoursWords = h.minutes ? `${h.hours} h ${String(h.minutes).padStart(2, "0")}` : `${h.hours} h`;

  async function save() {
    setProblem(null);
    setSaved(false);
    try {
      const body = Object.fromEntries(KINDS.map((k) => [k, typed[k]?.trim() ? Number(typed[k]!.replace(",", ".")) : null]));
      await api("/kitchen/roster/labour/markups", { method: "PUT", body: { markups: body } });
      setSaved(true);
      setVersion((v) => v + 1);
    } catch (e) {
      setProblem(problemOf(e).message);
    }
  }

  async function saveBudget() {
    setProblem(null);
    setBudgetSaved(false);
    try {
      const amount = typedNumber(limits.amount);
      await api("/kitchen/roster/labour/budget", {
        method: "PUT",
        body: {
          siteId,
          hours: typedNumber(limits.hours),
          cents: amount === null ? null : Math.round(amount * 100),
          positions: Object.fromEntries(Object.entries(limits.positions).map(([id, v]) => [id, typedNumber(v)])),
          kinds: Object.fromEntries(Object.entries(limits.kinds).map(([k, v]) => [k, typedNumber(v)])),
        },
      });
      setBudgetSaved(true);
      setVersion((v) => v + 1);
    } catch (e) {
      setProblem(problemOf(e).message);
    }
  }
  async function saveSales() {
    setProblem(null);
    setSalesSaved(false);
    try {
      const amount = typedNumber(salesTyped ?? undefined);
      await api("/kitchen/roster/labour/sales", {
        method: "PUT",
        body: { siteId, week: day, cents: amount === null ? null : Math.round(amount * 100) },
      });
      setSalesSaved(true);
      setSalesTyped(null);
      setVersion((v) => v + 1);
    } catch (e) {
      setProblem(problemOf(e).message);
    }
  }
  // The twelve weeks up to the one shown, for this site.
  const exportHref = (extra: string) =>
    `/api/kitchen/roster/labour/export?from=${addDays(mondayOf(day), -77)}&to=${addDays(mondayOf(day), 6)}&siteId=${encodeURIComponent(siteId)}${extra}`;
  const sales = week.sales;
  const percent = (n: number) => `${String(n).replace(".", ",")} %`;
  const nameOfPosition = (id: string) => positions.find((p) => p.id === id)?.name ?? t("labour.otherPosition");
  const lines: { key: string; text: string; over: boolean }[] = [];
  const st = week.budget;
  if (st?.hours)
    lines.push({
      key: "h",
      over: st.hours.over,
      text: t("labour.limitSite", { used: hoursText(st.hours.usedMinutes), limit: hoursText(st.hours.limitMinutes) }),
    });
  if (st?.money && st.money.usedCents !== null)
    lines.push({
      key: "m",
      over: !!st.money.over,
      text: t("labour.limitMoney", { used: money(st.money.usedCents), limit: money(st.money.limitCents) }),
    });
  for (const p of st?.positions ?? [])
    lines.push({
      key: `p${p.id}`,
      over: p.over,
      text: t("labour.limitPosition", { name: nameOfPosition(p.id), used: hoursText(p.usedMinutes), limit: hoursText(p.limitMinutes) }),
    });
  for (const k of st?.kinds ?? [])
    lines.push({
      key: `k${k.kind}`,
      over: k.over,
      text: t("labour.limitKind", { name: KIND_NAMES()[k.kind], used: hoursText(k.usedMinutes), limit: hoursText(k.limitMinutes) }),
    });

  return (
    <div className="sh-labour">
      <p>
        {week.cents === null
          ? t("labour.weekHoursOnly", { hours: hoursWords })
          : t("labour.week", { hours: hoursWords, amount: money(week.cents) })}
      </p>
      {week.hidden ? <p className="fc-muted">{t("labour.tooFew")}</p> : null}
      {week.noWage > 0 ? <p className="fc-muted">{t("labour.noWage", { count: week.noWage })}</p> : null}
      {week.openMinutes > 0 ? <p className="fc-muted">{t("labour.openShifts")}</p> : null}
      {perDay && week.days.some((d) => d.cents !== null) ? (
        <ul className="sh-labour__days">
          {week.days
            .filter((d) => d.cents !== null)
            .map((d) => (
              <li key={d.day}>{t("labour.day", { day: dayName(d.day), amount: money(d.cents!) })}</li>
            ))}
        </ul>
      ) : null}
      {lines.length ? (
        <ul className="sh-labour__limits">
          {lines.map((l) => (
            <li key={l.key} className={l.over ? "sh-labour__over" : undefined}>
              {l.over ? t("labour.over", { line: l.text }) : l.text}
            </li>
          ))}
        </ul>
      ) : null}
      {sales?.cents !== null && sales?.cents !== undefined ? (
        <div className="sh-labour__sales">
          <p>{t("labour.sales", { amount: money(sales.cents) })}</p>
          {sales.plannedPercent !== null ? <p>{t("labour.salesPlanned", { percent: percent(sales.plannedPercent) })}</p> : null}
          {sales.worked.percent !== null ? (
            <p>{t("labour.salesWorked", { percent: percent(sales.worked.percent) })}</p>
          ) : sales.worked.approved === 0 ? (
            <p className="fc-muted">{t("labour.salesNoneApproved")}</p>
          ) : null}
        </div>
      ) : null}
      <TeamLine day={day} siteId={siteId} version={version + refresh} money={money} />
      <p className="fc-muted">{t("labour.estimate")}</p>
      {budget?.mayChange !== undefined ? (
        <Actions>
          <ButtonLink href={exportHref("")} variant="secondary">
            {t("labour.export")}
          </ButtonLink>
          <ButtonLink href={exportHref("&sep=semicolon")} variant="secondary">
            {t("labour.exportSemicolon")}
          </ButtonLink>
        </Actions>
      ) : null}
      {budget?.mayChange ? (
        <details className="sh-labour__markups">
          <summary>{t("labour.salesTitle")}</summary>
          <p className="fc-muted">{t("labour.salesHelp")}</p>
          {salesSaved ? <p role="status">{t("labour.salesSaved")}</p> : null}
          <TextField
            label={t("labour.salesField")}
            inputMode="decimal"
            value={salesTyped ?? (sales?.cents != null ? String(sales.cents / 100) : "")}
            onChange={(v) => setSalesTyped(v)}
          />
          <Actions>
            <Button variant="secondary" onClick={() => void saveSales()}>
              {t("labour.salesSave")}
            </Button>
          </Actions>
        </details>
      ) : null}
      {budget?.mayChange ? (
        <details className="sh-labour__markups">
          <summary>{t("labour.limits")}</summary>
          <p className="fc-muted">{t("labour.limitsHelp")}</p>
          {budgetSaved ? <p role="status">{t("labour.limitsSaved")}</p> : null}
          <TextField
            label={t("labour.limitHours")}
            inputMode="decimal"
            value={limits.hours}
            onChange={(v) => setLimits({ ...limits, hours: v })}
          />
          <TextField
            label={t("labour.limitAmount")}
            inputMode="decimal"
            value={limits.amount}
            onChange={(v) => setLimits({ ...limits, amount: v })}
          />
          {positions.map((p) => (
            <TextField
              key={p.id}
              label={t("labour.limitFor", { name: p.name })}
              inputMode="decimal"
              value={limits.positions[p.id] ?? ""}
              onChange={(v) => setLimits({ ...limits, positions: { ...limits.positions, [p.id]: v } })}
            />
          ))}
          {KINDS.map((k) => (
            <TextField
              key={k}
              label={t("labour.limitFor", { name: KIND_NAMES()[k] })}
              inputMode="decimal"
              value={limits.kinds[k] ?? ""}
              onChange={(v) => setLimits({ ...limits, kinds: { ...limits.kinds, [k]: v } })}
            />
          ))}
          <Actions>
            <Button variant="secondary" onClick={() => void saveBudget()}>
              {t("labour.saveLimits")}
            </Button>
          </Actions>
        </details>
      ) : null}
      {markups?.mayChange ? (
        <details className="sh-labour__markups">
          <summary>{t("labour.markups")}</summary>
          <p className="fc-muted">{t("labour.markupsHelp")}</p>
          {problem ? <Notice>{problem}</Notice> : null}
          {saved ? <p role="status">{t("labour.saved")}</p> : null}
          {KINDS.map((k) => (
            <TextField
              key={k}
              label={KIND_WORDS()[k]}
              inputMode="decimal"
              value={typed[k] ?? ""}
              onChange={(v) => setTyped({ ...typed, [k]: v })}
            />
          ))}
          <Actions>
            <Button variant="secondary" onClick={() => void save()}>
              {t("labour.save")}
            </Button>
          </Actions>
        </details>
      ) : null}
    </div>
  );
}
