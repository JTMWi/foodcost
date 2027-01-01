import { createHash, createHmac, randomBytes } from "node:crypto";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { LANGUAGES } from "./person-settings.ts";

/**
 * Kitchen screens, till tablets and terminals sign in with a long random
 * token instead of a person's password. The token is shown once when the
 * device is added; only its SHA-256 is stored, so a database leak does not
 * hand out working tokens.
 */
export type DeviceKind = "kds" | "pos" | "terminal" | "other";

/** What a paired screen shows (ADR 0029). A kitchen display is a device of kind "kds"; every other mode is kind "other". */
export const SCREEN_MODES = ["kitchen", "prep", "menu", "display", "clock", "pictures", "board", "other"] as const;
export type ScreenMode = (typeof SCREEN_MODES)[number];

export interface DeviceIdentity {
  companyId: string;
  deviceId: string;
  siteId: string;
  kind: DeviceKind;
  name: string;
  /** Null for a device made before screens had modes. */
  mode: ScreenMode | null;
  /** The mode's options, already cleaned. */
  config: Record<string, unknown>;
}

const PREFIX = "fcd_";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function addDevice(
  db: Db,
  companyId: string,
  input: { siteId: string; kind: DeviceKind; name: string; mode?: ScreenMode; config?: Record<string, unknown> },
  now: number = Date.now(),
): Promise<{ deviceId: string; token: string }> {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new InputError("Give the device a name of 1 to 80 characters.");
  const deviceId = crypto.randomUUID();
  await withCompany(db, companyId, async (s) => {
    // The site must belong to this company; withCompany limits the lookup to it.
    const site = await s.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst();
    if (!site) throw new Error("That site does not exist in this company.");
    await s
      .insertInto("devices", {
        id: deviceId,
        site_id: input.siteId,
        kind: input.kind,
        name,
        created_at: now,
        last_seen_at: null,
        revoked_at: null,
        mode: input.mode ?? null,
        config: input.config ? JSON.stringify(input.config) : null,
        queue_count: null,
        queue_oldest: null,
      })
      .execute();
  });
  return { deviceId, token: await newToken(db, companyId, deviceId, now) };
}

/** Makes a token for a device and keeps only its hash. */
async function newToken(db: Db, companyId: string, deviceId: string, now: number): Promise<string> {
  const token = PREFIX + randomBytes(32).toString("base64url");
  await db.kysely
    .insertInto("device_tokens")
    .values({
      token_hash: hash(token),
      prefix: token.slice(0, PREFIX.length + 6),
      company_id: companyId,
      device_id: deviceId,
      created_at: now,
      revoked_at: null,
    })
    .execute();
  return token;
}

export const CLOCK_ENTRIES = ["pin", "qr", "both"] as const;
export type ClockEntry = (typeof CLOCK_ENTRIES)[number];
const placeKey = (tokenHash: string) => createHmac("sha256", tokenHash).update("place-code").digest("hex");
/** The key behind the clock-in code a screen shows, made from its own token: only that screen (and the server, from the hash) can make it. */
export const placeKeyOfToken = (token: string): string => placeKey(hash(token));
/**
 * The keys of every clock kiosk of a business that shows a clock-in code, by site. Read before the company transaction, never inside it
 * (the token hashes are not company data). A revoked screen's key is gone with its token.
 */
export async function placeKeysBySite(db: Db, companyId: string): Promise<Map<string, string[]>> {
  const tokens = await db.kysely
    .selectFrom("device_tokens")
    .select(["device_id", "token_hash"])
    .where("company_id", "=", companyId)
    .where("revoked_at", "is", null)
    .execute();
  const out = new Map<string, string[]>();
  if (tokens.length === 0) return out;
  const devices = await withCompany(db, companyId, (s) =>
    s.selectFrom("devices").select(["id", "site_id", "mode", "config"]).where("revoked_at", "is", null).execute(),
  );
  for (const d of devices) {
    // Only a clock kiosk that shows a QR code (the default) has a key.
    if (d.mode !== "clock" || parseConfig(d.config).clockEntry === "pin") continue;
    for (const t of tokens) if (t.device_id === d.id) out.set(d.site_id, [...(out.get(d.site_id) ?? []), placeKey(t.token_hash)]);
  }
  return out;
}

