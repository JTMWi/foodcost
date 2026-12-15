import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, changesPeople, problemOf } from "../api.ts";
import { addDays, isDay, mondayOf, today } from "../days.ts";
import type { Attendance as Figures } from "../clocking.ts";
import en from "../locales/en/attendance.json";

const t = textsOf("shifts", en);

/** Counts per person over a period: away, early and late. Nothing is ranked or scored. */
export function AttendanceScreen({ from, role, go }: { from: string; role: string; go: (path: string) => void }) {
  const start = isDay(from) ? from : mondayOf(addDays(today(), -28));
  const [range, setRange] = useState({ from: start, to: addDays(start, 27) > today() ? today() : addDays(start, 27) });
  const [data, setData] = useState<{ lateMinutes: number; people: Figures[] } | null>(null);
  const [late, setLate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setError(null);
      const r = await api<{ lateMinutes: number; people: Figures[] }>(`/kitchen/attendance?from=${range.from}&to=${range.to}`);
      setData(r);
      setLate((kept) => kept || String(r.lateMinutes));
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [range]);
  useEffect(() => {
    void load();
  }, [load]);
  async function saveLate() {
    setError(null);
    setSaid(null);
    try {
      await api("/kitchen/clock/settings", { method: "PUT", body: { lateMinutes: Number(late) } });
      setSaid(t("attendance.lateSaved"));
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("attendance.kicker")} title={t("attendance.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <TextField
          label={t("attendance.from")}
          type="date"
          value={range.from}
          onChange={(v) => isDay(v) && setRange({ ...range, from: v })}
        />
        <TextField label={t("attendance.to")} type="date" value={range.to} onChange={(v) => isDay(v) && setRange({ ...range, to: v })} />
        {data ? <p className="fc-muted">{t("attendance.hint", { minutes: data.lateMinutes })}</p> : <p>{t("attendance.loading")}</p>}
        {data?.people.length === 0 ? <p className="fc-muted">{t("attendance.nobody")}</p> : null}
        {data?.people.map((p) => (
          <div key={p.staffId} className="sh-template">
            <Line label={p.name} sub={t("attendance.shifts", { count: p.shifts })} value="" />
            <p>{t("attendance.away", { cancelled: p.cancelled, noShow: p.noShow, sick: p.sick, other: p.other })}</p>
            <p>{t("attendance.times", { earlyIn: p.earlyIn, lateIn: p.lateIn, earlyOut: p.earlyOut, lateOut: p.lateOut })}</p>
          </div>
        ))}
        {changesPeople(role) ? (
          <>
            <TextField label={t("attendance.late")} type="number" inputMode="numeric" value={late} onChange={setLate} />
            <Button variant="secondary" onClick={() => void saveLate()}>
              {t("attendance.saveLate")}
            </Button>
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("timesheets")}>
            {t("attendance.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
