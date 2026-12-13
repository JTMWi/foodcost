import { Figure, Line, LinkLine } from "./components";
import { t } from "./texts";
import type { HomeData } from "./greeting";

/*
 * The personal part of Home: a greeting, the next shift, the clock and the hours clocked this week, month and
 * year. It draws what `GET /my/home` answers and nothing else, so an app only fetches and passes it on.
 */
const pad = (n: number) => String(n).padStart(2, "0");
const clockTime = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;

/** "7 h 30 min", or "7 h" on the hour. */
export function hoursText(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m === 0 ? t("home.hoursOnly", { h }) : t("home.hoursMinutes", { h, m });
}

const dayText = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

export function PersonalHome({ data, links }: { data: HomeData; links: { shifts: string; tasks: string } }) {
  const { next, clock, week, month, year, tasks } = data;
  const since = clock.since == null ? "" : new Date(clock.since).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const waiting = (min: number) => (min > 0 ? t("home.notApproved", { time: hoursText(min) }) : undefined);
  return (
    <>
      <LinkLine
        href={links.shifts}
        label={t("home.nextShift")}
        value=""
        sub={
          next
            ? `${
                next.endMin === next.startMin
                  ? t("home.nextShiftFrom", { day: dayText(next.day), start: clockTime(next.startMin) })
                  : t("home.nextShiftAt", { day: dayText(next.day), start: clockTime(next.startMin), end: clockTime(next.endMin) })
              }. ${t("home.nextShiftSite", { site: next.siteName })}`
            : `${t("home.noShift")}. ${t("home.noShiftSub")}`
        }
      />
      <LinkLine
        href={links.shifts}
        label={t("home.clock")}
        value=""
        sub={
          `${clock.status === "out" ? t("home.clockOut") : clock.status === "in" ? t("home.clockIn", { time: since }) : t("home.clockBreak", { time: since })}` +
          (clock.todayMin > 0 ? `. ${t("home.clockToday", { time: hoursText(clock.todayMin) })}` : "")
        }
      />
      <Figure
        value={hoursText(week.workedMin)}
        caption={
          week.plannedMin > 0
            ? `${t("home.hoursWeek")}, ${t("home.hoursWeekPlanned", { planned: hoursText(week.plannedMin) })}`
            : t("home.hoursWeek")
        }
      />
      {week.unapprovedMin > 0 ? <p className="fc-lead">{waiting(week.unapprovedMin)}</p> : null}
      <Line label={t("home.hoursMonth")} sub={waiting(month.unapprovedMin)} value={hoursText(month.workedMin)} />
      <Line label={t("home.hoursYear")} sub={waiting(year.unapprovedMin)} value={hoursText(year.workedMin)} />
      {tasks && tasks.open > 0 ? (
        <LinkLine href={links.tasks} label={t("home.tasksOpen", { count: tasks.open })} value="" sub={t("home.tasksOpenSub")} />
      ) : null}
    </>
  );
}