/** Finds the device a token belongs to, or null for unknown or revoked tokens. */
export async function verifyDeviceToken(db: Db, token: string, now: number = Date.now()): Promise<DeviceIdentity | null> {
  if (!token.startsWith(PREFIX) || token.length > 100) return null;
  const row = await db.kysely
    .selectFrom("device_tokens")
    .select(["company_id", "device_id"])
    .where("token_hash", "=", hash(token))
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (!row) return null;
  return withCompany(db, row.company_id, async (s) => {
    const device = await s
      .selectFrom("devices")
      .select(["id", "site_id", "kind", "name", "mode", "config"])
      .where("id", "=", row.device_id)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!device) return null;
    await s.updateTable("devices").set({ last_seen_at: now }).where("id", "=", device.id).execute();
    return {
      companyId: row.company_id,
      deviceId: device.id,
      siteId: device.site_id,
      kind: device.kind,
      name: device.name,
      mode: (SCREEN_MODES as readonly string[]).includes(device.mode ?? "") ? (device.mode as ScreenMode) : null,
      config: parseConfig(device.config),
    };
  });
}

export async function revokeDevice(db: Db, companyId: string, deviceId: string, now: number = Date.now()): Promise<boolean> {
  const updated = await withCompany(db, companyId, (s) =>
    s.updateTable("devices").set({ revoked_at: now }).where("id", "=", deviceId).where("revoked_at", "is", null).executeTakeFirst(),
  );
  if (Number(updated.numUpdatedRows) === 0) return false;
  await db.kysely
    .updateTable("device_tokens")
    .set({ revoked_at: now })
    .where("company_id", "=", companyId)
    .where("device_id", "=", deviceId)
    .execute();
  return true;
}

