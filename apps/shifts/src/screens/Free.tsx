import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField, textsOf, DataTable } from "@foodcost/ui";
import { api, problemOf, type PeopleList, type Person, type Position } from "../api.ts";
import { addDays, dayName, isDay, shortDate, today } from "../days.ts";
import { Check } from "../form.tsx";
import { daysIn, freeGrid, MAX_FREE_DAYS, type FreeData, type FreeStatus } from "../free.ts";
import en from "../locales/en/free.json";

const t = textsOf("shifts", en);
const SHORT: Record<FreeStatus, () => string> = {
  off: () => t("free.shortOff"),
  cant: () => t("free.shortCant"),
  part: () => t("free.shortPart"),
  shift: () => t("free.shortShift"),
  asked: () => t("free.shortAsked"),
  wants: () => t("free.shortWants"),
  free: () => t("free.shortFree"),
};
const LONG = (status: FreeStatus, times: string[]) => {
  const w = times.join(", ");
  return {
    off: t("free.statusOff"),
    cant: t("free.statusCant"),
    part: t("free.statusPart", { times: w }),
    shift: t("free.statusShift", { times: w }),
    asked: t("free.statusAsked"),
    wants: t("free.statusWants"),
    free: t("free.statusFree"),
  }[status];
};

/**
 * Who is free on which days: one row per person, one cell per day, from what people said, their days off and the shifts
 * already planned. It reads the roster's own answers and blocks nothing; the shift form still warns the same way.
 */
export function FreeScreen({ from, go }: { from: string; go: (path: string) => void }) {
  const start = isDay(from) ? from : today();
  const [range, setRange] = useState({ from: start, to: addDays(start, 6) });
  const [people, setPeople] = useState<Person[] | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [data, setData] = useState<FreeData | null>(null);
  const [positionId, setPositionId] = useState("");
  const [onlyFree, setOnlyFree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api<PeopleList>("/kitchen/people"), api<Position[]>("/kitchen/positions")]).then(
      ([p, pos]) => {
        setPeople(p.people.filter((x) => !x.archived));
        setPositions(pos);
      },
      (e) => setError(problemOf(e).message),
    );
  }, []);
  // The server counts days from the first to the last; the table stops at MAX_FREE_DAYS and says so.
  const days = daysIn(range.from, range.to < range.from ? range.from : range.to);
  const cut = range.to >= range.from && addDays(range.from, MAX_FREE_DAYS) <= range.to;
  const last = days[days.length - 1] ?? range.from;
  useEffect(() => {
    let stale = false;
    setData(null);
    api<FreeData>(`/kitchen/roster?from=${range.from}&to=${last}`).then(
      (r) => {
        if (stale) return;
        setError(null);
        setData({ marks: r.marks, timeOff: r.timeOff, shifts: r.shifts });
      },
      (e) => !stale && setError(problemOf(e).message),
    );
    return () => {
      stale = true;
    };
  }, [range.from, last]);

  const shown = (people ?? []).filter((p) => positionId === "" || p.positionIds.includes(positionId));
  const rows = data
    ? freeGrid(
        shown.map((p) => p.id),
        days,
        data,
      )
    : [];
  const nameOf = new Map((people ?? []).map((p) => [p.id, p.name]));
  const kept = onlyFree ? rows.filter((r) => r.free === days.length) : rows;

  return (
    <>
      <ScreenHeader kicker={t("free.kicker")} title={t("free.title")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <p>{t("free.intro")}</p>
        <TextField
          label={t("free.from")}
          type="date"
          value={range.from}
          onChange={(v) => isDay(v) && setRange({ from: v, to: range.to < v ? v : range.to })}
        />
        <TextField label={t("free.to")} type="date" value={range.to} onChange={(v) => isDay(v) && setRange({ ...range, to: v })} />
        {positions.length > 0 ? (
          <SelectField
            label={t("free.position")}
            value={positionId}
            onChange={setPositionId}
            options={[{ value: "", label: t("free.allPositions") }, ...positions.map((p) => ({ value: p.id, label: p.name }))]}
          />
        ) : null}
        <Check label={t("free.onlyFree")} checked={onlyFree} onChange={setOnlyFree} />
        {cut ? <Notice>{t("free.tooLong", { count: MAX_FREE_DAYS })}</Notice> : null}
        {!people || !data ? (
          error ? null : (
            <p>{t("free.loading")}</p>
          )
        ) : kept.length === 0 ? (
          <p>{onlyFree && rows.length > 0 ? t("free.nobody") : t("free.noPeople")}</p>
        ) : (
          <div className="sh-free" role="region" aria-label={t("free.title")} tabIndex={0}>
            <DataTable className="sh-free__table">
              <thead>
                <tr>
                  <th scope="col">{t("free.person")}</th>
                  {days.map((d) => (
                    <th key={d} scope="col" title={dayName(d)}>
                      {shortDate(d)}
                    </th>
                  ))}
                  <th scope="col">{t("free.freeDays", { count: days.length })}</th>
                </tr>
              </thead>
              <tbody>
                {kept.map((r) => (
                  <tr key={r.staffId}>
                    <th scope="row">{nameOf.get(r.staffId)}</th>
                    {r.cells.map((c, i) => (
                      <td
                        key={days[i]}
                        className={`sh-free__cell sh-free__cell--${c.status}`}
                        title={`${dayName(days[i]!)}: ${LONG(c.status, c.times)}`}
                      >
                        <span aria-hidden="true">{SHORT[c.status]()}</span>
                        <span className="fc-visually-hidden">{LONG(c.status, c.times)}</span>
                      </td>
                    ))}
                    <td>{t("free.freeDays", { count: r.free })}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go(`roster/week/${range.from}`)}>
            {t("free.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
