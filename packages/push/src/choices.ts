import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/db";

/*
 * What one person wants to be told about, per kind and per way of telling (ADR 0033, phase 1). Kept in
 * `person_settings` under one key as the list of what they switched off, so no row means everything is on and a
 * kind added later starts on. It is the person's own choice in one business: never in a backup, never another's.
 */
export const NOTIFY_KINDS = [
  "published",
  "timeoff",
  "swap",
  "asks",
  "task",
  "tasklate",
  "notclocked",
  "backup",
  "orderdue",
  "allergen",
  "quote",
  "news",
  "rentdue",
  "foodsafety",
] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export const NOTIFY_CHANNELS = ["push", "mail"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];
export const NOTIFY_OFF = "notify.off";
/** What mail is sent about. The other kinds (what planners are asked, a task given) only come to the phone. */
export const MAIL_KINDS: readonly NotifyKind[] = ["published", "timeoff", "swap"];
/** The kinds one way of telling knows. */
export const kindsOf = (channel: NotifyChannel): readonly NotifyKind[] => (channel === "mail" ? MAIL_KINDS : NOTIFY_KINDS);
export type NotifyChoices = Record<NotifyChannel, Partial<Record<NotifyKind, boolean>>>;

const isKind = (k: string): k is NotifyKind => (NOTIFY_KINDS as readonly string[]).includes(k);

async function offList(scope: CompanyScope, userId: string): Promise<Set<string>> {
  const row = await scope
    .selectFrom("person_settings")
    .select("value")
    .where("user_id", "=", userId)
    .where("key", "=", NOTIFY_OFF)
    .executeTakeFirst();
  if (!row) return new Set();
  try {
    const parsed: unknown = JSON.parse(row.value);
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export async function notifyChoices(scope: CompanyScope, userId: string): Promise<NotifyChoices> {
  const off = await offList(scope, userId);
  const of = (channel: NotifyChannel) =>
    Object.fromEntries(kindsOf(channel).map((kind) => [kind, !off.has(`${channel}.${kind}`)])) as Partial<Record<NotifyKind, boolean>>;
  return { push: of("push"), mail: of("mail") };
}

/** Whether this person wants this kind this way. A kind nobody can switch (the test, say) is always wanted. */
export async function wantsNotice(scope: CompanyScope, userId: string, channel: NotifyChannel, kind: string): Promise<boolean> {
  if (!isKind(kind)) return true;
  return !(await offList(scope, userId)).has(`${channel}.${kind}`);
}

/** Saves the switches that were sent and leaves the others as they are. */
export async function setNotifyChoices(scope: CompanyScope, userId: string, input: unknown, now = Date.now()): Promise<NotifyChoices> {
  const off = await offList(scope, userId);
  const sent = (input ?? {}) as Record<string, unknown>;
  for (const channel of NOTIFY_CHANNELS) {
    const part = sent[channel];
    if (part == null) continue;
    if (typeof part !== "object") throw new InputError("Choose on or off for each kind.", channel);
    for (const kind of kindsOf(channel)) {
      const v = (part as Record<string, unknown>)[kind];
      if (v === undefined) continue;
      if (typeof v !== "boolean") throw new InputError("Choose on or off.", `${channel}.${kind}`);
      if (v) off.delete(`${channel}.${kind}`);
      else off.add(`${channel}.${kind}`);
    }
  }
  // Only names that exist are kept, so the row can never grow with what a body made up.
  const clean = [...off].filter((name) => NOTIFY_CHANNELS.some((c) => kindsOf(c).some((k) => name === `${c}.${k}`))).sort();
  if (clean.length === 0) await scope.deleteFrom("person_settings").where("user_id", "=", userId).where("key", "=", NOTIFY_OFF).execute();
  else {
    const value = JSON.stringify(clean);
    await scope
      .insertInto("person_settings", { user_id: userId, key: NOTIFY_OFF, value, updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "user_id", "key"]).doUpdateSet({ value, updated_at: now }))
      .execute();
  }
  return notifyChoices(scope, userId);
}

/*
 * The reminder before a shift (ADR 0033, phase 3): off until the person picks how long before. Kept per person and
 * business like the switches above; no row means no reminder.
 */
export const REMINDER_KEY = "notify.reminder";
export const REMINDER_MINUTES = [30, 60, 120] as const;
/** How many minutes before a shift this person wants a reminder; 0 = none. */
export async function getReminder(scope: CompanyScope, userId: string): Promise<number> {
  const row = await scope
    .selectFrom("person_settings")
    .select("value")
    .where("user_id", "=", userId)
    .where("key", "=", REMINDER_KEY)
    .executeTakeFirst();
  const n = row ? Number(row.value) : 0;
  return (REMINDER_MINUTES as readonly number[]).includes(n) ? n : 0;
}
/** 0 (or nothing) switches it off; anything but 30, 60 or 120 is refused. */
export async function setReminder(scope: CompanyScope, userId: string, raw: unknown, now = Date.now()): Promise<number> {
  const n = raw == null ? 0 : raw;
  if (n !== 0 && !(REMINDER_MINUTES as readonly unknown[]).includes(n))
    throw new InputError("Choose no reminder, or 30 minutes, 1 hour or 2 hours before.", "reminder");
  if (n === 0) await scope.deleteFrom("person_settings").where("user_id", "=", userId).where("key", "=", REMINDER_KEY).execute();
  else
    await scope
      .insertInto("person_settings", { user_id: userId, key: REMINDER_KEY, value: String(n), updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "user_id", "key"]).doUpdateSet({ value: String(n), updated_at: now }))
      .execute();
  return n as number;
}
/** Everyone in the business who asked for a reminder, and how long before. */
export async function remindersSet(scope: CompanyScope): Promise<{ userId: string; minutes: number }[]> {
  const rows = await scope.selectFrom("person_settings").select(["user_id", "value"]).where("key", "=", REMINDER_KEY).execute();
  return rows
    .map((r) => ({ userId: r.user_id, minutes: Number(r.value) }))
    .filter((r) => (REMINDER_MINUTES as readonly number[]).includes(r.minutes));
}
