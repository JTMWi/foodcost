import { memberNames } from "@foodcost/auth";
import type { Db } from "@foodcost/db";
import { withCompany } from "@foodcost/db";
import {
  claimDuePushes,
  markPushDone,
  markPushFailed,
  noteResult,
  prunePushOutbox,
  removeDevicesOf,
  targetsOf,
  type PushMessage,
  type Pusher,
} from "@foodcost/push";

type Log = (what: string, detail?: unknown) => void;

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

/** Twice a minute, and once an hour the old rows go. */
export function startPushSender(db: Db, pusher: Pusher, log: Log): () => void {
  let running = false;
  let ticks = 0;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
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
