import { getCompanyApps, memberNames, noticePeople, type StartApp } from "@foodcost/auth";
import type { Db } from "@foodcost/db";
import { withCompany } from "@foodcost/db";
import {
  claimDuePushes,
  markPushDone,
  markPushFailed,
  noteResult,
  prunePushOutbox,
  pushOn,
  removeDevicesOf,
  targetsOf,
  type PushMessage,
  type Pusher,
} from "@foodcost/push";

import { queueNotClockedIn, queueShiftReminders } from "@foodcost/roster";
import { queueLateTaskPushes } from "@foodcost/tasks";
import { queueBackupPushes, queueFoodSafetyPushes, queueOrderDuePushes } from "./kitchen-pushes.ts";
import { queueReturnsDuePushes } from "./rental-pushes.ts";

type Log = (what: string, detail?: unknown) => void;

/**
 * The notifications that follow the clock (ADR 0033, phase 3): the reminder before a shift, "not clocked in" and a
 * task that is late; and, from phase 4, a backup that failed. Asked once a minute per business that has notifications
 * on; who plans, who corrects the clock and who sees the backups is read from the memberships first, outside the
 * company transaction. The shift ones only where shifts are planned.
 */
export async function queueTimedPushes(db: Db, startApp: StartApp, now = Date.now()): Promise<number> {
  let queued = 0;
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const state = await withCompany(db, id, async (s) => ({ on: await pushOn(s), apps: await getCompanyApps(s, startApp) }));
    if (!state.on) continue;
    const people = await noticePeople(db, id);
    queued += await withCompany(db, id, async (s) => {
      let n = await queueBackupPushes(s, people.keepers, now);
      if (state.apps.rental) n += await queueReturnsDuePushes(s, people.renters, now);
      if (!state.apps.shifts) return n;
      n += (await queueShiftReminders(s, now)) + (await queueNotClockedIn(s, people.correctors, now));
      if (state.apps.tasks) n += await queueLateTaskPushes(s, people.planners, now);
      return n;
    });
  }
  return queued;
}

/**
 * What the food costing side has to say about the day (phase 4): an order that has to go out. Heavier than the rest (it
 * works out what is low and what is on order), so the sender asks for it every ten minutes, not every minute; every
 * notification is still only queued within half an hour of its moment.
 */
export async function queueKitchenPushes(db: Db, startApp: StartApp, now = Date.now()): Promise<number> {
  let queued = 0;
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const state = await withCompany(db, id, async (s) => ({ on: await pushOn(s), apps: await getCompanyApps(s, startApp) }));
    // An order is due only where stock is kept (ADR 0034): stock is off whenever food costing is.
    if (!state.on || !state.apps.stock) continue;
    const people = await noticePeople(db, id);
    queued += await withCompany(db, id, async (s) => {
      let n = await queueOrderDuePushes(s, people.orderers, now);
      if (state.apps.foodsafety) n += await queueFoodSafetyPushes(s, people.foodSafety, now);
      return n;
    });
  }
  return queued;
}

/**
 * One push to every phone of one person (ADR 0033). The phones are read in one transaction, the sending happens
 * outside any, and what each phone answered is written in another: a slow push service holds nothing. A phone that
 * is gone is forgotten here. Returns how many phones took it and why the others did not (never an address).
 */
export async function pushToPerson(
  db: Db,
  pusher: Pusher,
  companyId: string,
  userId: string,
  message: PushMessage | ((app: string) => PushMessage),
  now = Date.now(),
): Promise<{ phones: number; sent: number; reasons: string[] }> {
  const targets = await withCompany(db, companyId, (s) => targetsOf(s, userId));
  let sent = 0;
  const reasons: string[] = [];
  for (const t of targets) {
    const result = await pusher.send(t, typeof message === "function" ? message(t.app) : message);
    if (result.ok) sent++;
    else reasons.push(result.reason);
    await withCompany(db, companyId, (s) => noteResult(s, t.id, result.ok ? "ok" : result.gone ? "gone" : "failed", now));
  }
  return { phones: targets.length, sent, reasons };
}

/** Sends what is due, business by business. Someone who is no longer in the business gets nothing and loses their phones. */
export async function sendDuePushes(
  db: Db,
  pusher: Pusher,
  log: Log,
  now = Date.now(),
): Promise<{ sent: number; retry: number; failed: number }> {
  const total = { sent: 0, retry: 0, failed: 0 };
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const due = await withCompany(db, id, (s) => claimDuePushes(s, now));
    if (!due.length) continue;
    const members = await memberNames(
      db,
      id,
      due.map((d) => d.userId),
    );
    for (const push of due) {
      if (!members.has(push.userId)) {
        await withCompany(db, id, async (s) => {
          await removeDevicesOf(s, push.userId);
          await markPushDone(s, push.id, "nobody", now);
        });
        continue;
      }
      const { phones, sent, reasons } = await pushToPerson(db, pusher, id, push.userId, push, now);
      if (sent > 0 || phones === 0) {
        await withCompany(db, id, (s) => markPushDone(s, push.id, sent > 0 ? "sent" : "nobody", Date.now()));
        if (sent > 0) total.sent++;
        continue;
      }
      const result = await withCompany(db, id, (s) => markPushFailed(s, push, reasons[0] ?? "No phone took it.", Date.now()));
      total[result]++;
      log("warning", `A notification for a person of company ${id} could not be sent (${result}): ${(reasons[0] ?? "").slice(0, 200)}`);
    }
  }
  return total;
}

/** Twice a minute; once a minute what follows the clock is queued first (every ten minutes the food costing side's), and once an hour the old rows go. */
export function startPushSender(db: Db, pusher: Pusher, log: Log, startApp: StartApp = "kitchen"): () => void {
  let running = false;
  let ticks = 0;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        if (ticks % 2 === 0) await queueTimedPushes(db, startApp);
        if (ticks % 20 === 0) await queueKitchenPushes(db, startApp);
        await sendDuePushes(db, pusher, log);
        if (++ticks % 120 === 0)
          for (const { id } of await db.kysely.selectFrom("companies").select("id").execute())
            await withCompany(db, id, (s) => prunePushOutbox(s));
      } catch (e) {
        log("warning", `Sending notifications failed: ${(e as Error).message}`);
      } finally {
        running = false;
      }
    })();
  }, 30_000);
  timer.unref();
  return () => clearInterval(timer);
}
