import { randomUUID } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { queuePush } from "@foodcost/push";

/*
 * Announcements: something a planner tells everyone on the staff, one way. Nobody answers, reacts or is counted as
 * having read it; it is shown on My shifts until its last day or until a planner takes it away. The words are never
 * changed afterwards: a correction is a new announcement. The notification on the phone says only that there is
 * one (a locked screen shows it), never the words.
 */
export const ANNOUNCEMENT_MAX = 500;
/** With no last day given, an announcement is shown this many days. */
export const ANNOUNCEMENT_DAYS = 7;
export interface Announcement {
  id: string;
  text: string;
  /** The last day it is shown, or null: until it is taken away. */
  until: string | null;
  byName: string;
  at: number;
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const view = (r: { id: string; text: string; until: string | null; created_by_name: string; created_at: number }): Announcement => ({
  id: r.id,
  text: r.text,
  until: r.until,
  byName: r.created_by_name,
  at: Number(r.created_at),
});

/** What is shown now, newest first: not taken away, and not past its last day. */
export async function listAnnouncements(scope: CompanyScope, now = Date.now()): Promise<Announcement[]> {
  const today = dayOf(now);
  const rows = await scope
    .selectFrom("announcements")
    .select(["id", "text", "until", "created_by_name", "created_at"])
    .where("removed_at", "is", null)
    .orderBy("created_at", "desc")
    .execute();
  return rows.filter((r) => r.until == null || r.until >= today).map(view);
}

/**
 * Writes an announcement and queues a notification for everyone on the staff list who has a login, except whoever
 * wrote it. `until` is an ISO date from today on; left out, it is shown for `ANNOUNCEMENT_DAYS`; null, until taken away.
 */
export async function postAnnouncement(
  scope: CompanyScope,
  input: { text?: unknown; until?: unknown },
  by: { userId: string; name: string },
  now = Date.now(),
): Promise<{ announcement: Announcement; told: number }> {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) throw new InputError("Write what you want to tell everyone.", "text");
  if (text.length > ANNOUNCEMENT_MAX)
    throw new InputError(`Keep it under ${ANNOUNCEMENT_MAX} characters.`, "text", {
      key: "Keep it under {{ANNOUNCEMENT_MAX}} characters.",
      values: { ANNOUNCEMENT_MAX },
    });
  const today = dayOf(now);
  let until: string | null;
  if (input.until === undefined || input.until === "") until = dayOf(now + ANNOUNCEMENT_DAYS * 86_400_000);
  else if (input.until === null) until = null;
  else if (typeof input.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.until) && !Number.isNaN(Date.parse(input.until))) {
    if (input.until < today) throw new InputError("Choose today or a later day.", "until");
    until = input.until;
  } else throw new InputError("Choose the last day it is shown.", "until");

  const row = { id: randomUUID(), text, until, created_by: by.userId, created_by_name: by.name.trim() || "A planner", created_at: now };
  await scope.insertInto("announcements", { ...row, removed_at: null }).execute();

  const people = await scope
    .selectFrom("staff")
    .select(["user_id"])
    .where("archived_at", "is", null)
    .where("user_id", "is not", null)
    .execute();
  let told = 0;
  for (const userId of new Set(people.map((p) => p.user_id!))) {
    if (userId === by.userId) continue;
    const queued = await queuePush(
      scope,
      {
        userId,
        kind: "news",
        title: "New announcement",
        body: "Open My shifts to read it.",
        url: "/shifts/#my",
        tag: "news",
        key: `news:${row.id}:${userId}`,
      },
      now,
    );
    if (queued) told++;
  }
  return { announcement: view(row), told };
}

/** Takes an announcement away. False when there is none with that id (any more). */
export async function removeAnnouncement(scope: CompanyScope, id: string, now = Date.now()): Promise<boolean> {
  const row = await scope.selectFrom("announcements").select("id").where("id", "=", id).where("removed_at", "is", null).executeTakeFirst();
  if (!row) return false;
  await scope.updateTable("announcements").set({ removed_at: now }).where("id", "=", id).execute();
  return true;
}
