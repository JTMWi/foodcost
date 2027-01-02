import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Food safety, temperature checks (John, 1 Jan 2027, phase 1). A business lists what it measures (`temp_points`: a fridge, a freezer, hot food on
 * hold) with limits and how often each is checked; people type a reading, or a sensor sends one (`source`), and a reading outside the limits opens
 * an issue that wants a word about what was done. Written with plain statements and no change history: a reading may be corrected (the first figure
 * is kept beside it), never undone. The business can record only what is wrong ("simple", the start) or every reading ("full"); both store readings,
 * so the daily round clears itself, and only the time they are kept differs. Nothing here claims that a business is in order with the FAVV: the
 * limits are starting values the business may change.
 */
export const POINT_KINDS = ["fridge", "freezer", "hot", "other"] as const;
export type PointKind = (typeof POINT_KINDS)[number];
export const SOURCES = ["typed", "sensor"] as const;
export type Source = (typeof SOURCES)[number];
export const MODES = ["simple", "full"] as const;
export type Mode = (typeof MODES)[number];

/** What a kind starts with: the legal maxima of the FAVV's own brochure (fridge 7 °C, freezer -18 °C, hot food 60 °C). The business may change them. */
export const STARTING_LIMITS: Record<PointKind, { minC: number | null; maxC: number | null }> = {
  fridge: { minC: null, maxC: 7 },
  freezer: { minC: null, maxC: -18 },
  hot: { minC: 60, maxC: null },
  other: { minC: null, maxC: null },
};
export const POINTS_MAX = 200;
export const CHECKS_MAX = 24;
export const CELSIUS_MIN = -80;
export const CELSIUS_MAX = 300;
export const NOTE_MAX = 300;
/** A reading may be typed for a moment at most this long before now; never in the future (a minute is allowed for clocks that differ). */
export const BACK_DATE_MS = 7 * 24 * 3600_000;
export const FUTURE_SLACK_MS = 60_000;
export const KEEP_MONTHS_MAX = 120;
/** Months readings are kept when the business has not said: the simplified rule keeps 6, a full log 24. */
export const KEEP_DEFAULT: Record<Mode, number> = { simple: 6, full: 24 };

export interface TempPoint {
  id: string;
  siteId: string;
  name: string;
  kind: PointKind;
  minC: number | null;
  maxC: number | null;
  checksPerDay: number;
  archivedAt: number | null;
}
export interface PointInput {
  id?: unknown;
  siteId?: unknown;
  name?: unknown;
  kind?: unknown;
  minC?: unknown;
  maxC?: unknown;
  checksPerDay?: unknown;
}
export interface Reading {
  id: string;
  pointId: string;
  celsius: number;
  at: number;
  day: string;
  source: Source;
  deviceId: string | null;
  userId: string | null;
  note: string | null;
  outOfRange: boolean;
  /** The first figure, when the reading was corrected. */
  previousCelsius: number | null;
  editedAt: number | null;
  editedBy: string | null;
}
export interface ReadingInput {
  id?: unknown;
  pointId?: unknown;
  celsius?: unknown;
  at?: unknown;
  note?: unknown;
}
export interface Issue {
  id: string;
  pointId: string;
  pointName: string;
  readingId: string | null;
  celsius: number;
  readingAt: number;
  openedAt: number;
  action: string | null;
  closedAt: number | null;
  closedBy: string | null;
}
export interface DueRow {
  point: TempPoint;
  perDay: number;
  doneToday: number;
  due: boolean;
  last: { celsius: number; at: number; outOfRange: boolean } | null;
}
export interface Settings {
  mode: Mode;
  /** What the business typed, or null when it follows the mode. */
  keepMonths: number | null;
  /** What holds now. */
  keepMonthsNow: number;
}

const MODE_KEY = "foodsafety.mode";
const KEEP_KEY = "foodsafety.keepMonths";

