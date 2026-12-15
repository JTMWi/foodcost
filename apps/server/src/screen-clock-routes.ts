import type { Context, Hono } from "hono";
import { getCompanyApps, logSecurity, reportUnsent, type StartApp } from "@foodcost/auth";
import { InputError, withCompany, type Db } from "@foodcost/db";
import {
  ACTIONS,
  checkPin,
  clockAction,
  clockEvents,
  localOf,
  offlineEntries,
  PIN_MIN_OFFLINE,
  punchSignatureOk,
  readTold,
  runningOf,
  sessionsOf,
  setPin,
  shiftRows,
  type ClockAction,
  type PinCheck,
} from "@foodcost/roster";
import type { ScreenKit, Vars } from "./screen-routes.ts";

/**
 * The PIN kiosk (ADR 0029, phase 3): a paired screen in mode "clock". It is an allow list: read today's names for its own site, send
 * a punch, change a PIN, send the punches it kept without a connection. It reads no hours, no timesheet, no contract. The person's
 * PIN is checked here (or, for a queued punch, proved by a signature made with a key only the right PIN gives), five wrong tries lock
 * that person at every kiosk for ten minutes, and each kiosk has its own limit per minute. Only shift planning code is imported.
 */
const OFFLINE_HOURS = 48;
const QUEUE_MAX_AGE_MS = 72 * 3_600_000;
const SYNC_MAX = 200;
const PUNCH_LIMIT_PER_MINUTE = 20;
const SYNC_LIMIT_PER_MINUTE = 20;
const SKEW_MS = 2 * 60_000;

const text = (v: unknown, max = 100) => (typeof v === "string" ? v.slice(0, max) : "");
const isAction = (v: unknown): v is ClockAction => (ACTIONS as readonly unknown[]).includes(v);