function parseConfig(text: string | null): Record<string, unknown> {
  try {
    const v: unknown = text ? JSON.parse(text) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const CHANNELS = ["dine_in", "takeaway", "delivery"];
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const whole = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Keeps only the options a mode knows, in range. A screen's page never takes an address to open (the page policy allows only this server). */
export function cleanConfig(mode: ScreenMode, input: unknown): Record<string, unknown> {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  // The language this screen is shown in (D4): one the app has, or null for the one its own browser picks. Every mode has it.
  const language = LANGUAGES.includes(o.language as (typeof LANGUAGES)[number]) ? (o.language as string) : null;
  return { ...cleanModeConfig(mode, input), language };
}

function cleanModeConfig(mode: ScreenMode, input: unknown): Record<string, unknown> {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  if (mode === "menu") {
    // Several menus shown in turn (a schedule wins over them, and they win over one menu); fewer than two is not a turn.
    const turn = Array.isArray(o.menuIds) ? [...new Set(o.menuIds.map((m) => text(m, 64)).filter(Boolean))].slice(0, 8) : [];
    const inTurn = !o.scheduleId && turn.length >= 2;
    return {
      channel: CHANNELS.includes(String(o.channel)) ? o.channel : "dine_in",
      categories: Array.isArray(o.categories)
        ? o.categories
            .map((c) => text(c, 60))
            .filter(Boolean)
            .slice(0, 30)
        : [],
      textSize: whole(o.textSize, 1, 3, 2),
      showPrices: flag(o.showPrices, true),
      showAllergens: flag(o.showAllergens, true),
      // A built menu (phase 6) or a schedule that picks one; a schedule wins. Neither: the plain list above.
      menuId: o.scheduleId || inTurn ? null : text(o.menuId, 64) || null,
      scheduleId: text(o.scheduleId, 64) || null,
      menuIds: inTurn ? turn : [],
      turnSeconds: whole(o.turnSeconds, 5, 600, 20),
      // A TV that stands up but can't turn its own picture: the page is turned a quarter for it. "none" for every other screen.
      quarterTurn: o.quarterTurn === "right" || o.quarterTurn === "left" ? o.quarterTurn : "none",
    };
  }
  // A kitchen display: orders, tasks, or both with a switch; with both, a new order flashes and sounds while the tasks are open.
  if (mode === "kitchen")
    return {
      shows: o.shows === "orders" || o.shows === "tasks" ? o.shows : "both",
      flash: flag(o.flash, true),
      sound: flag(o.sound, true),
      volume: whole(o.volume, 1, 100, 60),
      // The stations whose dishes it shows; none means every dish (the pass). Ids that are gone are ignored when orders are read.
      stations: Array.isArray(o.stations) ? [...new Set(o.stations.map((x) => text(x, 64)).filter(Boolean))].slice(0, 20) : [],
      // On an order: the line for the same course at the other stations with its timer bar, and whether minutes are written out.
      othersLine: flag(o.othersLine, true),
      timerNumbers: flag(o.timerNumbers, true),
      taskLevel: taskLevelOf(o),
    };
  // The wait time screen: which columns, how long a finished order stays (until someone hands it over), names or numbers, a sound for a new ready order.
  if (mode === "board")
    return {
      readyMinutes: whole(o.readyMinutes, 1, 120, 10),
      showReceived: flag(o.showReceived, true),
      showNames: flag(o.showNames, true),
      sound: flag(o.sound, true),
      volume: whole(o.volume, 1, 100, 60),
      textSize: whole(o.textSize, 1, 3, 2),
    };
  // A prep display shows tasks and never orders, until someone switches orders on for the rest of the day. That switch is not an
  // option of the form: `setPrepOrders` writes it, and nothing typed in the back office can.
  if (mode === "prep") return { ordersUntil: null, ordersStation: null, taskLevel: taskLevelOf(o) };
  if (mode === "display")
    return {
      notice: text(o.notice, 300),
      special: text(o.special, 200),
      showHours: flag(o.showHours, true),
      showAllergenReminder: flag(o.showAllergenReminder, false),
      seconds: whole(o.seconds, 5, 60, 10),
    };
  // A clock kiosk: whether it may keep a copy of the check values and queue punches while the connection is down (https only).
  // `clockEntry`: what the kiosk shows to clock in with: a QR code a phone scans (to start with; the PIN pad takes over while there is no connection), the PIN pad alone, or the QR code with a button to switch to the PIN pad. Only a
  // clock kiosk has it: no other screen can show a clock-in code.
  if (mode === "clock")
    return { offline: flag(o.offline, false), clockEntry: CLOCK_ENTRIES.includes(o.clockEntry as ClockEntry) ? o.clockEntry : "qr" };
  if (mode === "other") return { page: o.page === "notice" ? "notice" : "whoWorks", notice: text(o.notice, 300) };
  return {};
}

export interface ScreenRow {
  id: string;
  name: string;
  siteId: string;
  mode: ScreenMode | null;
  config: Record<string, unknown>;
  lastSeenAt: number | null;
  createdAt: number;
  /** A clock kiosk's own report: punches it holds unsent and when the oldest was made. Null until it has said. */
  unsent: { count: number; oldest: number | null } | null;
  /**
   * False for a screen that is listed and has no token: one a restored backup brought back. It shows nothing until a screen is
   * paired onto it with a code (`pairOnto`).
   */
  paired: boolean;
}

/** What a clock kiosk says about the punches it holds unsent; shown in the back office. */
export async function reportUnsent(db: Db, companyId: string, deviceId: string, count: number, oldest: number | null): Promise<void> {
  const n = Number.isInteger(count) && count >= 0 ? Math.min(count, 100_000) : 0;
  await withCompany(db, companyId, (s) =>
    s
      .updateTable("devices")
      .set({ queue_count: n, queue_oldest: n > 0 && Number.isFinite(oldest) ? oldest : null })
      .where("id", "=", deviceId)
      .execute(),
  );
}

/** The screens of a business that are still listed, newest first: paired ones, and ones a restored backup brought back. */
export async function listScreens(db: Db, companyId: string): Promise<ScreenRow[]> {
  // Read before the company transaction: token hashes are not company data.
  const live = new Set(
    (
      await db.kysely
        .selectFrom("device_tokens")
        .select("device_id")
        .where("company_id", "=", companyId)
        .where("revoked_at", "is", null)
        .execute()
    ).map((t) => t.device_id),
  );
  const rows = await withCompany(db, companyId, (s) =>
    // A till hub is a device too, but not a screen: it has its own list (`listTills`).
    s.selectFrom("devices").selectAll().where("revoked_at", "is", null).where("kind", "!=", "pos").orderBy("created_at", "desc").execute(),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    siteId: r.site_id,
    mode: (SCREEN_MODES as readonly string[]).includes(r.mode ?? "") ? (r.mode as ScreenMode) : null,
    config: parseConfig(r.config),
    lastSeenAt: r.last_seen_at,
    createdAt: r.created_at,
    unsent: r.queue_count == null ? null : { count: r.queue_count, oldest: r.queue_oldest == null ? null : Number(r.queue_oldest) },
    paired: live.has(r.id),
  }));
}