const cleanName = (raw: unknown): string => {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 40) throw new InputError("Give it a name of 1 to 40 characters.", "name");
  return name;
};
function cleanLimit(raw: unknown, field: string): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < CELSIUS_MIN || raw > CELSIUS_MAX)
    throw new InputError(`Type a temperature between ${CELSIUS_MIN} and ${CELSIUS_MAX} °C, or leave it empty.`, field);
  return Math.round(raw * 10) / 10;
}
export function cleanCelsius(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw.trim().replace(",", ".")) : NaN;
  if (!Number.isFinite(n) || n < CELSIUS_MIN || n > CELSIUS_MAX)
    throw new InputError(`Type a temperature between ${CELSIUS_MIN} and ${CELSIUS_MAX} °C.`, "celsius");
  return Math.round(n * 10) / 10;
}
function cleanNote(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new InputError("Write the note as text.", "note");
  const v = raw.trim().replace(/\s+/g, " ");
  if (v.length > NOTE_MAX) throw new InputError(`A note is at most ${NOTE_MAX} characters.`, "note");
  return v || null;
}

/** True when the figure is outside the limits of the point (a limit left empty does not count). */
export const outsideLimits = (celsius: number, p: { minC: number | null; maxC: number | null }): boolean =>
  (p.minC !== null && celsius < p.minC) || (p.maxC !== null && celsius > p.maxC);

/** The ISO date of a moment on a site's own clock. */
export function dayIn(at: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(
    new Date(at),
  );
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
async function zoneOf(scope: CompanyScope, siteId: string): Promise<string> {
  const site = await scope.selectFrom("sites").select("time_zone").where("id", "=", siteId).executeTakeFirst();
  return site?.time_zone || "Europe/Brussels";
}

type PointRow = {
  id: string;
  site_id: string;
  name: string;
  kind: string;
  min_c: number | null;
  max_c: number | null;
  checks_per_day: number;
  archived_at: number | null;
};
const pointOf = (r: PointRow): TempPoint => ({
  id: r.id,
  siteId: r.site_id,
  name: r.name,
  kind: r.kind as PointKind,
  minC: r.min_c === null ? null : Number(r.min_c),
  maxC: r.max_c === null ? null : Number(r.max_c),
  checksPerDay: Number(r.checks_per_day),
  archivedAt: r.archived_at === null ? null : Number(r.archived_at),
});

export async function listPoints(scope: CompanyScope, opts: { siteId?: string; archived?: boolean } = {}): Promise<TempPoint[]> {
  let q = scope.selectFrom("temp_points").selectAll();
  if (opts.siteId) q = q.where("site_id", "=", opts.siteId);
  if (!opts.archived) q = q.where("archived_at", "is", null);
  return (await q.orderBy("site_id").orderBy("position").orderBy("name_key").execute()).map(pointOf);
}

/** Makes a point, or changes the one named by `id`. A kind brings its starting limits unless limits are sent. */
export async function savePoint(scope: CompanyScope, input: PointInput, now = Date.now()): Promise<string> {
  const old =
    typeof input.id === "string"
      ? await scope.selectFrom("temp_points").selectAll().where("id", "=", input.id).executeTakeFirst()
      : undefined;
  if (input.id !== undefined && input.id !== null && !old) throw new InputError("That place isn't here any more.");
  const kind = input.kind === undefined && old ? (old.kind as PointKind) : input.kind;
  if (!POINT_KINDS.includes(kind as PointKind)) throw new InputError("Choose fridge, freezer, hot food or other.", "kind");
  const siteId = old ? old.site_id : input.siteId;
  if (typeof siteId !== "string" || !(await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst()))
    throw new InputError("That site isn't here.", "siteId");
  const name = input.name === undefined && old ? old.name : cleanName(input.name);
  const given = (k: keyof PointInput) => Object.hasOwn(input, k);
  const start = STARTING_LIMITS[kind as PointKind];
  const minC = given("minC") ? cleanLimit(input.minC, "minC") : old ? old.min_c : start.minC;
  const maxC = given("maxC") ? cleanLimit(input.maxC, "maxC") : old ? old.max_c : start.maxC;
  if (minC !== null && maxC !== null && minC > maxC) throw new InputError("The lowest limit can't be above the highest.", "minC");
  let checks = old ? Number(old.checks_per_day) : 1;
  if (given("checksPerDay")) {
    const n = input.checksPerDay;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > CHECKS_MAX)
      throw new InputError(`Checks a day is a whole number from 0 to ${CHECKS_MAX}.`, "checksPerDay");
    checks = n;
  }
  const same = await scope
    .selectFrom("temp_points")
    .select("id")
    .where("site_id", "=", siteId)
    .where("name_key", "=", name.toLowerCase())
    .executeTakeFirst();
  if (same && same.id !== old?.id) throw new InputError("This site already has one with that name.", "name");
  const row = { name, name_key: name.toLowerCase(), kind: kind as string, min_c: minC, max_c: maxC, checks_per_day: checks };
  if (old) {
    await scope.updateTable("temp_points").set(row).where("id", "=", old.id).execute();
    return old.id;
  }
  const n = await scope
    .selectFrom("temp_points")
    .select((eb) => eb.fn.countAll().as("n"))
    .executeTakeFirst();
  if (Number(n?.n ?? 0) >= POINTS_MAX) throw new InputError(`A business can have up to ${POINTS_MAX}.`);
  const id = crypto.randomUUID();
  await scope
    .insertInto("temp_points", { id, site_id: siteId, position: Number(n?.n ?? 0), archived_at: null, created_at: now, ...row })
    .execute();
  return id;
}

