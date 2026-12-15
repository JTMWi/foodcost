import { createHash, randomBytes } from "node:crypto";
import type { CompanyScope } from "@foodcost/db";
import { momentOf } from "./local.ts";
import { toldShifts } from "./publish.ts";
import { forStaff } from "./shifts.ts";
import { addDays } from "./time.ts";

/*
 * A private calendar address for each person (ADR 0026): their told shifts as an iCalendar feed that a phone calendar
 * can subscribe to. The address holds a random secret; only a hash of it is kept, so a copy of the database can't
 * open anyone's calendar, and making a new address ends the old one. It shows what staff were told, nothing else:
 * no colleagues, no hours, no notes that staff don't see.
 */
export const FEED_DAYS_BACK = 7;
export const FEED_DAYS_AHEAD = 60;
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export interface IcsEvent {
  uid: string;
  startsAt: number;
  /** null for a shift with no shown end: the event has a start only. */
  endsAt: number | null;
  summary: string;
  description: string | null;
}
const stamp = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
/** A line of at most 75 bytes; longer ones continue on the next line after a space (RFC 5545, 3.1). */
export function fold(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    if (bytes + size > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}
export function icsOf(input: { name: string; now: number; events: IcsEvent[] }): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Shifty//Roster//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(input.name)}`,
  ];
  for (const e of input.events) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp(input.now)}`, `DTSTART:${stamp(e.startsAt)}`);
    if (e.endsAt !== null) lines.push(`DTEND:${stamp(e.endsAt)}`);
    lines.push(`SUMMARY:${escapeText(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** Whether the person has an address, and since when; never the address itself. */
export async function feedOf(scope: CompanyScope, staffId: string): Promise<{ exists: boolean; createdAt: number | null }> {
  const row = await scope.selectFrom("calendar_feeds").select("created_at").where("staff_id", "=", staffId).executeTakeFirst();
  return { exists: Boolean(row), createdAt: row ? Number(row.created_at) : null };
}
/** A new address; the old one stops working. The token is shown once: it starts with the business id, then the secret. */
export async function makeFeed(scope: CompanyScope, companyId: string, staffId: string, now = Date.now()): Promise<{ token: string }> {
  const secret = randomBytes(32).toString("base64url");
  await scope.deleteFrom("calendar_feeds").where("staff_id", "=", staffId).execute();
  await scope
    .insertInto("calendar_feeds", { id: crypto.randomUUID(), staff_id: staffId, secret_hash: hash(secret), created_at: now })
    .execute();
  return { token: `${companyId}.${secret}` };
}
export async function removeFeed(scope: CompanyScope, staffId: string): Promise<void> {
  await scope.deleteFrom("calendar_feeds").where("staff_id", "=", staffId).execute();
}
/** "<business id>.<secret>" split, or null when it can't be one. */
export function splitToken(token: string): { companyId: string; secret: string } | null {
  const m = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/.exec(token);
  return m ? { companyId: m[1]!, secret: m[2]! } : null;
}
/** The calendar for a secret, or null for one that is unknown, replaced, or of someone no longer in the list. */
export async function calendarOf(
  scope: CompanyScope,
  secret: string,
  now = Date.now(),
): Promise<{
  ics: string;
  /** The login the person is linked to, if any: the caller checks it still belongs to the business. */ userId: string | null;
} | null> {
  const feed = await scope.selectFrom("calendar_feeds").select("staff_id").where("secret_hash", "=", hash(secret)).executeTakeFirst();
  if (!feed) return null;
  const person = await scope
    .selectFrom("staff")
    .select(["display_name", "archived_at", "user_id"])
    .where("id", "=", feed.staff_id)
    .executeTakeFirst();
  if (!person || person.archived_at != null) return null;
  const today = new Date(now).toISOString().slice(0, 10);
  const shifts = await toldShifts(scope, {
    from: addDays(today, -FEED_DAYS_BACK),
    to: addDays(today, FEED_DAYS_AHEAD),
    staffId: feed.staff_id,
  });
  const sites = new Map((await scope.selectFrom("sites").select(["id", "name", "time_zone"]).execute()).map((s) => [s.id, s]));
  const positions = new Map((await scope.selectFrom("positions").select(["id", "name"]).execute()).map((p) => [p.id, p.name]));
  const events: IcsEvent[] = shifts.map((t) => {
    const s = forStaff(t);
    const site = sites.get(s.siteId);
    const zone = site?.time_zone ?? "UTC";
    const position = s.positionId ? positions.get(s.positionId) : null;
    return {
      uid: `${t.id}@shifty`,
      startsAt: momentOf(s.day, s.startMin, zone),
      endsAt: s.hideEnd ? null : momentOf(s.day, s.endMin, zone),
      summary: `Shift${position ? `: ${position}` : ""}${site ? ` at ${site.name}` : ""}`,
      description: s.note,
    };
  });
  return { ics: icsOf({ name: "My shifts", now, events }), userId: person.user_id };
}
