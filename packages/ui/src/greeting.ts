import { t } from "./texts";

/** What `GET /my/home` answers: the person's own next shift, clock and hours (drawn by `@foodcost/ui/home`). */
export interface HomeData {
  /** A student's hours against the yearly limit; null for anyone else. */
  student: {
    year: number;
    limit: number;
    clockedHours: number;
    elsewhereHours: number;
    plannedHours: number;
    warn: boolean;
    over: boolean;
  } | null;
  /** An extra's days this year against the days allowed; null for anyone else. */
  extra: { year: number; days: number; limit: number } | null;
  me: { id: string; name: string } | null;
  next: { day: string; startMin: number; endMin: number; siteName: string } | null;
  clock: { status: "out" | "in" | "break"; since: number | null; todayMin: number };
  week: { from: string; to: string; workedMin: number; unapprovedMin: number; plannedMin: number };
  month: { workedMin: number; unapprovedMin: number };
  year: { year: number; workedMin: number; unapprovedMin: number };
  tasks: { open: number } | null;
}

/** What `GET /my/home/planner` answers: counts for planners, each part present only where the person may see it. */
export interface PlannerData {
  board: { in: number; break: number; waiting: number; late: number; missed: number; stillIn: number } | null;
  asks: { timeOff: number; swaps: number; shiftRequests: number } | null;
  reminders: { dimona: number; flexiOk: number; expiring: number; blocked: number } | null;
}

/** What `GET /kitchen/home` answers: counts for the kitchen, never a price; a part is null where the person may not see it. */
export interface KitchenData {
  low: { count: number; names: string[] } | null;
  orders: { waiting: number; drafts: number } | null;
  sold: { entries: number; dishes: number } | null;
  suppliers?: { raised: number; names: string[] } | null;
  /** Quotes waiting for an answer and accepted ones; counts only. Null where there is nothing or the person may not read quotes. */
  quotes?: { waiting: number; accepted: number; soon: number } | null;
  /** Temperature checks still due today and open issues; counts only. Null where there is nothing or the person may not see them. */
  temperatures?: { due: number; open: number } | null;
  /** Suppliers to order from within a day: a draft waits or something of theirs runs low. */
  orderBy?: { vendorId: string; name: string; time: string | null; today: boolean; deliveryDay: string; draft: boolean }[] | null;
  /** The two parts that are empty both when there is nothing and when the person may not see them: which of them the person may see. */
  may?: { sold: boolean; suppliers: boolean; quotes?: boolean; temperatures?: boolean };
}

export function greeting(name: string | null | undefined, hour: number): string {
  const first = name?.trim().split(/\s+/)[0];
  if (hour < 12) return first ? t("home.goodMorningName", { name: first }) : t("home.goodMorning");
  if (hour < 18) return first ? t("home.goodAfternoonName", { name: first }) : t("home.goodAfternoon");
  return first ? t("home.goodEveningName", { name: first }) : t("home.goodEvening");
}