/** Takes a point out of the lists and the round; its readings stay for their retention time. */
export async function archivePoint(scope: CompanyScope, id: string, archived: boolean, now = Date.now()): Promise<void> {
  const r = await scope.selectFrom("temp_points").select("id").where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That place isn't here any more.");
  await scope
    .updateTable("temp_points")
    .set({ archived_at: archived ? now : null })
    .where("id", "=", id)
    .execute();
}

export async function getSettings(scope: CompanyScope): Promise<Settings> {
  const rows = await scope.selectFrom("company_settings").select(["key", "value"]).where("key", "in", [MODE_KEY, KEEP_KEY]).execute();
  const by = new Map(rows.map((r) => [r.key, r.value]));
  const mode: Mode = by.get(MODE_KEY) === "full" ? "full" : "simple";
  const kept = Number(by.get(KEEP_KEY));
  const keepMonths = Number.isInteger(kept) && kept > 0 && kept <= KEEP_MONTHS_MAX ? kept : null;
  return { mode, keepMonths, keepMonthsNow: keepMonths ?? KEEP_DEFAULT[mode] };
}
export async function saveSettings(
  scope: CompanyScope,
  input: { mode?: unknown; keepMonths?: unknown },
  now = Date.now(),
): Promise<Settings> {
  if (input.mode !== undefined) {
    if (!MODES.includes(input.mode as Mode)) throw new InputError("Choose to record only what is wrong, or every reading.", "mode");
    await scope
      .insertInto("company_settings", { key: MODE_KEY, value: input.mode as string, updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: input.mode as string, updated_at: now }))
      .execute();
  }
  if (input.keepMonths !== undefined) {
    if (input.keepMonths === null) await scope.deleteFrom("company_settings").where("key", "=", KEEP_KEY).execute();
    else {
      const n = input.keepMonths;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > KEEP_MONTHS_MAX)
        throw new InputError(`Keep readings for 1 to ${KEEP_MONTHS_MAX} months.`, "keepMonths");
      await scope
        .insertInto("company_settings", { key: KEEP_KEY, value: String(n), updated_at: now })
        .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(n), updated_at: now }))
        .execute();
    }
  }
  return getSettings(scope);
}

type ReadingRow = {
  id: string;
  point_id: string;
  celsius: number;
  at: number;
  day: string;
  source: string;
  device_id: string | null;
  user_id: string | null;
  note: string | null;
  out_of_range: number;
  previous_celsius: number | null;
  edited_at: number | null;
  edited_by: string | null;
};
const readingOf = (r: ReadingRow): Reading => ({
  id: r.id,
  pointId: r.point_id,
  celsius: Number(r.celsius),
  at: Number(r.at),
  day: r.day,
  source: r.source as Source,
  deviceId: r.device_id,
  userId: r.user_id,
  note: r.note,
  outOfRange: Number(r.out_of_range) === 1,
  previousCelsius: r.previous_celsius === null ? null : Number(r.previous_celsius),
  editedAt: r.edited_at === null ? null : Number(r.edited_at),
  editedBy: r.edited_by,
});

