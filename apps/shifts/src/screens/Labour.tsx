import { useEffect, useState } from "react";
import { Actions, Button, Notice, TextField, numberFormatter, textsOf } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import { dayName, hoursOf } from "../days.ts";
import en from "../locales/en/labour.json";

const t = textsOf("shifts", en);

interface Week {
  minutes: number;
  openMinutes: number;
  cents: number | null;
  hidden: boolean;
  noWage: number;
  days: { day: string; cents: number | null }[];
}
type Kind = "OTH" | "STU" | "FLX" | "EXT";
const KINDS: Kind[] = ["OTH", "STU", "FLX", "EXT"];
const KIND_WORDS = (): Record<Kind, string> => ({
  OTH: t("labour.kind_OTH"),
  STU: t("labour.kind_STU"),
  FLX: t("labour.kind_FLX"),
  EXT: t("labour.kind_EXT"),
});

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
      <p className="fc-muted">{t("labour.estimate")}</p>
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
