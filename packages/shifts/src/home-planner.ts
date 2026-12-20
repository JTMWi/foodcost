import type { CompanyScope } from "@foodcost/db";
import { dayBoard } from "./board.ts";
import { getShift } from "./shifts.ts";
import { openRequests } from "./mine.ts";
import { reminders } from "./reminders.ts";
import { mayPlan, personInReach, withTeam, type Reach } from "./scope.ts";
import { swapsToAnswer } from "./swaps.ts";
import { listTimeOff } from "./timeoff.ts";

/*
 * The planner's part of Home (plan "Home tab dashboard", phase 3): counts only, never names or numbers about a person
 * (ADR 0032). Each part is asked for by what the person may do, and counts only what is in their reach (ADR 0027).
 */
export interface PlannerHome {
  /** Who is in right now, from today's board (needs `clock correct`). */
  board: { in: number; break: number; waiting: number; late: number; missed: number; stillIn: number } | null;
  /** Answers waiting for this planner (needs `roster write`). */
  asks: { timeOff: number; swaps: number; shiftRequests: number } | null;
  /** What is due soon (needs `roster compliance`, and only for someone who plans everyone). */
  reminders: { dimona: number; flexiOk: number; expiring: number; blocked: number } | null;
}

export async function plannerHome(
  scope: CompanyScope,
  opts: { reach: Reach; userId?: string; board: boolean; asks: boolean; reminders: boolean; country: string; today: string; now?: number },
): Promise<PlannerHome> {
  const reach = opts.userId ? await withTeam(scope, opts.reach, opts.userId) : opts.reach;
  let board: PlannerHome["board"] = null;
  if (opts.board) {
    const { rows } = await dayBoard(scope, { day: opts.today, now: opts.now });
    const mine: typeof rows = [];
    for (const r of rows)
      if (await mayPlan(scope, reach, { siteId: r.siteId, positionId: r.shift?.positionId ?? null, staffId: r.staffId })) mine.push(r);
    const n = (...s: string[]) => mine.filter((r) => s.includes(r.status)).length;
    board = {
      in: n("in"),
      break: n("break"),
      waiting: n("waiting"),
      late: n("late"),
      missed: n("missed"),
      stillIn: mine.filter((r) => r.stillIn).length,
    };
  }

  let asks: PlannerHome["asks"] = null;
  if (opts.asks) {
    let timeOff = 0;
    for (const r of await listTimeOff(scope, { from: opts.today }))
      if (r.status === "asked" && (await personInReach(scope, reach, r.staffId))) timeOff++;
    let swaps = 0;
    for (const v of (await swapsToAnswer(scope, opts.now)).taken) {
      if (await mayPlan(scope, reach, v.shift)) swaps++;
    }
    let shiftRequests = 0;
    for (const r of await openRequests(scope)) {
      const shift = await getShift(scope, r.shiftId);
      if ((await mayPlan(scope, reach, shift)) && (await personInReach(scope, reach, r.staffId))) shiftRequests++;
    }
    asks = { timeOff, swaps, shiftRequests };
  }

  let due: PlannerHome["reminders"] = null;
  if (opts.reminders && reach.all) {
    const r = await reminders(scope, { country: opts.country, today: opts.today });
    if (r) due = { dimona: r.dimona.length, flexiOk: r.flexiOk.length, expiring: r.expiring.length, blocked: r.blocked };
  }
  return { board, asks, reminders: due };
}