function cleanAt(raw: unknown, now: number): number {
  if (raw === undefined || raw === null) return now;
  if (typeof raw !== "number" || !Number.isFinite(raw)) throw new InputError("Choose when it was measured.", "at");
  if (raw > now + FUTURE_SLACK_MS) throw new InputError("A reading can't be from the future.", "at");
  if (raw < now - BACK_DATE_MS) throw new InputError("A reading can be at most 7 days old.", "at");
  return Math.min(Math.round(raw), now);
}

/**
 * Records a reading. An `id` sent by the screen (or a sensor) makes a resend a no-op: the reading that is there is answered again. A reading outside the
 * limits opens an issue that is closed by saying what was done.
 */
export async function recordReading(
  scope: CompanyScope,
  input: ReadingInput,
  by: { userId: string | null; source: Source; deviceId?: string | null },
  now = Date.now(),
): Promise<{ id: string; outOfRange: boolean; issueId: string | null; again: boolean }> {
  const id = typeof input.id === "string" && input.id ? input.id : crypto.randomUUID();
  const there = await scope.selectFrom("temp_readings").select(["id", "out_of_range"]).where("id", "=", id).executeTakeFirst();
  if (there) {
    const issue = await scope.selectFrom("temp_issues").select("id").where("reading_id", "=", id).executeTakeFirst();
    return { id, outOfRange: Number(there.out_of_range) === 1, issueId: issue?.id ?? null, again: true };
  }
  const point =
    typeof input.pointId === "string"
      ? await scope.selectFrom("temp_points").selectAll().where("id", "=", input.pointId).executeTakeFirst()
      : undefined;
  if (!point) throw new InputError("Choose what you measured.", "pointId");
  if (point.archived_at !== null) throw new InputError("That place is not in use any more.", "pointId");
  const celsius = cleanCelsius(input.celsius);
  const at = cleanAt(input.at, now);
  const note = cleanNote(input.note);
  const out = outsideLimits(celsius, pointOf(point));
  const day = dayIn(at, await zoneOf(scope, point.site_id));
  await scope
    .insertInto("temp_readings", {
      id,
      point_id: point.id,
      celsius,
      at,
      day,
      source: by.source,
      device_id: by.deviceId ?? null,
      user_id: by.userId,
      note,
      out_of_range: out ? 1 : 0,
      previous_celsius: null,
      edited_at: null,
      edited_by: null,
      recorded_at: now,
    })
    .execute();
  let issueId: string | null = null;
  if (out) issueId = await openIssue(scope, { pointId: point.id, readingId: id, celsius, readingAt: at }, now);
  return { id, outOfRange: out, issueId, again: false };
}

async function openIssue(scope: CompanyScope, v: { pointId: string; readingId: string; celsius: number; readingAt: number }, now: number) {
  const id = crypto.randomUUID();
  await scope
    .insertInto("temp_issues", {
      id,
      point_id: v.pointId,
      reading_id: v.readingId,
      celsius: v.celsius,
      reading_at: v.readingAt,
      opened_at: now,
      action: null,
      closed_at: null,
      closed_by: null,
    })
    .execute();
  return id;
}

/**
 * Corrects a reading (the figure, the note or the time). The first figure is kept in `previousCelsius` and who corrected it and when is written
 * beside it. A correction into the limits leaves an open issue for a person to close with a word; one out of the limits opens an issue if none is there.
 */
