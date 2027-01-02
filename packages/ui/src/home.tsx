import { Fragment, lazy, Suspense, useState, type ReactNode } from "react";
import { dateLocale } from "./dates";
import { Figure, Line, LinkLine, Notice } from "./components";
import { HOME_DEFAULT, shownOrder, type HomeBlockId, type HomeLayout } from "./home-blocks";
import { t } from "./texts";
import type { HomeData, KitchenData, PlannerData } from "./greeting";

/*
 * Home's blocks (ADR 0032): the person's next shift, clock and hours, a planner's counts and the kitchen's. Each block draws
 * a part of what `GET /my/home`, `/my/home/planner` and `/kitchen/home` answered and nothing else, so an app only fetches and
 * passes it on. A block with nothing to show is not drawn; the order is the person's own (`shownOrder`), the standard one while they have none.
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
  new Date(`${day}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" });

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
  quotes?: string;
  temperatures?: string;
}
// The arranging screen is fetched when someone asks for it.
const ArrangeHome = lazy(() => import("./home-arrange"));

type Drawn = Partial<Record<HomeBlockId, ReactNode>>;

function personalBlocks(data: HomeData, links: HomeLinks): Drawn {
  const { next, clock, week, month, year, tasks, student, extra } = data;
  const since = clock.since == null ? "" : new Date(clock.since).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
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
      <StudentWarnings student={student} />
    </div>
  );
}

/** Near or over the yearly limit: said even when the person hid the block, because it is a warning and not a number to look at. */
function StudentWarnings({ student }: { student: NonNullable<HomeData["student"]> }) {
  return (
    <>
      {student.over ? <Notice tone="error">{t("home.studentOver", { limit: student.limit })}</Notice> : null}
      {student.warn ? <Notice>{t("home.studentNear")}</Notice> : null}
    </>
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
  const { low, orders, sold, suppliers, quotes, temperatures } = data;
  const reminders = (data.orderBy ?? []).map((r) => (
    <LinkLine
      key={r.vendorId}
      href={links.orders ?? "#"}
      label={
        r.time == null
          ? t("home.orderByToday", { name: r.name })
          : r.today
            ? t("home.orderByTodayTime", { name: r.name, time: r.time })
            : t("home.orderByTomorrowTime", { name: r.name, time: r.time })
      }
      value=""
      sub={r.draft ? t("home.orderByDraft", { day: dayText(r.deliveryDay) }) : t("home.orderByLow", { day: dayText(r.deliveryDay) })}
    />
  ));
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
      reminders.length > 0 || (orders && orders.waiting + orders.drafts > 0) ? (
        <>
          {reminders}
          {orders && orders.waiting + orders.drafts > 0 ? (
            <LinkLine
              href={links.orders ?? "#"}
              label={t("home.ordersWaiting", { count: orders.waiting })}
              value=""
              sub={orders.drafts > 0 ? t("home.ordersDrafts", { count: orders.drafts }) : t("home.ordersWaitingSub")}
            />
          ) : null}
        </>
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
    quotes:
      quotes && links.quotes ? (
        <LinkLine
          href={links.quotes}
          label={
            quotes.waiting > 0
              ? t("home.quotesWaiting", { count: quotes.waiting })
              : quotes.soon > 0
                ? t("home.quotesSoon", { count: quotes.accepted, soon: quotes.soon })
                : t("home.quotesAccepted", { count: quotes.accepted })
          }
          value=""
          sub={
            quotes.waiting > 0 && quotes.accepted > 0
              ? quotes.soon > 0
                ? t("home.quotesSoon", { count: quotes.accepted, soon: quotes.soon })
                : t("home.quotesAccepted", { count: quotes.accepted })
              : undefined
          }
        />
      ) : null,
    temperatures:
      temperatures && links.temperatures ? (
        <LinkLine
          href={links.temperatures}
          label={
            temperatures.open > 0
              ? t("home.temperaturesOpen", { count: temperatures.open })
              : t("home.temperaturesDue", { count: temperatures.due })
          }
          value=""
          sub={temperatures.open > 0 && temperatures.due > 0 ? t("home.temperaturesDue", { count: temperatures.due }) : undefined}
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

/**
 * The blocks this person has in this app, whether or not there is something to show now: what they can arrange. It follows what
 * the server answered (a part it left out is a part the person may not see), never a role.
 */
export function availableBlocks(sources: HomeSources, links: HomeLinks): HomeBlockId[] {
  const { personal, planner, kitchen } = sources;
  const has: Record<HomeBlockId, boolean> = {
    "next-shift": !!personal?.me,
    clock: !!personal?.me,
    hours: !!personal?.me,
    student: !!personal?.me && personal.student != null,
    "extra-days": !!personal?.me && personal.extra != null,
    tasks: !!personal?.me && personal.tasks != null,
    "who-is-in": planner?.board != null,
    answers: planner?.asks != null,
    due: planner?.reminders != null,
    "low-stock": kitchen?.low != null,
    orders: kitchen?.orders != null,
    sold: kitchen != null && (kitchen.may?.sold ?? kitchen.sold != null),
    "supplier-prices": kitchen != null && !!links.suppliers && (kitchen.may?.suppliers ?? kitchen.suppliers != null),
    quotes: kitchen != null && !!links.quotes && !!kitchen.may?.quotes,
    temperatures: kitchen != null && !!links.temperatures && !!kitchen.may?.temperatures,
  };
  return HOME_DEFAULT.filter((id) => has[id]);
}

/**
 * Home's blocks, one after another in the person's order, without the ones they hid. A warning is never hidden. With `save`, a
 * button under the blocks opens the arranging of them.
 */
export function HomeBlocks({
  sources,
  links,
  layout,
  save,
}: {
  sources: HomeSources;
  links: HomeLinks;
  layout?: HomeLayout | null;
  save?: (layout: HomeLayout | null) => Promise<void>;
}) {
  const [arranging, setArranging] = useState(false);
  const drawn = drawnBlocks(sources, links);
  const student = sources.personal?.me ? sources.personal.student : null;
  const listed = save ? availableBlocks(sources, links) : [];
  if (arranging && save)
    return (
      <Suspense fallback={null}>
        <ArrangeHome
          layout={layout ?? null}
          listed={listed}
          empty={listed.filter((id) => !drawn[id])}
          save={save}
          onClose={() => setArranging(false)}
        />
      </Suspense>
    );
  return (
    <>
      {student && layout?.hidden.includes("student") ? <StudentWarnings student={student} /> : null}
      {shownOrder(layout).map((id) => (drawn[id] ? <Fragment key={id}>{drawn[id]}</Fragment> : null))}
      {listed.length > 1 ? (
        <p className="fc-arrange__open">
          <button type="button" className="fc-button fc-button--secondary" onClick={() => setArranging(true)}>
            {t("home.arrange")}
          </button>
        </p>
      ) : null}
    </>
  );
}
