import { noticePeople } from "@foodcost/auth";
import { RETRY_MS, readLastRun } from "@foodcost/backup";
import type { CompanyScope, Db } from "@foodcost/db";
import { withCompany } from "@foodcost/db";
import { queuePush, S } from "@foodcost/push";
import { said } from "@foodcost/roster";
import { listIssues } from "@foodcost/foodsafety";
import { orderReminders } from "@foodcost/stock";

/*
 * The notifications of the food costing side (ADR 0033, phase 4): a backup that failed, an order that has to go out
 * today, ingredients whose allergens need a second look. Like the roster's they are queued once, from a key that holds
 * their moment, and only while it is still news. What they say is what happened and a day or a count: never a
 * supplier, a price, a file, a place a backup is copied to, or what went wrong (the screen says that).
 */

const MIN = 60_000;
/** How long after its moment something is still worth telling (as in the roster's timed notifications). */
const FRESH_MS = 30 * MIN;
/** A failed night is told once its retries are over: nothing newer than this since the last try means none is coming. */
const RETRIES_OVER_MS = RETRY_MS + 5 * MIN;
/** An order with a time is reminded of this long before it; one that holds until the day ends, from eight in the morning. */
const ORDER_LEAD_MS = 2 * 60 * MIN;
const ORDER_LEAD_UNTIMED_MS = 16 * 60 * MIN;

/**
 * "The nightly backup failed" to whoever sees the backups (owners and admins): after the last of its tries, and when it was
 * made but a copy to another place did not arrive. Reads the same note the Backups screen reads, so the two never disagree.
 */
export async function queueBackupPushes(scope: CompanyScope, keepers: string[], now = Date.now()): Promise<number> {
  if (keepers.length === 0) return 0;
  const run = await readLastRun(scope);
  if (!run) return 0;
  const failed = !run.ok;
  const copyFailed = run.ok && run.copies.some((c) => !c.ok);
  if (!failed && !copyFailed) return 0;
  const moment = failed ? run.at + RETRIES_OVER_MS : run.at;
  if (now < moment || now - moment >= FRESH_MS) return 0;
  let n = 0;
  for (const userId of keepers) {
    const queued = await queuePush(
      scope,
      {
        userId,
        kind: "backup",
        ...said(
          S(failed ? "Backup failed" : "Backup copy failed"),
          S(
            failed
              ? "The nightly backup could not be made. Open the back office, Backups, to see why."
              : "The nightly backup was made, but not every copy reached its place. Open the back office, Backups.",
          ),
        ),
        url: "/admin/#backups",
        tag: "backup",
        key: `backup:${run.at}:${userId}`,
      },
      now,
    );
    if (queued) n++;
  }
  return n;
}

/**
 * "An order has to go out today" to whoever sets orders up, for each supplier whose deadline is today and for whom a draft
 * order waits or something runs low (what Home shows as a reminder). Two hours before the deadline, or from eight in the
 * morning when it holds until the day ends. It names the delivery, never the supplier or what is in the order.
 */
export async function queueOrderDuePushes(scope: CompanyScope, orderers: string[], now = Date.now()): Promise<number> {
  if (orderers.length === 0) return 0;
  let n = 0;
  for (const r of await orderReminders(scope, now)) {
    if (!r.today || now >= r.at) continue;
    const moment = r.at - (r.time ? ORDER_LEAD_MS : ORDER_LEAD_UNTIMED_MS);
    if (now < moment || now - moment >= FRESH_MS) continue;
    for (const userId of orderers) {
      const queued = await queuePush(
        scope,
        {
          userId,
          kind: "orderdue",
          ...said(S("An order is due"), S("An order for the delivery of {{date}} has to go out today.", { date: r.deliveryDay })),
          url: "/inventory/#orders",
          tag: `orderdue-${r.vendorId}`,
          key: `orderdue:${r.vendorId}:${r.at}:${userId}`,
        },
        now,
      );
      if (queued) n++;
    }
  }
  return n;
}

/** "N ingredients need a second look at their allergens", to the people who may confirm them, after a look at the food databases. */
export async function queueAllergenPushes(scope: CompanyScope, checkers: string[], count: number, at: number): Promise<number> {
  if (count <= 0 || checkers.length === 0) return 0;
  let n = 0;
  for (const userId of checkers) {
    const queued = await queuePush(
      scope,
      {
        userId,
        kind: "allergen",
        ...said(
          S("Allergens to check"),
          count === 1
            ? S("1 ingredient needs a second look at its allergens.")
            : S("{{count}} ingredients need a second look at their allergens.", { count }),
        ),
        url: "/#recipes/allergens",
        tag: "allergen",
        key: `allergen:${at}:${userId}`,
      },
      at,
    );
    if (queued) n++;
  }
  return n;
}

/**
 * "A customer answered a quote" to the people who send quotes, once per answer. Only that it was accepted or declined: never the
 * customer, the number, a price or a message (the screen says that).
 */
export async function queueQuoteAnswerPushes(
  scope: CompanyScope,
  senders: string[],
  quoteId: string,
  answer: "accepted" | "declined",
  at: number,
): Promise<number> {
  let n = 0;
  for (const userId of senders) {
    const queued = await queuePush(
      scope,
      {
        userId,
        kind: "quote",
        ...said(S("Quote answered"), answer === "accepted" ? S("A customer accepted a quote.") : S("A customer declined a quote.")),
        url: "/admin/#quotes",
        tag: "quote",
        key: `quote:${quoteId}:${answer}:${at}:${userId}`,
      },
      at,
    );
    if (queued) n++;
  }
  return n;
}

/** After a customer answers from the page: tells the people who send quotes. Never fails the answer. */
export async function tellQuoteSenders(
  db: Db,
  companyId: string,
  quoteId: string,
  answer: "accepted" | "declined",
  at = Date.now(),
): Promise<void> {
  try {
    const people = await noticePeople(db, companyId);
    await withCompany(db, companyId, (s) => queueQuoteAnswerPushes(s, people.senders, quoteId, answer, at));
  } catch {
    // The customer's answer is saved; a push that could not be queued is not worth an error page.
  }
}

/** After the scheduled look at the allergen records: tells one business's checkers how many ingredients it marked. */
export async function tellAllergenCheckers(db: Db, companyId: string, count: number, at: number): Promise<number> {
  if (count <= 0) return 0;
  const people = await noticePeople(db, companyId);
  return withCompany(db, companyId, (s) => queueAllergenPushes(s, people.checkers, count, at));
}

/**
 * "A temperature was outside its limits" to the people who record temperatures (`foodsafety write`), once for each issue that was opened within the
 * last half hour and is still open (a reading from a screen or, later, a sensor). It says only that there is one: never the place or the figure
 * (the Temperatures screen says that).
 */
export async function queueFoodSafetyPushes(scope: CompanyScope, recorders: string[], now = Date.now()): Promise<number> {
  if (recorders.length === 0) return 0;
  let n = 0;
  for (const issue of await listIssues(scope, { open: true, limit: 50 })) {
    if (now < issue.openedAt || now - issue.openedAt >= FRESH_MS) continue;
    for (const userId of recorders) {
      const queued = await queuePush(
        scope,
        {
          userId,
          kind: "foodsafety",
          ...said(
            S("Temperature out of range"),
            S("A temperature was outside its limits. Open Temperatures to see which place and what to do."),
          ),
          url: "/inventory/#temperatures",
          tag: "foodsafety",
          key: `foodsafety:${issue.id}:${userId}`,
        },
        now,
      );
      if (queued) n++;
    }
  }
  return n;
}