export async function correctReading(
  scope: CompanyScope,
  id: string,
  input: { celsius?: unknown; note?: unknown; at?: unknown },
  userId: string | null,
  now = Date.now(),
): Promise<Reading> {
  const old = await scope.selectFrom("temp_readings").selectAll().where("id", "=", id).executeTakeFirst();
  if (!old) throw new InputError("That reading isn't here any more.");
  const point = await scope.selectFrom("temp_points").selectAll().where("id", "=", old.point_id).executeTakeFirst();
  if (!point) throw new InputError("That place isn't here any more.");
  const has = (k: string) => Object.hasOwn(input, k);
  const celsius = has("celsius") ? cleanCelsius(input.celsius) : Number(old.celsius);
  const at = has("at") ? cleanAt(input.at, now) : Number(old.at);
  const note = has("note") ? cleanNote(input.note) : old.note;
  const out = outsideLimits(celsius, pointOf(point));
  const day = dayIn(at, await zoneOf(scope, point.site_id));
  await scope
    .updateTable("temp_readings")
    .set({
      celsius,
      at,
      day,
      note,
      out_of_range: out ? 1 : 0,
      previous_celsius: old.previous_celsius ?? (celsius !== Number(old.celsius) ? Number(old.celsius) : null),
      edited_at: now,
      edited_by: userId,
    })
    .where("id", "=", id)
    .execute();
  const issue = await scope.selectFrom("temp_issues").select(["id", "closed_at"]).where("reading_id", "=", id).executeTakeFirst();
  if (out && !issue) await openIssue(scope, { pointId: point.id, readingId: id, celsius, readingAt: at }, now);
  else if (issue) await scope.updateTable("temp_issues").set({ celsius, reading_at: at }).where("id", "=", issue.id).execute();
  return readingOf((await scope.selectFrom("temp_readings").selectAll().where("id", "=", id).executeTakeFirstOrThrow()) as ReadingRow);
}

export async function listReadings(
  scope: CompanyScope,
  opts: { pointId?: string; siteId?: string; from?: number; to?: number; outOnly?: boolean; limit?: number } = {},
): Promise<Reading[]> {
  let q = scope.selectFrom("temp_readings").selectAll();
  if (opts.pointId) q = q.where("point_id", "=", opts.pointId);
  if (opts.siteId) {
    const ids = (await scope.selectFrom("temp_points").select("id").where("site_id", "=", opts.siteId).execute()).map((p) => p.id);
    q = q.where("point_id", "in", ids.length ? ids : ["-"]);
  }
  if (opts.from !== undefined) q = q.where("at", ">=", opts.from);
  if (opts.to !== undefined) q = q.where("at", "<=", opts.to);
  if (opts.outOnly) q = q.where("out_of_range", "=", 1);
  const rows = await q
    .orderBy("at", "desc")
    .limit(Math.min(Math.max(opts.limit ?? 200, 1), 2000))
    .execute();
  return rows.map((r) => readingOf(r as ReadingRow));
}

export async function listIssues(scope: CompanyScope, opts: { open?: boolean; limit?: number } = {}): Promise<Issue[]> {
  let q = scope
    .selectFrom("temp_issues")
    .innerJoin("temp_points", "temp_points.id", "temp_issues.point_id")
    .select([
      "temp_issues.id as id",
      "temp_issues.point_id as point_id",
      "temp_points.name as point_name",
      "temp_issues.reading_id as reading_id",
      "temp_issues.celsius as celsius",
      "temp_issues.reading_at as reading_at",
      "temp_issues.opened_at as opened_at",
      "temp_issues.action as action",
      "temp_issues.closed_at as closed_at",
      "temp_issues.closed_by as closed_by",
    ]);
  if (opts.open) q = q.where("temp_issues.closed_at", "is", null);
  const rows = await q
    .orderBy("temp_issues.opened_at", "desc")
    .limit(Math.min(Math.max(opts.limit ?? 200, 1), 2000))
    .execute();
  return rows.map((r) => ({
    id: r.id,
    pointId: r.point_id,
    pointName: r.point_name,
    readingId: r.reading_id,
    celsius: Number(r.celsius),
    readingAt: Number(r.reading_at),
    openedAt: Number(r.opened_at),
    action: r.action,
    closedAt: r.closed_at === null ? null : Number(r.closed_at),
    closedBy: r.closed_by,
  }));
}

/** Closes an issue by saying what was done. */
export async function closeIssue(scope: CompanyScope, id: string, action: unknown, userId: string | null, now = Date.now()): Promise<void> {
  const issue = await scope.selectFrom("temp_issues").select(["id", "closed_at"]).where("id", "=", id).executeTakeFirst();
  if (!issue) throw new InputError("That issue isn't here any more.");
  if (typeof action !== "string" || !action.trim()) throw new InputError("Write what you did about it.", "action");
  const text = action.trim().replace(/\s+/g, " ");
  if (text.length > NOTE_MAX) throw new InputError(`Keep it to ${NOTE_MAX} characters.`, "action");
  await scope.updateTable("temp_issues").set({ action: text, closed_at: now, closed_by: userId }).where("id", "=", id).execute();
}