export function clockKiosk(
  app: Hono<Vars>,
  kit: ScreenKit,
  ctx: {
    db: Db;
    startApp: StartApp;
    now: () => number;
    over: (key: string, limit: number) => boolean;
    ip: (c: Context) => string | null;
    shortName: (display: string) => string;
  },
) {
  const { db, now, over } = ctx;
  const need = kit.need("clock");
  const shiftsOn = async (c: Context<Vars>) =>
    (await withCompany(db, c.get("screen").companyId, (s) => getCompanyApps(s, ctx.startApp))).shifts;
  const shut = (c: Context<Vars>) => c.json({ error: "Shift planning is switched off for this business." }, 403);
  const tooMany = (c: Context) => {
    c.header("Retry-After", "60");
    return c.json({ error: "Too many tries on this screen. Wait a minute." }, 429);
  };

  app.get("/clock/people", need, async (c) => {
    const d = c.get("screen");
    if (!(await shiftsOn(c))) return shut(c);
    const pending = Number(c.req.query("pending"));
    const oldest = Number(c.req.query("oldest"));
    if (c.req.query("pending") !== undefined && Number.isFinite(pending))
      await reportUnsent(db, d.companyId, d.deviceId, pending, Number.isFinite(oldest) && oldest > 0 ? oldest : null);
    const wantOffline = d.config.offline === true && c.req.query("offline") === "1";
    const at = now();
    const answer = await withCompany(db, d.companyId, async (s) => {
      const site = await s.selectFrom("sites").select(["id", "time_zone"]).where("id", "=", d.siteId).executeTakeFirst();
      const day = localOf(at, site?.time_zone ?? "Europe/Brussels").day;
      const rostered = (await shiftRows(s, { from: day, to: day, siteId: d.siteId }))
        .filter((r) => !r.removed)
        .flatMap((r) => {
          const t = readTold(r.told);
          return t?.staffId && t.day === day && t.siteId === d.siteId ? [t.staffId] : [];
        });
      // Who is clocked in now at this site must be on the list too, or they could not clock out.
      const from = new Date(at - 2 * 86_400_000).toISOString().slice(0, 10);
      const to = new Date(at + 86_400_000).toISOString().slice(0, 10);
      const sessions = sessionsOf(await clockEvents(s, { from, to }));
      const running = new Map<string, "in" | "break">();
      for (const id of new Set(sessions.map((x) => x.staffId))) {
        const r = runningOf(sessions, id, at);
        if (r && r.siteId === d.siteId) running.set(id, r.breaks.at(-1)?.to === null ? "break" : "in");
      }
      const ids = [...new Set([...rostered, ...running.keys()])];
      const rows = ids.length
        ? await s.selectFrom("staff").select(["id", "display_name"]).where("id", "in", ids).where("archived_at", "is", null).execute()
        : [];
      const people = rows
        .map((r) => ({ id: r.id, name: ctx.shortName(r.display_name), status: running.get(r.id) ?? ("out" as const) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (!wantOffline) return { people, offline: null };
      // For offline use: also everyone with a contract here today, so a person not on the list can still be found with no connection.
      const contracts = await s
        .selectFrom("employment_contracts")
        .select("staff_id")
        .where("site_id", "=", d.siteId)
        .where("starts_on", "<=", day)
        .where((w) => w.or([w("ends_on", "is", null), w("ends_on", ">=", day)]))
        .execute();
      const known = new Set(rows.map((r) => r.id));
      const more = [...new Set(contracts.map((x) => x.staff_id))].filter((id) => !known.has(id));
      const extra = more.length
        ? await s.selectFrom("staff").select(["id", "display_name"]).where("id", "in", more).where("archived_at", "is", null).execute()
        : [];
      const everyone = [...people, ...extra.map((r) => ({ id: r.id, name: ctx.shortName(r.display_name), status: "out" as const }))];
      return {
        people,
        offline: {
          people: everyone.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
          entries: await offlineEntries(
            s,
            everyone.map((p) => p.id),
          ),
          validUntil: at + OFFLINE_HOURS * 3_600_000,
        },
      };
    });
    return c.json({ ...answer, now: at, offlineOn: d.config.offline === true });
  });

  /** Checks the PIN and writes what it found into the security log (never the PIN). Returns the answer for the screen. */
  const check = async (c: Context<Vars>, staffId: string, pin: unknown): Promise<PinCheck> => {
    const d = c.get("screen");
    const result = await withCompany(db, d.companyId, (s) => checkPin(s, staffId, pin, now()));
    if (!result.ok && result.reason !== "none") {
      const kind = result.reason === "locked" ? "kiosk.pin_refused_locked" : result.justLocked ? "kiosk.pin_locked" : "kiosk.pin_wrong";
      await logSecurity(db, { kind, companyId: d.companyId, ip: ctx.ip(c), detail: { deviceId: d.deviceId, staffId } }, now());
    }
    return result;
  };
  const refusal = (r: Exclude<PinCheck, { ok: true }>) =>
    r.reason === "none"
      ? { ok: false, reason: "none" }
      : r.reason === "locked"
        ? { ok: false, reason: "locked", lockedUntil: r.lockedUntil }
        : { ok: false, reason: r.justLocked ? "locked" : "wrong", triesLeft: r.triesLeft, lockedUntil: r.lockedUntil };

  const readBody = async (c: Context<Vars>) => {
    const v = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("The request was not understood.");
    return v;
  };
  const limitLogged = new Map<string, number>();
  const limited = async (c: Context<Vars>) => {
    const d = c.get("screen");
    if (!over(`kiosk:${d.deviceId}`, PUNCH_LIMIT_PER_MINUTE)) return null;
    // One line a minute for a screen that goes on asking: the refusals themselves must not fill the log.
    const at = now();
    if (at - (limitLogged.get(d.deviceId) ?? 0) >= 60_000) {
      if (limitLogged.size > 5000) limitLogged.clear();
      limitLogged.set(d.deviceId, at);
      await logSecurity(db, { kind: "kiosk.rate_limited", companyId: d.companyId, ip: ctx.ip(c), detail: { deviceId: d.deviceId } }, at);
    }
    return tooMany(c);
  };

  app.post("/clock/punch", need, async (c) => {
    const d = c.get("screen");
    if (!(await shiftsOn(c))) return shut(c);
    const stop = await limited(c);
    if (stop) return stop;
    const b = await readBody(c);
    const staffId = text(b.staffId);
    if (!staffId || !isAction(b.action)) throw new InputError("Choose your name and what to do.");
    const r = await check(c, staffId, b.pin);
    if (!r.ok) return c.json(refusal(r));
    if (r.mustChange) return c.json({ ok: true, mustChange: true });
    const eventId = typeof b.eventId === "string" ? b.eventId : null;
    const out = await withCompany(db, d.companyId, async (s) => {
      const status = await clockAction(
        s,
        { staffId, action: b.action as ClockAction, source: "kiosk", eventId, siteId: d.siteId, userId: null, deviceId: d.deviceId },
        now(),
      );
      const row = await s.selectFrom("staff").select("display_name").where("id", "=", staffId).executeTakeFirst();
      return { status, name: ctx.shortName(row?.display_name ?? "") };
    });
    // Offline use needs 6 digits: a shorter PIN works here but is asked to be changed.
    return c.json({ ok: true, ...out, shortPin: d.config.offline === true && r.digits < PIN_MIN_OFFLINE });
  });

  app.post("/clock/change-pin", need, async (c) => {
    const d = c.get("screen");
    if (!(await shiftsOn(c))) return shut(c);
    const stop = await limited(c);
    if (stop) return stop;
    const b = await readBody(c);
    const staffId = text(b.staffId);
    if (!staffId) throw new InputError("Choose your name.");
    const r = await check(c, staffId, b.pin);
    if (!r.ok) return c.json(refusal(r));
    await withCompany(db, d.companyId, async (s) => {
      if (b.newPin === b.pin) throw new InputError("Choose a PIN that is different from the one you have.", "pin");
      const digits = typeof b.newPin === "string" ? b.newPin.length : 0;
      if (d.config.offline === true && digits > 0 && digits < PIN_MIN_OFFLINE)
        throw new InputError("This screen works with no connection, so a PIN needs 6 digits.", "pin");
      await setPin(s, staffId, b.newPin, { now: now() });
    });
    await logSecurity(
      db,
      { kind: "kiosk.pin_changed", companyId: d.companyId, ip: ctx.ip(c), detail: { deviceId: d.deviceId, staffId } },
      now(),
    );
    return c.json({ ok: true });
  });

  /** The punches a kiosk kept while it had no connection, oldest first. Each one proves with a signature that the right PIN was typed. */
  app.post("/clock/sync", need, async (c) => {
    const d = c.get("screen");
    if (!(await shiftsOn(c))) return shut(c);
    if (over(`kiosk-sync:${d.deviceId}`, SYNC_LIMIT_PER_MINUTE)) return tooMany(c);
    if (d.config.offline !== true) return c.json({ error: "Offline use is switched off for this screen." }, 403);
    const b = await readBody(c);
    const list = Array.isArray(b.punches) ? b.punches.slice(0, SYNC_MAX) : [];
    const at = now();
    const results: { eventId: string; state: "done" | "refused"; message?: string }[] = [];
    const punches = list
      .map((p) => (p && typeof p === "object" ? (p as Record<string, unknown>) : {}))
      .map((p) => ({ eventId: text(p.eventId, 64), staffId: text(p.staffId), action: p.action, at: Number(p.at), sig: p.sig }))
      .sort((x, y) => x.at - y.at);
    for (const p of punches) {
      const fail = (message: string) => results.push({ eventId: p.eventId, state: "refused", message });
      if (!p.eventId || !p.staffId || !isAction(p.action) || !Number.isFinite(p.at)) {
        fail("The punch was not understood.");
        continue;
      }
      if (p.at > at + SKEW_MS || p.at < at - QUEUE_MAX_AGE_MS) {
        fail("The time was too long ago or in the future.");
        continue;
      }
      try {
        const done = await withCompany(db, d.companyId, async (s) => {
          // A copy of an old punch is a no-op in clockAction, but the signature is still required: nobody can invent one.
          if (!(await punchSignatureOk(s, { eventId: p.eventId, staffId: p.staffId, action: p.action as string, at: p.at }, p.sig)))
            return false;
          await clockAction(
            s,
            {
              staffId: p.staffId,
              action: p.action as ClockAction,
              source: "kiosk",
              eventId: p.eventId,
              siteId: d.siteId,
              userId: null,
              deviceId: d.deviceId,
              madeAt: p.at,
            },
            at,
          );
          return true;
        });
        if (done) results.push({ eventId: p.eventId, state: "done" });
        else {
          fail("The PIN was changed or cleared after this punch. A manager has to enter it.");
          await logSecurity(
            db,
            { kind: "kiosk.punch_refused", companyId: d.companyId, ip: ctx.ip(c), detail: { deviceId: d.deviceId, staffId: p.staffId } },
            at,
          );
        }
      } catch (e) {
        if (e instanceof InputError) fail(e.message);
        else throw e;
      }
    }
    return c.json({ results });
  });
}