/** Changes a screen's name, mode or options; it follows within a minute. Returns false for one that is gone. */
export async function updateScreen(
  db: Db,
  companyId: string,
  id: string,
  input: { name?: unknown; mode?: unknown; config?: unknown },
): Promise<boolean> {
  const current = (await listScreens(db, companyId)).find((r) => r.id === id);
  if (!current) return false;
  const name = input.name === undefined ? current.name : String(input.name).trim();
  if (!name || name.length > 80) throw new InputError("Give the screen a name of 1 to 80 characters.");
  const mode = input.mode === undefined ? current.mode : (input.mode as ScreenMode);
  if (!mode || !SCREEN_MODES.includes(mode)) throw new InputError("Choose what the screen shows.");
  const config = cleanConfig(mode, input.config === undefined && mode === current.mode ? current.config : input.config);
  // Where the screen hangs on the kitchen plan is not a field of the form: `setScreenSpot` writes it, and a save of the form keeps it.
  const spot = spotOf(current.config);
  if (spot) config.spot = spot;
  // A prep display that is helping with orders keeps doing so when its name is changed.
  if (mode === "prep" && current.mode === "prep") {
    config.ordersUntil = ordersUntilOf(current.config);
    config.ordersStation = typeof current.config.ordersStation === "string" ? current.config.ordersStation : null;
  }
  await withCompany(db, companyId, (s) =>
    s
      .updateTable("devices")
      .set({ name, mode, kind: mode === "kitchen" ? "kds" : "other", config: JSON.stringify(config) })
      .where("id", "=", id)
      .where("revoked_at", "is", null)
      .execute(),
  );
  return true;
}

/** The highest level of task a kitchen or prep display lists (a task is seen by its level and every level above it); "cook" to start, so tasks made from recipes show. */
export const SCREEN_TASK_LEVELS = ["staff", "cook", "chef", "manager"] as const;
export type ScreenTaskLevel = (typeof SCREEN_TASK_LEVELS)[number];
export const taskLevelOf = (config: Record<string, unknown>): ScreenTaskLevel =>
  SCREEN_TASK_LEVELS.includes(config.taskLevel as ScreenTaskLevel) ? (config.taskLevel as ScreenTaskLevel) : "cook";

/**
 * The stations whose orders a screen shows now: a kitchen display's own list, or the one station a prep display is helping. An empty
 * list means every station.
 */
export const stationsShown = (mode: ScreenMode | null, config: Record<string, unknown>): string[] =>
  mode === "prep"
    ? typeof config.ordersStation === "string" && config.ordersStation
      ? [config.ordersStation]
      : []
    : Array.isArray(config.stations)
      ? config.stations.filter((x): x is string => typeof x === "string")
      : [];

/** Where a screen hangs on the kitchen plan of its site, in thousandths of the room; null when it is not on the plan. */
export const spotOf = (config: Record<string, unknown>): { x: number; y: number } | null => {
  const v = config.spot;
  if (!v || typeof v !== "object") return null;
  const { x, y } = v as { x?: unknown; y?: unknown };
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)
    ? { x: Math.min(1000, Math.max(0, Math.round(x))), y: Math.min(1000, Math.max(0, Math.round(y))) }
    : null;
};

