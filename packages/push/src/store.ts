import { createHash, randomUUID } from "node:crypto";
import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/db";
import { wantsNotice } from "./choices.ts";
import { cleanEndpoint } from "./hosts.ts";
import { pushLanguage, sayText, type Said } from "./say.ts";
import type { PushMessage, PushTarget } from "./send.ts";

/*
 * What the server keeps about push (ADR 0033): the business's switch, the phones people switched on, and what waits
 * to go out. Nothing here talks to a push service; `apps/server/src/push-service.ts` does, between transactions.
 */
export const PUSH_ON = "push.enabled";
/** The apps whose service worker can hold a subscription. */
export const PUSH_APPS = ["shifts", "web", "rentout"] as const;
export type PushApp = (typeof PUSH_APPS)[number];
/** Phones and browsers one person may have switched on in one business. */
export const DEVICES_MAX = 10;
/** Failed tries in a row after which a phone is forgotten. */
export const FAILURES_MAX = 5;
export const PUSH_TRIES = 3;
/** Waits after the first and second failure; a push still failing after the third try is given up on. */
export const RETRY_AFTER_MIN = [2, 15];
const LEASE_MIN = 10;

/** The owner's switch for the whole business; off until someone switches it on. */
export async function pushOn(scope: CompanyScope): Promise<boolean> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", PUSH_ON).executeTakeFirst();
  return row?.value === "1";
}
export async function setPushOn(scope: CompanyScope, on: unknown, now = Date.now()): Promise<boolean> {
  if (typeof on !== "boolean") throw new InputError("Choose on or off.", "enabled");
  const value = on ? "1" : "0";
  await scope
    .insertInto("company_settings", { key: PUSH_ON, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return on;
}

const hashOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");
const KEY = /^[A-Za-z0-9_-]+$/;
const keyBytes = (raw: unknown) =>
  typeof raw === "string" && raw.length <= 200 && KEY.test(raw) ? Buffer.from(raw, "base64url").length : 0;

export interface PushDevice {
  id: string;
  app: string;
  label: string;
  createdAt: number;
  /** When a push last reached it; null before the first. */
  lastOkAt: number | null;
}
export interface NewSubscription {
  endpoint?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown } | null;
  app?: unknown;
  label?: unknown;
}
/**
 * A phone or browser is switched on for this person. The same browser again (it hands out the same address) is the
 * same row, and belongs to whoever switched it on last: two people sharing a phone never both get the other's pushes.
 */
export async function addSubscription(scope: CompanyScope, userId: string, input: NewSubscription, now = Date.now()): Promise<PushDevice> {
  const endpoint = cleanEndpoint(input.endpoint);
  if (!endpoint)
    throw new InputError("This browser's push service is not one this server knows (Chrome, Safari, Firefox and Edge are).", "endpoint");
  const p256dh = input.keys?.p256dh;
  const auth = input.keys?.auth;
  if (keyBytes(p256dh) !== 65 || keyBytes(auth) !== 16)
    throw new InputError("The browser sent keys that can't be used. Switch notifications off and on again.", "keys");
  if (!(PUSH_APPS as readonly unknown[]).includes(input.app)) throw new InputError("Say which app this is for.", "app");
  const label = (typeof input.label === "string" ? input.label.replace(/\s+/g, " ").trim() : "").slice(0, 60) || "A browser";
  const hash = hashOf(endpoint);
  const there = await scope
    .selectFrom("push_subscriptions")
    .select(["id", "created_at"])
    .where("endpoint_hash", "=", hash)
    .executeTakeFirst();
  const values = {
    user_id: userId,
    app: input.app as string,
    endpoint,
    p256dh: p256dh as string,
    auth: auth as string,
    label,
    failures: 0,
  };
  if (there) {
    await scope.updateTable("push_subscriptions").set(values).where("id", "=", there.id).execute();
    return { id: there.id, app: values.app, label, createdAt: Number(there.created_at), lastOkAt: null };
  }
  const mine = await scope.selectFrom("push_subscriptions").select("id").where("user_id", "=", userId).execute();
  if (mine.length >= DEVICES_MAX)
    throw new InputError(
      `You have notifications on for ${DEVICES_MAX} phones and browsers already. Take one off the list first.`,
      "endpoint",
      {
        key: "You have notifications on for {{DEVICES_MAX}} phones and browsers already. Take one off the list first.",
        values: { DEVICES_MAX },
      },
    );
  const id = randomUUID();
  await scope.insertInto("push_subscriptions", { id, ...values, endpoint_hash: hash, created_at: now, last_ok_at: null }).execute();
  return { id, app: values.app, label, createdAt: now, lastOkAt: null };
}
export async function listDevices(scope: CompanyScope, userId: string): Promise<PushDevice[]> {
  const rows = await scope
    .selectFrom("push_subscriptions")
    .select(["id", "app", "label", "created_at", "last_ok_at"])
    .where("user_id", "=", userId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    app: r.app,
    label: r.label,
    createdAt: Number(r.created_at),
    lastOkAt: r.last_ok_at == null ? null : Number(r.last_ok_at),
  }));
}
/** The person's own row for the browser that holds this address, if it is switched on. */
export async function deviceOfEndpoint(scope: CompanyScope, userId: string, endpoint: unknown): Promise<string | null> {
  if (typeof endpoint !== "string" || endpoint.length > 2000) return null;
  const row = await scope
    .selectFrom("push_subscriptions")
    .select("id")
    .where("endpoint_hash", "=", hashOf(endpoint))
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row?.id ?? null;
}
/** Takes one of the person's own phones off; true when there was one. */
export async function removeDevice(scope: CompanyScope, userId: string, id: string): Promise<boolean> {
  const done = await scope.deleteFrom("push_subscriptions").where("id", "=", id).where("user_id", "=", userId).executeTakeFirst();
  return Number(done?.numDeletedRows ?? 0) > 0;
}
/** Everything of one person: they left the business or were taken off the team. */
export async function removeDevicesOf(scope: CompanyScope, userId: string): Promise<number> {
  const done = await scope.deleteFrom("push_subscriptions").where("user_id", "=", userId).executeTakeFirst();
  return Number(done?.numDeletedRows ?? 0);
}
export interface Target extends PushTarget {
  id: string;
  /** Which app it was switched on in, so a tap opens that app. */
  app: string;
}
/** Where a person's pushes go. Only the sender reads this: the addresses never leave the server. */
export async function targetsOf(scope: CompanyScope, userId: string): Promise<Target[]> {
  return scope.selectFrom("push_subscriptions").select(["id", "app", "endpoint", "p256dh", "auth"]).where("user_id", "=", userId).execute();
}
/** What a try told about one phone: it worked, it is gone for good, or it failed (forgotten after five in a row). */
export async function noteResult(scope: CompanyScope, id: string, result: "ok" | "gone" | "failed", now = Date.now()): Promise<void> {
  if (result === "gone") {
    await scope.deleteFrom("push_subscriptions").where("id", "=", id).execute();
    return;
  }
  if (result === "ok") {
    await scope.updateTable("push_subscriptions").set({ failures: 0, last_ok_at: now }).where("id", "=", id).execute();
    return;
  }
  const row = await scope.selectFrom("push_subscriptions").select("failures").where("id", "=", id).executeTakeFirst();
  if (!row) return;
  if (row.failures + 1 >= FAILURES_MAX) await scope.deleteFrom("push_subscriptions").where("id", "=", id).execute();
  else
    await scope
      .updateTable("push_subscriptions")
      .set({ failures: row.failures + 1 })
      .where("id", "=", id)
      .execute();
}

