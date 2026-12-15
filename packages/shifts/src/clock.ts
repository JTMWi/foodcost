import { InputError, type CompanyScope } from "@foodcost/db";
import { toldShifts } from "./publish.ts";
import { absMinute, businessDayOf, localOf, momentOf } from "./local.ts";
import { addDays, dayOf, mondayOf, parseTime } from "./time.ts";

/*
 * The clock (ADR 0024): clock in, breaks, clock out. Every one is an event, so the record is never edited:
 * a mistake is put right by a `clock.corrected` event that says who, why and what it replaced. What a person
 * is doing now, and the sessions of a day, are worked out from the events each time they are asked for.
 */
/** "till": clocked in on our own till, which sends it over the till contract (one clock for the till and the timesheet). */
export const SOURCES = ["phone", "kiosk", "nfc", "manual", "till"] as const;
export type ClockSource = (typeof SOURCES)[number];
export const ACTIONS = ["in", "break_start", "break_end", "out"] as const;
export type ClockAction = (typeof ACTIONS)[number];
type ClockType = "clock.in" | "clock.out" | "break.start" | "break.end";
const TYPE_OF: Record<ClockAction, ClockType> = { in: "clock.in", out: "clock.out", break_start: "break.start", break_end: "break.end" };
const CLOCK_TYPES = ["clock.in", "clock.out", "break.start", "break.end", "clock.corrected"];

/** How early before a shift, and how late after it, a clock-in still counts as being for that shift. */
const MATCH_MINUTES = 180;
/** A session open longer than this is forgotten: the person may clock in again and a manager is shown it. */
export const STALE_HOURS = 20;

export interface ClockEvent {
  id: string;
  type: ClockType;
  staffId: string;
  at: number;
  siteId: string | null;
  shiftId: string | null;
  /** The business day it belongs to. */
  day: string;
  source: ClockSource;
  /** A manager moved it or wrote it in. */
  corrected: boolean;
  seq: number;
  /** An own-device clock-in that the site's place rules did not accept and let through (ADR 0029): a manager is shown it. */
  outside?: boolean;
}
export interface Session {
  staffId: string;
  siteId: string | null;
  shiftId: string | null;
  day: string;
  inAt: number;
  outAt: number | null;
  breaks: { from: number; to: number | null }[];
  inEventId: string;
  outEventId: string | null;
  /** Any of its times was moved or written in by a manager. */
  corrected: boolean;
  /** Never closed, and the person clocked in again later: a manager has to write the missing clock-out in. */
  abandoned: boolean;
}
export const minutesOf = (ms: number) => Math.round(ms / 60_000);
/** Minutes worked in a session: from in to out (or to `now` while it runs) without its breaks. */
export function sessionMinutes(s: Session, now: number): number {
  const end = s.outAt ?? now;
  const brk = s.breaks.reduce((n, b) => n + Math.max(0, Math.min(b.to ?? end, end) - b.from), 0);
  return Math.max(0, minutesOf(end - s.inAt - brk));
}