/** Puts a screen on the kitchen plan, moves it, or takes it off (null). Returns false for a screen that is gone. */
export async function setScreenSpot(db: Db, companyId: string, id: string, spot: { x?: unknown; y?: unknown } | null): Promise<boolean> {
  const current = (await listScreens(db, companyId)).find((r) => r.id === id);
  if (!current) return false;
  const next = spot ? spotOf({ spot }) : null;
  if (spot && !next) throw new InputError("Place the screen by two numbers from 0 to 1000.");
  const config: Record<string, unknown> = { ...current.config };
  if (next) config.spot = next;
  else delete config.spot;
  await withCompany(db, companyId, (s) =>
    s
      .updateTable("devices")
      .set({ config: JSON.stringify(config) })
      .where("id", "=", id)
      .where("revoked_at", "is", null)
      .execute(),
  );
  return true;
}

/** Until when a prep display receives orders, as its settings say; null when it does not. */
export const ordersUntilOf = (config: Record<string, unknown>): number | null =>
  typeof config.ordersUntil === "number" && Number.isFinite(config.ordersUntil) && config.ordersUntil > 0 ? config.ordersUntil : null;

/**
 * Switches orders on a prep display on until a moment, or off (null). It is a temporary help with a backlog, so the caller never
 * passes a moment past the end of the day. `stationId` is the one station it helps; null helps every station. Returns false for a
 * screen that is gone or is not a prep display.
 */
export async function setPrepOrders(
  db: Db,
  companyId: string,
  id: string,
  until: number | null,
  stationId: string | null = null,
): Promise<boolean> {
  const current = (await listScreens(db, companyId)).find((r) => r.id === id);
  if (!current || current.mode !== "prep") return false;
  const on = until != null && until > 0;
  const config = {
    ...cleanConfig("prep", current.config),
    ordersUntil: on ? Math.floor(until) : null,
    ordersStation: on ? stationId : null,
  };
  await withCompany(db, companyId, (s) =>
    s
      .updateTable("devices")
      .set({ config: JSON.stringify(config) })
      .where("id", "=", id)
      .where("revoked_at", "is", null)
      .execute(),
  );
  return true;
}

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PAIRING_MINUTES = 15;

