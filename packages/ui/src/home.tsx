import { Fragment, type ReactNode } from "react";
import { Figure, Line, LinkLine, Notice } from "./components";
import { HOME_DEFAULT, type HomeBlockId } from "./home-blocks";
import { t } from "./texts";
import type { HomeData, KitchenData, PlannerData } from "./greeting";

/*
 * Home's blocks (ADR 0032): the person's next shift, clock and hours, a planner's counts and the kitchen's. Each block draws
 * a part of what `GET /my/home`, `/my/home/planner` and `/kitchen/home` answered and nothing else, so an app only fetches and
 * passes it on. A block with nothing to show is not drawn; the order is `HOME_DEFAULT` unless another is given.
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

/** What the server answered, each part only where the app asked for it and the person may see it. */
export interface HomeSources {
  personal?: HomeData | null;
  planner?: PlannerData | null;
  kitchen?: KitchenData | null;
}
/** Where each block leads in the app that draws it. */
export interface HomeLinks {
  shifts: string;
  tasks: string;
  clock: string;
  asks: string;
  checks: string;
  stock?: string;
  orders?: string;
  sold?: string;
  suppliers?: string;
}
type Drawn = Partial<Record<HomeBlockId, ReactNode>>;

function personalBlocks(data: HomeData, links: HomeLinks): Drawn {
  const { next, clock, week, month, year, tasks, student, extra } = data;
  const since = clock.since == null ? "" : new Date(clock.since).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const waiting = (min: number) => (min > 0 ? t("home.notApproved", { time: hoursText(min) }) : undefined);
  return {
    "next-shift": (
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
    ),
    clock: (
      <LinkLine
        href={links.shifts}
        label={t("home.clock")}
        value=""
        sub={
          `${clock.status === "out" ? t("home.clockOut") : clock.status === "in" ? t("home.clockIn", { time: since }) : t("home.clockBreak", { time: since })}` +
          (clock.todayMin > 0 ? `. ${t("home.clockToday", { time: hoursText(clock.todayMin) })}` : "")
        }
      />
    ),
    hours: (
      <>
        <Figure
          value={hoursText(week.workedMin)}
          caption={week.plannedMin > 0 ? t("home.hoursWeekPlanned", { planned: hoursText(week.plannedMin) }) : t("home.hoursWeek")}
        />
        {week.unapprovedMin > 0 ? <p className="fc-lead">{waiting(week.unapprovedMin)}</p> : null}
        <Line label={t("home.hoursMonth")} sub={waiting(month.unapprovedMin)} value={hoursText(month.workedMin)} />
        <Line label={t("home.hoursYear")} sub={waiting(year.unapprovedMin)} value={hoursText(year.workedMin)} />
      </>
    ),
    student: student ? <StudentHours student={student} /> : null,
    "extra-days": extra ? (
      <Line
        label={t("home.extraDays", { year: extra.year })}
        sub={t("home.extraDaysSub")}
        value={t("home.extraDaysValue", { days: extra.days, limit: extra.limit })}
      />
    ) : null,
    tasks:
      tasks && tasks.open > 0 ? (
        <LinkLine href={links.tasks} label={t("home.tasksOpen", { count: tasks.open })} value="" sub={t("home.tasksOpenSub")} />
      ) : null,
  };
}

/** Hours used against the limit: solid for what is used, lighter for what is planned ahead. */
function StudentHours({ student }: { student: NonNullable<HomeData["student"]> }) {
  const used = student.clockedHours + student.elsewhereHours;
  const pct = (n: number) => `${Math.max(0, Math.min(100, (n / student.limit) * 100))}%`;
  return (
    <div className="fc-meter">
      <Line
        label={t("home.studentHours", { year: student.year })}
        sub={t("home.studentSub", { clocked: student.clockedHours, elsewhere: student.elsewhereHours })}
        value={t("home.studentUsed", { used, limit: student.limit })}
      />
      <div
        className="fc-meter__track"
        role="meter"
        aria-label={t("home.studentHours", { year: student.year })}
        aria-valuemin={0}
        aria-valuemax={student.limit}
        aria-valuenow={used}
        aria-valuetext={t("home.studentMeter", { used, limit: student.limit, planned: student.plannedHours })}
      >
        <div className="fc-meter__fill fc-meter__fill--planned" style={{ width: pct(used + student.plannedHours) }} />
        <div className={student.over ? "fc-meter__fill fc-meter__fill--over" : "fc-meter__fill"} style={{ width: pct(used) }} />
      </div>
      {student.plannedHours > 0 ? (
        <div className="fc-meter__note">{t("home.studentPlanned", { planned: student.plannedHours })}</div>
      ) : null}
      {student.over ? <Notice tone="error">{t("home.studentOver", { limit: student.limit })}</Notice> : null}
      {student.warn ? <Notice>{t("home.studentNear")}</Notice> : null}
    </div>
  );
}