/** What is due at a site now: each point that wants checks, how many were made today on the site's clock, and the last reading. */
export async function dueNow(scope: CompanyScope, siteId: string, now = Date.now()): Promise<DueRow[]> {
  const day = dayIn(now, await zoneOf(scope, siteId));
  const points = await listPoints(scope, { siteId });
  const out: DueRow[] = [];
  for (const point of points) {
    const today = await scope
      .selectFrom("temp_readings")
      .select((eb) => eb.fn.countAll().as("n"))
      .where("point_id", "=", point.id)
      .where("day", "=", day)
      .executeTakeFirst();
    const last = await scope
      .selectFrom("temp_readings")
      .select(["celsius", "at", "out_of_range"])
      .where("point_id", "=", point.id)
      .orderBy("at", "desc")
      .limit(1)
      .executeTakeFirst();
    const doneToday = Number(today?.n ?? 0);
    out.push({
      point,
      perDay: point.checksPerDay,
      doneToday,
      due: point.checksPerDay > 0 && doneToday < point.checksPerDay,
      last: last ? { celsius: Number(last.celsius), at: Number(last.at), outOfRange: Number(last.out_of_range) === 1 } : null,
    });
  }
  return out;
}

/**
 * What Home says about temperatures: how many places still want a check today (on each site's own clock) and how many issues are open. Counts only:
 * never a place, a figure or a site. Null where there is nothing to tell.
 */
export async function temperaturesHome(scope: CompanyScope, now = Date.now()): Promise<{ due: number; open: number } | null> {
  const points = await listPoints(scope);
  if (!points.length) return null;
  let due = 0;
  for (const siteId of new Set(points.map((p) => p.siteId))) {
    due += (await dueNow(scope, siteId, now)).filter((r) => r.due).length;
  }
  const open = (await listIssues(scope, { open: true, limit: 2000 })).length;
  return due + open > 0 ? { due, open } : null;
}

/** Removes readings older than the retention time. An issue keeps its own figure and time, so it stays. Returns how many were removed. */
export async function pruneReadings(scope: CompanyScope, now = Date.now()): Promise<number> {
  const { keepMonthsNow } = await getSettings(scope);
  const before = now - keepMonthsNow * 30 * 24 * 3600_000;
  const old = await scope.selectFrom("temp_readings").select("id").where("at", "<", before).execute();
  if (!old.length) return 0;
  const ids = old.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await scope.updateTable("temp_issues").set({ reading_id: null }).where("reading_id", "in", chunk).execute();
    await scope.deleteFrom("temp_readings").where("id", "in", chunk).execute();
  }
  return ids.length;
}

/** The readings as a table for a CSV file (what a visit from the FAVV may ask to see): the same shape as the other reports. */
export async function readingsTable(
  scope: CompanyScope,
  opts: { siteId?: string; from?: number; to?: number } = {},
): Promise<{ columns: [string, string][]; rows: Record<string, string | number | boolean | null>[] }> {
  const points = new Map((await listPoints(scope, { archived: true })).map((p) => [p.id, p]));
  const rows = await listReadings(scope, { ...opts, limit: 2000 });
  return {
    columns: [
      ["place", "Place"],
      ["at", "When"],
      ["celsius", "Temperature (°C)"],
      ["out", "Out of limit"],
      ["source", "How"],
      ["note", "Note"],
      ["first", "First figure (°C)"],
      ["corrected", "Corrected at"],
    ],
    rows: rows.map((r) => ({
      place: points.get(r.pointId)?.name ?? "",
      at: new Date(r.at).toISOString(),
      celsius: r.celsius,
      out: r.outOfRange,
      source: r.source,
      note: r.note,
      first: r.previousCelsius,
      corrected: r.editedAt === null ? null : new Date(r.editedAt).toISOString(),
    })),
  };
}