function newCode(): string {
  const bytes = randomBytes(6);
  return Array.from(bytes, (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");
}
const normalCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** A screen that is not paired shows this code; `secret` stays on the screen and is how it collects its token. Old rows are swept. */
export async function startPairing(
  db: Db,
  now: number = Date.now(),
  opts: { registered?: boolean } = {},
): Promise<{ code: string; secret: string; expiresAt: number }> {
  await db.kysely.deleteFrom("device_pairings").where("expires_at", "<", now).execute();
  const secret = randomBytes(32).toString("base64url");
  const expiresAt = now + PAIRING_MINUTES * 60_000;
  for (let tries = 0; tries < 5; tries++) {
    const code = newCode();
    try {
      await db.kysely
        .insertInto("device_pairings")
        .values({
          id: crypto.randomUUID(),
          code_hash: hash(code),
          secret_hash: hash(secret),
          created_at: now,
          expires_at: expiresAt,
          company_id: null,
          device_id: null,
          token: null,
          till_registered: opts.registered === undefined ? null : opts.registered ? 1 : 0,
        })
        .execute();
      return { code, secret, expiresAt };
    } catch {
      // A code in use: make another.
    }
  }
  throw new InputError("Couldn't make a pairing code. Try again.");
}

/** An owner or admin types the code: the screen is made, and its token waits for the screen to collect it. */
export async function claimPairing(
  db: Db,
  companyId: string,
  input: { code: string; siteId: string; name: string; mode: ScreenMode; config?: unknown },
  now: number = Date.now(),
): Promise<{ deviceId: string }> {
  if (!SCREEN_MODES.includes(input.mode)) throw new InputError("Choose what the screen shows.");
  const row = await db.kysely
    .selectFrom("device_pairings")
    .select(["id", "device_id"])
    .where("code_hash", "=", hash(normalCode(input.code)))
    .where("expires_at", ">", now)
    .executeTakeFirst();
  if (!row || row.device_id)
    throw new InputError("That code isn't on a screen right now. Check the code, or reload the screen to get a new one.");
  const { deviceId, token } = await addDevice(
    db,
    companyId,
    {
      siteId: input.siteId,
      kind: input.mode === "kitchen" ? "kds" : "other",
      name: input.name,
      mode: input.mode,
      config: cleanConfig(input.mode, input.config),
    },
    now,
  );
  // Only one claim wins: the row must still be unclaimed.
  const won = await db.kysely
    .updateTable("device_pairings")
    .set({ company_id: companyId, device_id: deviceId, token })
    .where("id", "=", row.id)
    .where("device_id", "is", null)
    .executeTakeFirst();
  if (Number(won.numUpdatedRows) === 0) {
    await revokeDevice(db, companyId, deviceId, now);
    throw new InputError("That code was just used for another screen.");
  }
  return { deviceId };
}

/**
 * Pairs the screen that shows `code` onto a screen that is already listed and has no token (one a restored backup brought back): it keeps
 * its name, what it shows and its pictures. A screen that is paired is refused, so a code can never take over a screen in use.
 */
export async function pairOnto(db: Db, companyId: string, deviceId: string, code: string, now: number = Date.now()): Promise<void> {
  const screen = (await listScreens(db, companyId)).find((r) => r.id === deviceId);
  if (!screen) throw new InputError("That screen isn't listed any more.");
  if (screen.paired) throw new InputError("That screen is paired already. To move it to another screen, remove it and pair the new one.");
  const row = await db.kysely
    .selectFrom("device_pairings")
    .select(["id", "device_id"])
    .where("code_hash", "=", hash(normalCode(code)))
    .where("expires_at", ">", now)
    .executeTakeFirst();
  if (!row || row.device_id)
    throw new InputError("That code isn't on a screen right now. Check the code, or reload the screen to get a new one.");
  const token = await newToken(db, companyId, deviceId, now);
  // Only one claim wins: the row must still be unclaimed.
  const won = await db.kysely
    .updateTable("device_pairings")
    .set({ company_id: companyId, device_id: deviceId, token })
    .where("id", "=", row.id)
    .where("device_id", "is", null)
    .executeTakeFirst();
  if (Number(won.numUpdatedRows) === 0) {
    await db.kysely.updateTable("device_tokens").set({ revoked_at: now }).where("token_hash", "=", hash(token)).execute();
    throw new InputError("That code was just used for another screen.");
  }
}

/** The screen asks with its secret: "waiting", gone (code ran out), or its token, handed over once. */
export async function collectPairing(
  db: Db,
  secret: string,
  now: number = Date.now(),
): Promise<{ state: "waiting" } | { state: "expired" } | { state: "paired"; token: string }> {
  if (typeof secret !== "string" || secret.length < 20 || secret.length > 100) return { state: "expired" };
  const row = await db.kysely
    .selectFrom("device_pairings")
    .select(["id", "token", "expires_at"])
    .where("secret_hash", "=", hash(secret))
    .executeTakeFirst();
  if (!row) return { state: "expired" };
  if (row.token) {
    // Handed over once: the row goes with it.
    await db.kysely.deleteFrom("device_pairings").where("id", "=", row.id).execute();
    return { state: "paired", token: row.token };
  }
  return row.expires_at < now ? { state: "expired" } : { state: "waiting" };
}

export interface TillRow {
  id: string;
  name: string;
  siteId: string;
  lastSeenAt: number | null;
  createdAt: number;
  /** True: this till receives staff members' national numbers (off until someone who may read them switches it on). */
  nationalNumbers: boolean;
  /** False: the hub said it is not a registered cash register (a site with no duty to use one). */
  registered: boolean;
}

/** The till hubs of a business that are still enrolled (ADR 0011): at most one per site. */
export async function listTills(db: Db, companyId: string): Promise<TillRow[]> {
  const rows = await withCompany(db, companyId, (s) =>
    s
      .selectFrom("devices")
      .select(["id", "name", "site_id", "last_seen_at", "created_at", "config"])
      .where("revoked_at", "is", null)
      .where("kind", "=", "pos")
      .orderBy("created_at", "desc")
      .execute(),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    siteId: r.site_id,
    lastSeenAt: r.last_seen_at == null ? null : Number(r.last_seen_at),
    createdAt: Number(r.created_at),
    nationalNumbers: parseConfig(r.config).nationalNumbers === true,
    registered: parseConfig(r.config).registered !== false,
  }));
}