/**
 * What a planner has waiting: who is in now, answers to give, and what is due. Counts and links only (ADR 0032): nothing
 * about a person. A part the person may not see, or that has nothing in it, is not drawn.
 */
function plannerBlocks(data: PlannerData, links: HomeLinks): Drawn {
  const { board, asks, reminders } = data;
  const answers = asks ? asks.timeOff + asks.swaps + asks.shiftRequests : 0;
  const due = reminders ? reminders.dimona + reminders.flexiOk + reminders.expiring + reminders.blocked : 0;
  const inNow = board != null && board.in + board.break + board.waiting + board.late + board.missed > 0;
  const stillIn = board != null && board.stillIn > 0;
  return {
    "who-is-in":
      board && (inNow || stillIn) ? (
        <>
          {inNow ? (
            <LinkLine
              href={links.clock}
              label={t("home.whoIsIn")}
              value={String(board.in + board.break)}
              sub={t("home.whoIsInSub", { waiting: board.waiting, late: board.late, missed: board.missed })}
            />
          ) : null}
          {stillIn ? (
            <LinkLine href={links.clock} label={t("home.stillIn", { count: board.stillIn })} value="" sub={t("home.stillInSub")} />
          ) : null}
        </>
      ) : null,
    answers:
      answers > 0 && asks ? (
        <LinkLine
          href={links.asks}
          label={t("home.waitingForYou", { count: answers })}
          value=""
          sub={t("home.waitingForYouSub", { timeOff: asks.timeOff, swaps: asks.swaps, requests: asks.shiftRequests })}
        />
      ) : null,
    due:
      due > 0 && reminders ? (
        <LinkLine
          href={links.checks}
          label={t("home.dueSoon", { count: due })}
          value=""
          sub={t("home.dueSoonSub", {
            dimona: reminders.dimona,
            flexi: reminders.flexiOk,
            papers: reminders.expiring,
            blocked: reminders.blocked,
          })}
        />
      ) : null,
  };
}

/**
 * What the kitchen has going: what runs low, what waits for delivery, and the dishes written down as sold today. Names and counts only,
 * never a price (ADR 0013). A part with nothing in it is not drawn.
 */
function kitchenBlocks(data: KitchenData, links: HomeLinks): Drawn {
  const { low, orders, sold, suppliers } = data;
  return {
    "low-stock":
      low && low.count > 0 ? (
        <LinkLine
          href={links.stock ?? "#"}
          label={t("home.runningLow", { count: low.count })}
          value=""
          sub={low.count > low.names.length ? t("home.andMore", { names: low.names.join(", ") }) : low.names.join(", ")}
        />
      ) : null,
    orders:
      orders && orders.waiting + orders.drafts > 0 ? (
        <LinkLine
          href={links.orders ?? "#"}
          label={t("home.ordersWaiting", { count: orders.waiting })}
          value=""
          sub={orders.drafts > 0 ? t("home.ordersDrafts", { count: orders.drafts }) : t("home.ordersWaitingSub")}
        />
      ) : null,
    sold: sold ? (
      <LinkLine
        href={links.sold ?? "#"}
        label={t("home.soldToday", { count: sold.dishes })}
        value=""
        sub={t("home.soldTodaySub", { count: sold.entries })}
      />
    ) : null,
    "supplier-prices":
      suppliers && suppliers.raised > 0 && links.suppliers ? (
        <LinkLine
          href={links.suppliers}
          label={t("home.suppliersRaised", { count: suppliers.raised })}
          value=""
          sub={
            suppliers.raised > suppliers.names.length
              ? t("home.suppliersRaisedMore", { names: suppliers.names.join(", ") })
              : t("home.suppliersRaisedSub", { names: suppliers.names.join(", ") })
          }
        />
      ) : null,
  };
}

/** The blocks that have something to show for this person now, by id. A login with no staff record has no personal ones. */
export function drawnBlocks(sources: HomeSources, links: HomeLinks): Drawn {
  const all: Drawn = {
    ...(sources.personal?.me ? personalBlocks(sources.personal, links) : {}),
    ...(sources.planner ? plannerBlocks(sources.planner, links) : {}),
    ...(sources.kitchen ? kitchenBlocks(sources.kitchen, links) : {}),
  };
  return Object.fromEntries(Object.entries(all).filter(([, node]) => node != null)) as Drawn;
}

/** Home's blocks, one after another in `order`. */
export function HomeBlocks({
  sources,
  links,
  order = HOME_DEFAULT,
}: {
  sources: HomeSources;
  links: HomeLinks;
  order?: readonly HomeBlockId[];
}) {
  const drawn = drawnBlocks(sources, links);
  return <>{order.map((id) => (drawn[id] ? <Fragment key={id}>{drawn[id]}</Fragment> : null))}</>;
}