interface Row {
  seq: number;
  id: string;
  site_id: string | null;
  user_id: string | null;
  type: string;
  business_date: string | null;
  payload: string;
  at: number | string;
}
const json = (text: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** The clock events of these days, corrections applied, oldest first. `staffId`: one person's only. */
export async function clockEvents(scope: CompanyScope, opts: { from: string; to: string; staffId?: string | null }): Promise<ClockEvent[]> {
  let q = scope
    .selectFrom("events")
    .select(["seq", "id", "site_id", "user_id", "type", "business_date", "payload", "at"])
    .where("type", "in", CLOCK_TYPES)
    .where("business_date", ">=", opts.from)
    .where("business_date", "<=", opts.to);
  // One person's events are cut out in the database, so a year of one person's hours does not load everyone's. The
  // check below stays: `_` and `%` in an id only widen the match, never narrow it.
  if (opts.staffId && /^[A-Za-z0-9_-]+$/.test(opts.staffId)) q = q.where("payload", "like", `%"staffId":"${opts.staffId}"%`);
  const rows = (await q.execute()) as Row[];
  rows.sort((a, b) => Number(a.seq) - Number(b.seq));
  const byId = new Map<string, ClockEvent>();
  for (const r of rows) {
    const p = json(r.payload);
    const staffId = typeof p.staffId === "string" ? p.staffId : null;
    if (!staffId || (opts.staffId && staffId !== opts.staffId)) continue;
    if (r.type !== "clock.corrected") {
      byId.set(r.id, {
        id: r.id,
        type: r.type as ClockType,
        staffId,
        at: Number(r.at),
        siteId: r.site_id,
        shiftId: typeof p.shiftId === "string" ? p.shiftId : null,
        day: r.business_date ?? "",
        source: (SOURCES as readonly unknown[]).includes(p.source) ? (p.source as ClockSource) : "phone",
        corrected: false,
        seq: Number(r.seq),
        ...((p.place as { method?: unknown } | null)?.method === "outside" ? { outside: true } : {}),
      });
      continue;
    }
    const newAt = typeof p.newAt === "number" ? p.newAt : null;
    const target = typeof p.targetEventId === "string" ? p.targetEventId : null;
    if (target) {
      const t = byId.get(target);
      if (!t) continue;
      if (newAt === null) byId.delete(target);
      else byId.set(target, { ...t, at: newAt, corrected: true });
    } else if (newAt !== null && typeof p.as === "string" && (Object.values(TYPE_OF) as string[]).includes(p.as)) {
      byId.set(r.id, {
        id: r.id,
        type: p.as as ClockType,
        staffId,
        at: newAt,
        siteId: r.site_id,
        shiftId: typeof p.shiftId === "string" ? p.shiftId : null,
        day: r.business_date ?? "",
        source: "manual",
        corrected: true,
        seq: Number(r.seq),
      });
    }
  }
  return [...byId.values()].sort((a, b) => a.at - b.at || a.seq - b.seq);
}

/** The session a person is in now: the latest one still open, unless it began more than STALE_HOURS ago. */
export function runningOf(sessions: Session[], staffId: string, now: number): Session | null {
  const open = sessions.filter((s) => s.staffId === staffId && s.outAt === null && !s.abandoned).at(-1);
  return open && now - open.inAt < STALE_HOURS * 3_600_000 ? open : null;
}

/** Events of one or more people, in order, turned into sessions. Out-of-order events are skipped, never guessed. */
export function sessionsOf(events: ClockEvent[]): Session[] {
  const out: Session[] = [];
  const open = new Map<string, Session>();
  for (const e of events) {
    const cur = open.get(e.staffId);
    if (e.type === "clock.in") {
      if (cur && e.at - cur.inAt <= STALE_HOURS * 3_600_000) continue;
      if (cur) cur.abandoned = true;
      const s: Session = {
        staffId: e.staffId,
        siteId: e.siteId,
        shiftId: e.shiftId,
        day: e.day,
        inAt: e.at,
        outAt: null,
        breaks: [],
        inEventId: e.id,
        outEventId: null,
        corrected: e.corrected,
        abandoned: false,
      };
      open.set(e.staffId, s);
      out.push(s);
    } else if (!cur) {
      continue;
    } else if (e.type === "break.start") {
      if (cur.breaks.at(-1)?.to === null) continue;
      cur.breaks.push({ from: e.at, to: null });
      cur.corrected ||= e.corrected;
    } else if (e.type === "break.end") {
      const b = cur.breaks.at(-1);
      if (!b || b.to !== null) continue;
      b.to = e.at;
      cur.corrected ||= e.corrected;
    } else if (e.type === "clock.out") {
      const b = cur.breaks.at(-1);
      if (b && b.to === null) b.to = e.at;
      cur.outAt = e.at;
      cur.outEventId = e.id;
      cur.corrected ||= e.corrected;
      open.delete(e.staffId);
    }
  }
  return out;
}

export interface ClockStatus {
  status: "out" | "in" | "break";
  /** When the person clocked in (or went on a break). */
  since: number | null;
  siteId: string | null;
  shiftId: string | null;
  /** The business day of the running session. */
  day: string | null;
  /** Minutes worked so far in the session that is running. */
  workedMin: number;
  /** Minutes worked today, finished sessions and the running one. */
  todayMin: number;
  /** The last session was left open for more than a day: a manager is shown it and the person can clock in again. */
  forgotten: boolean;
}

const dayRange = (now: number, back: number) => {
  const d = new Date(now).toISOString().slice(0, 10);
  return { from: addDays(d, -back), to: addDays(d, 1) };
};

/** What a person is doing now. */
export async function clockStatus(scope: CompanyScope, staffId: string, now = Date.now()): Promise<ClockStatus> {
  const { from, to } = dayRange(now, 2);
  const sessions = sessionsOf(await clockEvents(scope, { from, to, staffId }));
  const fresh = runningOf(sessions, staffId, now);
  const unclosed = sessions.some((s) => s.outAt === null && s !== fresh);
  const sites = await siteZones(scope);
  const zone = (id: string | null) => (id ? sites.get(id)?.zone : null) ?? "UTC";
  const todayOf = (s: Session) => localOf(s.inAt, zone(s.siteId)).day;
  const today = fresh ? todayOf(fresh) : localOf(now, [...sites.values()][0]?.zone ?? "UTC").day;
  const todayMin = sessions.filter((s) => todayOf(s) === today).reduce((n, s) => n + sessionMinutes(s, now), 0);
  if (!fresh) return { status: "out", since: null, siteId: null, shiftId: null, day: null, workedMin: 0, todayMin, forgotten: unclosed };
  const b = fresh.breaks.at(-1);
  const onBreak = b !== undefined && b.to === null;
  return {
    status: onBreak ? "break" : "in",
    since: onBreak ? b.from : fresh.inAt,
    siteId: fresh.siteId,
    shiftId: fresh.shiftId,
    day: fresh.day,
    workedMin: sessionMinutes(fresh, now),
    todayMin,
    forgotten: unclosed,
  };
}

async function siteZones(scope: CompanyScope) {
  const rows = await scope.selectFrom("sites").select(["id", "name", "time_zone", "business_day_starts_minute", "archived_at"]).execute();
  return new Map(
    rows.map((s) => [s.id, { name: s.name, zone: s.time_zone, startsMinute: s.business_day_starts_minute, active: s.archived_at == null }]),
  );
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;
export interface ClockInput {
  staffId: string;
  action: ClockAction;
  source: ClockSource;
  /** The sender's own id: a try again with the same id is recorded once. */
  eventId?: string | null;
  siteId?: string | null;
  userId: string | null;
  /** The device a kiosk or tag came from, when there is one. */
  deviceId?: string | null;
  /** A punch a kiosk kept while it had no connection: when it was made (the moment of the event) and not when it arrived. */
  madeAt?: number | null;
  /**
   * Own-device clock-in (ADR 0029, phase 4): asked once the place of a clock-in is known and before anything is written. It returns
   * what is recorded as `place` (a method, never coordinates or an address) or throws the refusal the person is shown. `chosen` says
   * the person picked the site themselves (no shift of theirs said where they are), so a site without rules is no way around another's.
   */
  placeCheck?: (scope: CompanyScope, siteId: string, now: number, how: { chosen: boolean }) => Promise<Record<string, unknown> | null>;
}

/** Clock in, start or end a break, clock out. The moment is the server's, never the phone's. */
export async function clockAction(scope: CompanyScope, input: ClockInput, received = Date.now()): Promise<ClockStatus> {
  // A queued punch keeps its own moment; when it was received is still recorded.
  const now = input.madeAt ?? received;
  if (!(ACTIONS as readonly unknown[]).includes(input.action))
    throw new InputError("Choose what to do: clock in, break or clock out.", "action");
  if (!(SOURCES as readonly unknown[]).includes(input.source)) throw new InputError("That way of clocking in isn't known.", "source");
  if (input.eventId != null && !ID.test(input.eventId)) throw new InputError("The clock id is not valid.", "eventId");
  const person = await scope
    .selectFrom("staff")
    .select(["id", "display_name"])
    .where("id", "=", input.staffId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the staff list.", "staffId");
  await scope.lock(`clock:${input.staffId}`);
  const type = TYPE_OF[input.action];
  if (input.eventId) {
    await scope.lock(`event:${input.eventId}`);
    const seen = await scope.selectFrom("events").select(["type", "payload"]).where("id", "=", input.eventId).executeTakeFirst();
    if (seen) {
      if (seen.type !== type || json(seen.payload).staffId !== input.staffId)
        throw new InputError("That id is already used for something else.", "eventId");
      return clockStatus(scope, input.staffId, now);
    }
  }
  const status = await clockStatus(scope, input.staffId, now);
  const sites = await siteZones(scope);
  let siteId = status.siteId;
  let shiftId = status.shiftId;
  let day: string;
  let chosen = false;
  if (input.action === "in") {
    if (status.status !== "out") throw new InputError("You are already clocked in. Clock out first.", "action");
    const match = await matchShift(scope, input.staffId, now, sites);
    if (match) {
      siteId = match.siteId;
      shiftId = match.id;
      day = match.day;
    } else {
      siteId = input.siteId ?? null;
      chosen = siteId != null;
      if (!siteId) {
        const active = [...sites.entries()].filter(([, s]) => s.active);
        if (active.length === 1) siteId = active[0]![0];
      }
      const site = siteId ? sites.get(siteId) : null;
      if (!site || !site.active) throw new InputError("Choose the place you are at.", "siteId");
      shiftId = null;
      day = businessDayOf(now, site.zone, site.startsMinute);
    }
  } else {
    if (status.status === "out") throw new InputError(input.action === "out" ? "You are not clocked in." : "Clock in first.", "action");
    if (input.action === "break_start" && status.status === "break") throw new InputError("You are already on a break.", "action");
    if (input.action === "break_end" && status.status !== "break") throw new InputError("You are not on a break.", "action");
    if (input.action === "out" && status.status === "break")
      throw new InputError("You are on a break. End the break, then clock out.", "action");
    const site = siteId ? sites.get(siteId) : null;
    const events = await clockEvents(scope, { ...dayRange(now, 2), staffId: input.staffId });
    const open = runningOf(sessionsOf(events), input.staffId, now);
    day = open?.day ?? (site ? businessDayOf(now, site.zone, site.startsMinute) : new Date(now).toISOString().slice(0, 10));
  }
  const place = input.action === "in" && input.placeCheck && siteId ? await input.placeCheck(scope, siteId, now, { chosen }) : null;
  const id = input.eventId ?? crypto.randomUUID();
  await scope
    .insertInto("events", {
      id,
      site_id: siteId,
      device_id: input.deviceId ?? null,
      device_seq: null,
      user_id: input.userId,
      type,
      business_date: day,
      training: 0,
      payload: JSON.stringify({
        staffId: input.staffId,
        source: input.source,
        shiftId,
        place,
        ...(input.madeAt != null ? { queued: true } : {}),
      }),
      at: now,
      recorded_at: received,
    })
    .execute();
  return clockStatus(scope, input.staffId, now);
}

/** The person's told shift nearest to this moment, within three hours of it and not yet clocked. */
async function matchShift(scope: CompanyScope, staffId: string, at: number, sites: Awaited<ReturnType<typeof siteZones>>) {
  const d = new Date(at).toISOString().slice(0, 10);
  const shifts = await toldShifts(scope, { from: addDays(d, -2), to: addDays(d, 2), staffId });
  const used = new Set(
    sessionsOf(await clockEvents(scope, { from: addDays(d, -3), to: addDays(d, 3), staffId }))
      .map((s) => s.shiftId)
      .filter(Boolean),
  );
  let best: { id: string; day: string; siteId: string; gap: number; start: number } | null = null;
  for (const t of shifts) {
    if (used.has(t.id) || !sites.get(t.siteId)?.active) continue;
    const l = localOf(at, sites.get(t.siteId)!.zone);
    const now = absMinute(t.day, l.day, l.minute);
    const gap = now < t.startMin ? t.startMin - now : now > t.endMin ? now - t.endMin : 0;
    if (gap > MATCH_MINUTES) continue;
    if (!best || gap < best.gap || (gap === best.gap && t.startMin < best.start))
      best = { id: t.id, day: t.day, siteId: t.siteId, gap, start: t.startMin };
  }
  return best;
}

/** Whole-day rules: an approved week can't be changed until it is reopened. */
export async function refuseApproved(scope: CompanyScope, staffId: string, day: string) {
  const row = await scope
    .selectFrom("timesheets")
    .select("status")
    .where("staff_id", "=", staffId)
    .where("week_start", "=", mondayOf(day))
    .executeTakeFirst();
  if (row?.status === "approved") throw new InputError("That week is approved. An owner or admin can reopen it first.", "day");
}

export interface CorrectionInput {
  staffId?: unknown;
  /** The business day of the times. */
  day?: unknown;
  /** The event to move or take away; leave out to write a missing one in. */
  eventId?: unknown;
  /** For a missing event: clock.in, clock.out, break.start or break.end. */
  as?: unknown;
  /** "18:30" on the site's clock. */
  time?: unknown;
  /** The calendar day of that time, when it isn't the business day (a clock-out after midnight). */
  onDay?: unknown;
  /** Take the event away. */
  remove?: unknown;
  reason?: unknown;
}
export async function correctClock(
  scope: CompanyScope,
  input: CorrectionInput,
  by: { userId: string | null },
  now = Date.now(),
): Promise<{ eventId: string }> {
  const staffId = String(input.staffId ?? "");
  const person = await scope.selectFrom("staff").select("id").where("id", "=", staffId).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the staff list.", "staffId");
  const day = dayOf(input.day, "day");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3) throw new InputError("Write why the time is changed: the reason is kept.", "reason");
  if (reason.length > 300) throw new InputError("Keep the reason under 300 characters.", "reason");
  await refuseApproved(scope, staffId, day);
  await scope.lock(`clock:${staffId}`);
  const events = (await clockEvents(scope, { from: addDays(day, -1), to: addDays(day, 1), staffId })).filter((e) => e.day === day);
  const target = input.eventId == null || input.eventId === "" ? null : events.find((e) => e.id === input.eventId);
  if (input.eventId && !target) throw new InputError("That time was changed or is gone. Reload and look again.", "eventId");
  const remove = input.remove === true;
  let newAt: number | null = null;
  let as: ClockType;
  let siteId: string | null;
  if (target) {
    as = target.type;
    siteId = target.siteId;
  } else {
    if (remove) throw new InputError("Choose the time to take away.", "eventId");
    if (!(Object.values(TYPE_OF) as unknown[]).includes(input.as)) throw new InputError("Choose what the missing time is.", "as");
    as = input.as as ClockType;
    siteId = events.find((e) => e.siteId)?.siteId ?? null;
  }
  if (!siteId) {
    const first = await scope.selectFrom("sites").select("id").where("archived_at", "is", null).orderBy("created_at").executeTakeFirst();
    siteId = first?.id ?? null;
  }
  const zone = siteId ? ((await siteZones(scope)).get(siteId)?.zone ?? "UTC") : "UTC";
  if (!remove) {
    const onDay = input.onDay == null || input.onDay === "" ? day : dayOf(input.onDay, "onDay");
    if (onDay < addDays(day, -1) || onDay > addDays(day, 1)) throw new InputError("The time has to be within a day of that day.", "onDay");
    newAt = momentOf(onDay, parseTime(input.time, "time"), zone);
    if (newAt > now) throw new InputError("That time hasn't happened yet.", "time");
  }
  // What the day would look like: it must still read in order (in, breaks, out).
  // A break is two events: taking one half away takes the other with it.
  const partner =
    remove && target && (target.type === "break.start" || target.type === "break.end")
      ? target.type === "break.start"
        ? events.find((e) => e.type === "break.end" && e.at >= target.at)
        : [...events].reverse().find((e) => e.type === "break.start" && e.at <= target.at)
      : undefined;
  const after = events
    .filter((e) => e.id !== target?.id && e.id !== partner?.id)
    .concat(
      newAt === null
        ? []
        : [
            {
              ...(target ?? ({ id: "new", staffId, siteId, shiftId: null, day, source: "manual", seq: 1e12 } as ClockEvent)),
              type: as,
              at: newAt,
              corrected: true,
            },
          ],
    )
    .sort((a, b) => a.at - b.at || a.seq - b.seq);
  if (!inOrder(after))
    throw new InputError("That would put the day's times out of order: clock in, breaks, clock out. Change the other times too.", "time");
  const write = async (t: ClockEvent | undefined, at: number | null, kind: ClockType) => {
    const id = crypto.randomUUID();
    await scope
      .insertInto("events", {
        id,
        site_id: siteId,
        device_id: null,
        device_seq: null,
        user_id: by.userId,
        type: "clock.corrected",
        business_date: day,
        training: 0,
        payload: JSON.stringify({
          staffId,
          targetEventId: t?.id ?? null,
          as: kind,
          newAt: at,
          was: t?.at ?? null,
          reason,
          shiftId: t?.shiftId ?? null,
        }),
        at: now,
        recorded_at: now,
      })
      .execute();
    return id;
  };
  const eventId = await write(target ?? undefined, newAt, as);
  if (partner) await write(partner, null, partner.type);
  return { eventId };
}
/** Whether a person's events (oldest first) alternate properly: in, break pairs, out. */
function inOrder(events: ClockEvent[]): boolean {
  let state: "out" | "in" | "break" = "out";
  for (const e of events) {
    if (e.type === "clock.in") {
      if (state !== "out") return false;
      state = "in";
    } else if (e.type === "break.start") {
      if (state !== "in") return false;
      state = "break";
    } else if (e.type === "break.end") {
      if (state !== "break") return false;
      state = "in";
    } else {
      if (state !== "in") return false;
      state = "out";
    }
  }
  return true;
}