/**
 * Whether a till receives national numbers (ADR 0011): kept in the hub's own settings, off for a new hub. False when no such hub
 * is enrolled. The caller checks who may switch it and writes the security log.
 */
export async function setTillNationalNumbers(db: Db, companyId: string, deviceId: string, on: boolean): Promise<boolean> {
  return withCompany(db, companyId, async (s) => {
    const hub = await s
      .selectFrom("devices")
      .select(["id", "config"])
      .where("id", "=", deviceId)
      .where("kind", "=", "pos")
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!hub) return false;
    if (on && parseConfig(hub.config).registered === false)
      throw new InputError("This till is not a registered cash register: it is never sent staff members' national numbers.");
    const config = { ...parseConfig(hub.config), nationalNumbers: on };
    await s
      .updateTable("devices")
      .set({ config: JSON.stringify(config) })
      .where("id", "=", hub.id)
      .execute();
    return true;
  });
}

/**
 * Enrols the hub of our own till at a site (ADR 0011): someone types the code the hub shows, the hub becomes a device of kind
 * "pos" and collects its token once, like a screen. A site has one hub, and a site that uses a bought registered till has none:
 * a site is fiscal one way (ADR 0010). Enrolling sets the site to "own_till".
 */
export async function claimTill(
  db: Db,
  companyId: string,
  input: { code: string; siteId: string; name: string },
  now: number = Date.now(),
): Promise<{ deviceId: string }> {
  const site = await withCompany(db, companyId, async (s) => {
    const row = await s.selectFrom("sites").select(["id", "fiscal_mode"]).where("id", "=", input.siteId).executeTakeFirst();
    if (!row) return null;
    const hub = await s
      .selectFrom("devices")
      .select("id")
      .where("site_id", "=", row.id)
      .where("kind", "=", "pos")
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    return { ...row, hasHub: !!hub };
  });
  if (!site) throw new InputError("Choose the site.", "siteId");
  if (site.fiscal_mode === "external_till")
    throw new InputError("This site uses a registered till from another maker. A site has one kind of till.", "siteId");
  if (site.hasHub) throw new InputError("This site already has a till. Remove that one first.", "siteId");
  const row = await db.kysely
    .selectFrom("device_pairings")
    .select(["id", "device_id", "till_registered"])
    .where("code_hash", "=", hash(normalCode(input.code)))
    .where("expires_at", ">", now)
    .executeTakeFirst();
  if (!row || row.device_id)
    throw new InputError("That code isn't on a till right now. Check the code, or restart the till's set-up to get a new one.", "code");
  // A hub that says it is not a registered cash register leaves the site's fiscal mode alone: such a till is for a site with no duty
  // to use a registered one, so it never turns a site into an "own_till" site and never gets national numbers.
  const unregistered = row.till_registered === 0;
  if (unregistered && site.fiscal_mode === "own_till")
    throw new InputError("This site was set up for a registered till. A site has one kind of till.", "siteId");
  const { deviceId, token } = await addDevice(db, companyId, { siteId: site.id, kind: "pos", name: input.name }, now);
  if (unregistered)
    await withCompany(db, companyId, (s) =>
      s
        .updateTable("devices")
        .set({ config: JSON.stringify({ registered: false }) })
        .where("id", "=", deviceId)
        .execute(),
    );
  const won = await db.kysely
    .updateTable("device_pairings")
    .set({ company_id: companyId, device_id: deviceId, token })
    .where("id", "=", row.id)
    .where("device_id", "is", null)
    .executeTakeFirst();
  if (Number(won.numUpdatedRows) === 0) {
    await revokeDevice(db, companyId, deviceId, now);
    throw new InputError("That code was just used for something else.", "code");
  }
  if (!unregistered && site.fiscal_mode !== "own_till")
    await withCompany(db, companyId, (s) => s.updateTable("sites").set({ fiscal_mode: "own_till" }).where("id", "=", site.id).execute());
  return { deviceId };
}