export interface QueuedPush extends PushMessage {
  userId: string;
  /** What it is about: one of `NOTIFY_KINDS`, which the person can switch off, or another name ("test") nobody can. */
  kind: string;
  /** Queuing the same key again is a no-op. */
  key: string;
  /** The same words as messages: written in the language of the person it goes to (`say.ts`), `title` and `body` being the English. */
  say?: { title?: Said; body?: Said };
}
/**
 * Queues a push for every phone of one person, inside the transaction of what it is about. Nothing is queued while
 * the business has push off, the person has no phone switched on, or they switched this kind off. Returns whether a
 * row was written.
 */
export async function queuePush(scope: CompanyScope, push: QueuedPush, now = Date.now()): Promise<boolean> {
  if (!(await pushOn(scope))) return false;
  const phone = await scope.selectFrom("push_subscriptions").select("id").where("user_id", "=", push.userId).limit(1).executeTakeFirst();
  if (!phone) return false;
  if (!(await wantsNotice(scope, push.userId, "push", push.kind))) return false;
  const there = await scope.selectFrom("push_outbox").select("id").where("key", "=", push.key).executeTakeFirst();
  if (there) return false;
  const language = push.say ? await pushLanguage(scope, push.userId) : "en";
  const title = push.say?.title ? sayText(language, push.say.title) : push.title;
  const body = push.say?.body ? sayText(language, push.say.body) : push.body;
  await scope
    .insertInto("push_outbox", {
      id: randomUUID(),
      user_id: push.userId,
      kind: push.kind.slice(0, 60),
      title: title.slice(0, 80),
      body: body.slice(0, 300),
      url: push.url.slice(0, 300),
      tag: push.tag?.slice(0, 60) ?? null,
      key: push.key,
      status: "queued",
      attempts: 0,
      next_try_at: now,
      last_error: null,
      created_at: now,
      sent_at: null,
    })
    .execute();
  return true;
}
export interface DuePush extends PushMessage {
  id: string;
  userId: string;
  attempts: number;
}
/** Takes what is due and holds it for ten minutes, so a second tick (or server) doesn't send it twice. */
export async function claimDuePushes(scope: CompanyScope, now = Date.now(), limit = 50): Promise<DuePush[]> {
  const rows = await scope
    .selectFrom("push_outbox")
    .select(["id", "user_id", "title", "body", "url", "tag", "attempts"])
    .where("status", "=", "queued")
    .where("next_try_at", "<=", now)
    .orderBy("created_at")
    .orderBy("id")
    .limit(limit)
    .execute();
  const out: DuePush[] = [];
  for (const r of rows) {
    await scope
      .updateTable("push_outbox")
      .set({ attempts: r.attempts + 1, next_try_at: now + LEASE_MIN * 60_000 })
      .where("id", "=", r.id)
      .execute();
    out.push({ id: r.id, userId: r.user_id, title: r.title, body: r.body, url: r.url, tag: r.tag, attempts: r.attempts + 1 });
  }
  return out;
}
/** How a queued push ended: it reached a phone, or the person had none left ("nobody"). */
export async function markPushDone(scope: CompanyScope, id: string, status: "sent" | "nobody", now = Date.now()): Promise<void> {
  await scope
    .updateTable("push_outbox")
    .set({ status, sent_at: status === "sent" ? now : null, last_error: null })
    .where("id", "=", id)
    .execute();
}
/** No phone took it: tried again after a wait, and given up on after the third try. */
export async function markPushFailed(scope: CompanyScope, push: DuePush, error: string, now = Date.now()): Promise<"retry" | "failed"> {
  const reason = error.replace(/\s+/g, " ").slice(0, 300);
  if (push.attempts >= PUSH_TRIES) {
    await scope.updateTable("push_outbox").set({ status: "failed", last_error: reason }).where("id", "=", push.id).execute();
    return "failed";
  }
  const wait = RETRY_AFTER_MIN[push.attempts - 1] ?? 15;
  await scope
    .updateTable("push_outbox")
    .set({ last_error: reason, next_try_at: now + wait * 60_000 })
    .where("id", "=", push.id)
    .execute();
  return "retry";
}
/** How long a row of the queue is kept: it holds the words that were sent, so not longer than the figures need. */
export const KEPT_DAYS = 3;
export interface PushFigures {
  /** People with at least one phone switched on, and how many phones that is. */
  people: number;
  devices: number;
  queued: number;
  /** Sent and not delivered in the days the queue is kept (`KEPT_DAYS`). */
  sentLately: number;
  failedLately: number;
  /** Those days per kind of notification, most sent first; a kind nothing was queued for is left out. */
  kinds: { kind: string; sent: number; failed: number }[];
  /** Why notifications could not be delivered, most frequent first: what the push service answered, never an address. */
  failures: { reason: string; count: number; lastAt: number }[];
}
export async function pushFigures(scope: CompanyScope, now = Date.now()): Promise<PushFigures> {
  const phones = await scope.selectFrom("push_subscriptions").select("user_id").execute();
  const rows = await scope
    .selectFrom("push_outbox")
    .select(["status", "kind", "last_error", "created_at"])
    .where("created_at", ">=", now - KEPT_DAYS * 86_400_000)
    .execute();
  const kinds = new Map<string, { kind: string; sent: number; failed: number }>();
  const failures = new Map<string, { reason: string; count: number; lastAt: number }>();
  for (const r of rows) {
    if (r.status !== "sent" && r.status !== "failed") continue;
    const k = kinds.get(r.kind) ?? { kind: r.kind, sent: 0, failed: 0 };
    k[r.status]++;
    kinds.set(r.kind, k);
    if (r.status !== "failed") continue;
    const reason = (r.last_error ?? "").slice(0, 160) || "No reason was kept.";
    const f = failures.get(reason) ?? { reason, count: 0, lastAt: 0 };
    f.count++;
    f.lastAt = Math.max(f.lastAt, Number(r.created_at));
    failures.set(reason, f);
  }
  return {
    kinds: [...kinds.values()].sort((a, b) => b.sent + b.failed - (a.sent + a.failed) || a.kind.localeCompare(b.kind)),
    failures: [...failures.values()]
      .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt || a.reason.localeCompare(b.reason))
      .slice(0, 5),
    people: new Set(phones.map((p) => p.user_id)).size,
    devices: phones.length,
    queued: rows.filter((r) => r.status === "queued").length,
    sentLately: rows.filter((r) => r.status === "sent").length,
    failedLately: rows.filter((r) => r.status === "failed").length,
  };
}
/** Rows that ended go after `KEPT_DAYS` days, and so does one still queued by then: it would be old news. */
export async function prunePushOutbox(scope: CompanyScope, now = Date.now()): Promise<number> {
  const done = await scope
    .deleteFrom("push_outbox")
    .where("created_at", "<", now - KEPT_DAYS * 86_400_000)
    .executeTakeFirst();
  return Number(done?.numDeletedRows ?? 0);
}
