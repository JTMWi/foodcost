import { LinkLine, textsOf } from "@foodcost/ui";
import { addDays, dayName, shortDate, weekdayName } from "../days.ts";
import { sumOf, type Holiday, type Shift, type Short, type View } from "../roster.ts";
import { hoursText } from "./Roster.tsx";
import en from "../locales/en/roster.json";

const t = textsOf("shifts", en);

/**
 * A month as a calendar of days and a quarter as a list of weeks: how much is planned, what is open, short or
 * not published, and the public holidays. A day opens the day view, a week the week view, where shifts are changed.
 */
export function RosterOverview({
  view,
  span,
  grid,
  shifts,
  holidays,
  short,
  now,
  go,
}: {
  view: View;
  span: { from: string; to: string };
  grid: { from: string; to: string };
  shifts: Shift[];
  holidays: Holiday[];
  short: Short[];
  now: string;
  go: (path: string) => void;
}) {
  const weeks: string[][] = [];
  for (let monday = grid.from; monday <= grid.to; monday = addDays(monday, 7))
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(monday, i)));
  const holidayOn = new Map(holidays.map((h) => [h.day, h.name]));
  const shortDays = new Set(short.map((x) => x.day));

  if (view === "quarter") {
    return (
      <div className="sh-quarter">
        {weeks.map((week) => {
          const first = week[0]!;
          const last = week[6]!;
          const sum = sumOf(shifts.filter((s) => s.day >= first && s.day <= last));
          const shortCount = week.filter((d) => shortDays.has(d)).length;
          const parts = [
            sum.shifts === 0 ? t("roster.noShifts") : t("roster.shifts", { count: sum.shifts }),
            sum.open > 0 ? t("roster.openCount", { count: sum.open }) : null,
            shortCount > 0 ? t("roster.shortOnDays", { count: shortCount }) : null,
            sum.pending > 0 ? t("roster.notPublishedCount", { count: sum.pending }) : null,
            ...week.map((d) => holidayOn.get(d) ?? null),
          ].filter(Boolean);
          return (
            <LinkLine
              key={first}
              href={`#roster/week/${first}`}
              label={t("roster.fromTo", { from: shortDate(first), to: shortDate(last) })}
              sub={parts.join(" · ")}
              value={sum.minutes > 0 ? hoursText(sum.minutes) : ""}
              {...(sum.pending > 0 || shortCount > 0 ? { status: "attention" as const } : {})}
              onOpen={() => go(`roster/week/${first}`)}
            />
          );
        })}
      </div>
    );
  }
  return (
    <div className="sh-month" role="grid" aria-label={t("roster.month")}>
      <div className="sh-month__row" role="row">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="sh-month__head" role="columnheader">
            {weekdayName(i, true)}
          </span>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} className="sh-month__row" role="row">
          {week.map((d) => {
            const sum = sumOf(shifts.filter((s) => s.day === d));
            const holiday = holidayOn.get(d);
            const parts = [
              sum.shifts === 0 ? t("roster.noShifts") : t("roster.shifts", { count: sum.shifts }),
              sum.open > 0 ? t("roster.openCount", { count: sum.open }) : null,
              shortDays.has(d) ? t("roster.short") : null,
              sum.pending > 0 ? t("roster.notPublishedCount", { count: sum.pending }) : null,
              holiday ?? null,
            ].filter(Boolean) as string[];
            const outside = d < span.from || d > span.to;
            const classes = [
              "sh-cell",
              outside ? "sh-cell--outside" : "",
              d === now ? "sh-cell--today" : "",
              holiday ? "sh-cell--holiday" : "",
            ];
            return (
              <a
                key={d}
                role="gridcell"
                className={classes.filter(Boolean).join(" ")}
                href={`#roster/day/${d}`}
                aria-label={`${dayName(d)}: ${parts.join(", ")}`}
                onClick={(e) => {
                  e.preventDefault();
                  go(`roster/day/${d}`);
                }}
              >
                <span className="sh-cell__day">{Number(d.slice(8))}</span>
                {sum.shifts > 0 ? <span className="sh-cell__count">{sum.shifts}</span> : null}
                {sum.open > 0 ? <span className="sh-cell__mark">{t("roster.openShort", { count: sum.open })}</span> : null}
                {shortDays.has(d) ? <span className="sh-cell__mark sh-cell__mark--short">{t("roster.short")}</span> : null}
                {sum.pending > 0 ? <span className="sh-cell__mark">{t("roster.draft")}</span> : null}
                {holiday ? <span className="sh-cell__mark sh-cell__mark--holiday">{holiday}</span> : null}
              </a>
            );
          })}
        </div>
      ))}
      <p className="fc-muted">{t("roster.monthLegend")}</p>
    </div>
  );
}
