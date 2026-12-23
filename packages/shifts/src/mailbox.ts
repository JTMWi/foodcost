import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/db";
import { dayIn, pushLanguage, S, sayText, wantsNotice, type NotifyKind, type SayValue } from "@foodcost/push";
import type { PublishedPayload } from "./publish.ts";
import { forStaff, type Told } from "./shifts.ts";
import { formatTime } from "./time.ts";

/*
 * Mail about the roster (ADR 0025). What goes out is decided here, inside the transaction of what it is about, and
 * written to `mail_outbox`; the server sends from there later, outside any transaction. Nothing is queued unless an
 * owner switched mail on, and a person who opted out gets nothing. Mail is written in the language its person chose (`app.language`;
 * English for someone without a login or who has not chosen), by the same messages as the notifications (`say.ts` in `@foodcost/push`).
 */
export const MAIL_ON = "mail.enabled";
export const MAIL_PUBLISHED = "mail.published";
export const MAIL_TIMEOFF = "mail.timeoff";
export const MAIL_OPT_OUT = "mail.optOut";
export const MAIL_TRIES = 3;
/** Waits after the first and second failure; a mail still failing after the third try is given up on. */
export const RETRY_AFTER_MIN = [5, 30];
const LEASE_MIN = 10;

export interface MailSettings {
  /** The owner's switch for the whole business. */
  enabled: boolean;
  published: boolean;
  timeoff: boolean;
  /** People who asked for no mail. */
  optOut: string[];
}
async function read(scope: CompanyScope, key: string): Promise<string | null> {
  return (await scope.selectFrom("company_settings").select("value").where("key", "=", key).executeTakeFirst())?.value ?? null;
}
async function write(scope: CompanyScope, key: string, value: string, now: number) {
  await scope
    .insertInto("company_settings", { key, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

export async function mailSettings(scope: CompanyScope): Promise<MailSettings> {
  let optOut: string[] = [];
  try {
    const parsed = JSON.parse((await read(scope, MAIL_OPT_OUT)) ?? "[]");
    if (Array.isArray(parsed)) optOut = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    optOut = [];
  }
  return {
    enabled: (await read(scope, MAIL_ON)) === "1",
    published: (await read(scope, MAIL_PUBLISHED)) !== "0",
    timeoff: (await read(scope, MAIL_TIMEOFF)) !== "0",
    optOut,
  };
}
export async function setMailSettings(
  scope: CompanyScope,
  input: { enabled?: unknown; published?: unknown; timeoff?: unknown },
  now = Date.now(),
): Promise<MailSettings> {
  for (const [field, key] of [
    ["enabled", MAIL_ON],
    ["published", MAIL_PUBLISHED],
    ["timeoff", MAIL_TIMEOFF],
  ] as const) {
    const v = input[field];
    if (v === undefined) continue;
    if (typeof v !== "boolean") throw new InputError("Choose on or off.", field);
    await write(scope, key, v ? "1" : "0", now);
  }
  return mailSettings(scope);
}
/** A person asks for no mail, or for it again. */
export async function setMailOptOut(scope: CompanyScope, staffId: string, out: boolean, now = Date.now()): Promise<void> {
  const current = new Set((await mailSettings(scope)).optOut);
  if (out) current.add(staffId);
  else current.delete(staffId);
  await write(scope, MAIL_OPT_OUT, JSON.stringify([...current].sort()), now);
}

export interface QueuedMail {
  staffId: string | null;
  to: string;
  subject: string;
  body: string;
  kind: "published" | "timeoff" | "swap" | "test" | "order" | "loyalty";
  /** Queuing the same key again is a no-op. */
  key: string;
}
export async function queueMail(scope: CompanyScope, mail: QueuedMail, now = Date.now()): Promise<boolean> {
  const there = await scope.selectFrom("mail_outbox").select("id").where("key", "=", mail.key).executeTakeFirst();
  if (there) return false;
  await scope
    .insertInto("mail_outbox", {
      id: crypto.randomUUID(),
      staff_id: mail.staffId,
      to_email: mail.to,
      subject: mail.subject.slice(0, 200),
      body: mail.body.slice(0, 20_000),
      kind: mail.kind,
      key: mail.key,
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

/** A message in a language: its English text with `{{values}}` is its name. */
const say = (language: string, key: string, values?: Record<string, SayValue>) => sayText(language, S(key, values));
const rangeText = (language: string, from: string, to: string) =>
  from === to ? dayIn(language, from) : say(language, "{{date1}} to {{date2}}", { date1: from, date2: to });
const shiftText = (language: string, t: Told, sites: Map<string, string>) => {
  const s = forStaff(t);
  const span = s.hideEnd
    ? say(language, "from {{start}}", { start: formatTime(s.startMin) })
    : `${formatTime(s.startMin)}–${formatTime(s.endMin % 1440)}`;
  const line = say(language, "{{date}}, {{span}}", { date: dayIn(language, s.day), span });
  return sites.size > 1 ? say(language, "{{line}} at {{site}}", { line, site: sites.get(s.siteId) ?? say(language, "the site") }) : line;
};
/** Who gets a mail of this kind: not someone who asked for no mail, nor someone with a login who switched this kind off. */
async function recipient(scope: CompanyScope, staffId: string, optOut: Set<string>, kind: NotifyKind) {
  if (optOut.has(staffId)) return null;
  const row = await scope
    .selectFrom("staff")
    .select(["id", "display_name", "email", "archived_at", "user_id"])
    .where("id", "=", staffId)
    .executeTakeFirst();
  if (!row || row.archived_at != null || !row.email?.trim()) return null;
  if (row.user_id && !(await wantsNotice(scope, row.user_id, "mail", kind))) return null;
  const language = row.user_id ? await pushLanguage(scope, row.user_id) : "en";
  return { id: row.id, name: row.display_name, email: row.email.trim(), language };
}
const foot = (language: string) =>
  `\n\n${say(language, "You get this mail because your manager planned you in Shifty. Open the app to see your shifts and to stop these mails.")}`;

/** One mail per person for a publish: what they got, what changed and what was taken off. Returns how many were queued. */
export async function queueRosterMails(
  scope: CompanyScope,
  eventId: string,
  payload: PublishedPayload,
  productName: string,
  now = Date.now(),
): Promise<number> {
  const settings = await mailSettings(scope);
  if (!settings.enabled || !settings.published) return 0;
  const sites = new Map((await scope.selectFrom("sites").select(["id", "name"]).execute()).map((s) => [s.id, s.name]));
  const people = new Set<string>();
  for (const c of payload.changes) for (const t of [c.before, c.after]) if (t?.staffId) people.add(t.staffId);
  const optOut = new Set(settings.optOut);
  let queued = 0;
  for (const staffId of people) {
    const who = await recipient(scope, staffId, optOut, "published");
    if (!who) continue;
    const got: string[] = [];
    const changed: string[] = [];
    const lost: string[] = [];
    for (const c of payload.changes) {
      const mine = c.after?.staffId === staffId;
      const had = c.before?.staffId === staffId;
      if (mine && had)
        changed.push(
          say(who.language, "{{now}} (was {{was}})", {
            now: shiftText(who.language, c.after!, sites),
            was: shiftText(who.language, c.before!, sites),
          }),
        );
      else if (mine) got.push(shiftText(who.language, c.after!, sites));
      else if (had) lost.push(shiftText(who.language, c.before!, sites));
    }
    if (got.length + changed.length + lost.length === 0) continue;
    const lang = who.language;
    const parts = [say(lang, "Hello {{name}},", { name: who.name }), ""];
    if (got.length) parts.push(say(lang, "New shifts:"), ...got.map((l) => `- ${l}`), "");
    if (changed.length) parts.push(say(lang, "Changed shifts:"), ...changed.map((l) => `- ${l}`), "");
    if (lost.length) parts.push(say(lang, "Taken off your roster:"), ...lost.map((l) => `- ${l}`), "");
    const body = parts.join("\n").trimEnd() + foot(lang);
    const ok = await queueMail(
      scope,
      {
        staffId,
        to: who.email,
        subject: say(who.language, "{{product}}: your roster changed", { product: productName }),
        body,
        kind: "published",
        key: `published:${eventId}:${staffId}`,
      },
      now,
    );
    if (ok) queued++;
  }
  return queued;
}

/** The answer to a request for days off, to the person who asked. */
export async function queueTimeOffMail(
  scope: CompanyScope,
  input: { id: string; staffId: string; from: string; to: string; approved: boolean; answer: string | null },
  productName: string,
  now = Date.now(),
): Promise<boolean> {
  const settings = await mailSettings(scope);
  if (!settings.enabled || !settings.timeoff) return false;
  const who = await recipient(scope, input.staffId, new Set(settings.optOut), "timeoff");
  if (!who) return false;
  const lang = who.language;
  const days = rangeText(lang, input.from, input.to);
  const body = [
    say(lang, "Hello {{name}},", { name: who.name }),
    "",
    say(lang, input.approved ? "Your days off were approved: {{days}}." : "Your request for days off was not approved: {{days}}.", {
      days,
    }),
    ...(input.answer ? ["", say(lang, "Your manager wrote: {{answer}}", { answer: input.answer })] : []),
  ].join("\n");
  return queueMail(
    scope,
    {
      staffId: input.staffId,
      to: who.email,
      subject: say(lang, input.approved ? "{{product}}: days off approved" : "{{product}}: days off not approved", {
        product: productName,
      }),
      body: body + foot(lang),
      kind: "timeoff",
      key: `timeoff:${input.id}:${input.approved ? "yes" : "no"}`,
    },
    now,
  );
}

export interface DueMail {
  id: string;
  to: string;
  subject: string;
  body: string;
  attempts: number;
}
/** Takes mail that is due and holds it for ten minutes, so a second tick (or server) doesn't send it twice. */
export async function claimDue(scope: CompanyScope, now = Date.now(), limit = 20): Promise<DueMail[]> {
  const rows = await scope
    .selectFrom("mail_outbox")
    .select(["id", "to_email", "subject", "body", "attempts"])
    .where("status", "=", "queued")
    .where("next_try_at", "<=", now)
    .orderBy("created_at")
    .limit(limit)
    .execute();
  const out: DueMail[] = [];
  for (const r of rows) {
    await scope
      .updateTable("mail_outbox")
      .set({ attempts: r.attempts + 1, next_try_at: now + LEASE_MIN * 60_000 })
      .where("id", "=", r.id)
      .execute();
    out.push({ id: r.id, to: r.to_email, subject: r.subject, body: r.body, attempts: r.attempts + 1 });
  }
  return out;
}
export async function markSent(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  await scope.updateTable("mail_outbox").set({ status: "sent", sent_at: now, last_error: null }).where("id", "=", id).execute();
}
/** A failed try: tried again after a wait, and given up on after the third. The reason is kept short and plain. */
export async function markFailed(scope: CompanyScope, mail: DueMail, error: string, now = Date.now()): Promise<"retry" | "failed"> {
  const reason = error.replace(/\s+/g, " ").slice(0, 300);
  if (mail.attempts >= MAIL_TRIES) {
    await scope.updateTable("mail_outbox").set({ status: "failed", last_error: reason }).where("id", "=", mail.id).execute();
    return "failed";
  }
  const wait = RETRY_AFTER_MIN[mail.attempts - 1] ?? 30;
  await scope
    .updateTable("mail_outbox")
    .set({ last_error: reason, next_try_at: now + wait * 60_000 })
    .where("id", "=", mail.id)
    .execute();
  return "retry";
}

export interface OutboxFigures {
  queued: number;
  sentLastWeek: number;
  failed: { id: string; to: string; subject: string; error: string | null; at: number }[];
}
export async function outboxFigures(scope: CompanyScope, now = Date.now()): Promise<OutboxFigures> {
  const rows = await scope
    .selectFrom("mail_outbox")
    .select(["id", "to_email", "subject", "status", "last_error", "created_at", "sent_at"])
    .where("created_at", ">=", now - 7 * 86_400_000)
    .orderBy("created_at", "desc")
    .execute();
  return {
    queued: rows.filter((r) => r.status === "queued").length,
    sentLastWeek: rows.filter((r) => r.status === "sent").length,
    failed: rows
      .filter((r) => r.status === "failed")
      .slice(0, 10)
      .map((r) => ({ id: r.id, to: r.to_email, subject: r.subject, error: r.last_error, at: Number(r.created_at) })),
  };
}
/** Sent and given-up mail goes after 30 days; mail still queued after 3 days is dropped (it would be old news). */
export async function pruneOutbox(scope: CompanyScope, now = Date.now()): Promise<number> {
  const old = now - 30 * 86_400_000;
  const stale = now - 3 * 86_400_000;
  const a = await scope
    .deleteFrom("mail_outbox")
    .where("status", "in", ["sent", "failed"])
    .where("created_at", "<", old)
    .executeTakeFirst();
  const b = await scope.deleteFrom("mail_outbox").where("status", "=", "queued").where("created_at", "<", stale).executeTakeFirst();
  return Number(a?.numDeletedRows ?? 0) + Number(b?.numDeletedRows ?? 0);
}

/** A planner said no to a swap: both people hear it. (A yes needs no extra mail: the publish tells everyone.) */
export async function queueSwapRefusedMail(
  scope: CompanyScope,
  input: { id: string; staffIds: string[]; answer: string | null },
  productName: string,
  now = Date.now(),
): Promise<number> {
  const settings = await mailSettings(scope);
  if (!settings.enabled || !settings.published) return 0;
  let queued = 0;
  for (const staffId of input.staffIds) {
    const who = await recipient(scope, staffId, new Set(settings.optOut), "swap");
    if (!who) continue;
    const lang = who.language;
    const body = [
      say(lang, "Hello {{name}},", { name: who.name }),
      "",
      say(lang, "Your manager did not approve the shift swap. Nothing changed on the roster."),
      ...(input.answer ? ["", say(lang, "Your manager wrote: {{answer}}", { answer: input.answer })] : []),
    ].join("\n");
    if (
      await queueMail(
        scope,
        {
          staffId,
          to: who.email,
          subject: say(lang, "{{product}}: shift swap not approved", { product: productName }),
          body: body + foot(lang),
          kind: "swap",
          key: `swap:${input.id}:${staffId}`,
        },
        now,
      )
    )
      queued++;
  }
  return queued;
}
