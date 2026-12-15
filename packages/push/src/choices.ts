import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/db";

/*
 * What one person wants to be told about, per kind and per way of telling (ADR 0033, phase 1). Kept in
 * `person_settings` under one key as the list of what they switched off, so no row means everything is on and a
 * kind added later starts on. It is the person's own choice in one business: never in a backup, never another's.
 */
export const NOTIFY_KINDS = ["published", "timeoff", "swap"] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export const NOTIFY_CHANNELS = ["push", "mail"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];
export const NOTIFY_OFF = "notify.off";
export type NotifyChoices = Record<NotifyChannel, Record<NotifyKind, boolean>>;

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
    Object.fromEntries(NOTIFY_KINDS.map((kind) => [kind, !off.has(`${channel}.${kind}`)])) as Record<NotifyKind, boolean>;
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
    for (const kind of NOTIFY_KINDS) {
      const v = (part as Record<string, unknown>)[kind];
      if (v === undefined) continue;
      if (typeof v !== "boolean") throw new InputError("Choose on or off.", `${channel}.${kind}`);
      if (v) off.delete(`${channel}.${kind}`);
      else off.add(`${channel}.${kind}`);
    }
  }
  // Only names that exist are kept, so the row can never grow with what a body made up.
  const clean = [...off].filter((name) => NOTIFY_CHANNELS.some((c) => NOTIFY_KINDS.some((k) => name === `${c}.${k}`))).sort();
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
