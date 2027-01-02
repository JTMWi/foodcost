import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import {
  collectPairing,
  getCompanyApps,
  getLookFor,
  getTemplate,
  screenLookKind,
  placeKeyOfToken,
  startPairing,
  verifyDeviceToken,
  type DeviceIdentity,
  type ScreenMode,
  type StartApp,
} from "@foodcost/auth";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { listGiven } from "@foodcost/tasks";
import { CODE_SECONDS, codeFor, localOf, readTold, shiftRows, slotOf } from "@foodcost/roster";
import { DAYS, listSites } from "@foodcost/staff";
import { activeSlides, slidePicture } from "@foodcost/media";
import { clockKiosk } from "./screen-clock-routes.ts";
import { prepOrders } from "./screen-prep-routes.ts";
import { screenTasks } from "./screen-task-routes.ts";
import { servePicture } from "./slide-routes.ts";
import { sayOf } from "./say.ts";

/**
 * What a paired screen reads (ADR 0029). A screen has no sign-in: it shows a code, an owner types it in the back office, and the
 * screen then holds a device token as a cookie the page cannot read. Every route below asks for the token and for the mode the
 * screen was given, so a menu screen cannot read tasks and a kitchen screen cannot read a menu price. No answer carries a cost,
 * a margin or a person's contract (ADR 0013). Nothing here is under /api/kitchen: it is not a person's session.
 */
const COOKIE = "fc_screen";
const TEN_YEARS = 400 * 24 * 3600; // the longest a browser allows; the screen asks again before it ends

export type Vars = { Variables: { screen: DeviceIdentity } };

/** First name and the first letter of the rest: what a screen on the wall may show of a person. */
export function shortName(display: string): string {
  const parts = display.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const rest = parts.slice(1).find((p) => /\p{L}/u.test(p));
  return rest ? `${parts[0]} ${rest[0]!.toUpperCase()}.` : parts[0]!;
}

/** What a route added from outside (one that needs food costing, which this file may not import) gets to use. */
export interface ScreenKit {
  /** One mode, or a list of modes that share a route. */
  need: (mode: ScreenMode | readonly ScreenMode[]) => (c: Context<Vars>, next: () => Promise<void>) => Promise<Response | void>;
  now: () => number;
  appOn: (d: DeviceIdentity, name: "kitchen" | "shifts" | "tasks") => Promise<boolean>;
}

export function screenRoutes(
  db: Db,
  opts: {
    ip: (c: Context) => string | null;
    secure: boolean;
    startApp: StartApp;
    now?: () => number;
    /** Routes of modes that need food costing: added here so they sit behind the same cookie check. */
    extras?: (app: Hono<Vars>, kit: ScreenKit) => void;
  },
) {
  const app = new Hono<Vars>();
  const now = opts.now ?? Date.now;
  const asks = new Map<string, { at: number; n: number }>();
  /** Counts one more ask from an address; true when it is over `limit` for this minute. */
  const over = (key: string, limit: number) => {
    const t = now();
    if (asks.size > 5000) for (const [k, v] of asks) if (t - v.at > 60_000) asks.delete(k);
    const seen = asks.get(key);
    if (!seen || t - seen.at > 60_000) {
      asks.set(key, { at: t, n: 1 });
      return false;
    }
    seen.n += 1;
    return seen.n > limit;
  };
  const tooMany = (c: Context) => {
    c.header("Retry-After", "60");
    return c.json({ error: "Too many tries from this address. Wait a minute." }, 429);
  };

  app.onError((err, c) => {
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field ?? null, ...sayOf(err) }, 400);
    throw err;
  });

  // A screen that is not paired asks for a code, then asks every few seconds whether it was claimed.
  app.post("/pair", async (c) => {
    if (over(`pair:${opts.ip(c) ?? "?"}`, 30)) return tooMany(c);
    return c.json(await startPairing(db, now()));
  });
  app.post("/pair/poll", async (c) => {
    if (over(`poll:${opts.ip(c) ?? "?"}`, 90)) return tooMany(c);
    const input = (await c.req.json().catch(() => ({}))) as { secret?: unknown };
    const answer = await collectPairing(db, typeof input.secret === "string" ? input.secret : "", now());
    if (answer.state !== "paired") return c.json({ state: answer.state });
    // The token goes into a cookie the page's own code cannot read; the body never carries it.
    setCookie(c, COOKIE, answer.token, { httpOnly: true, sameSite: "Strict", secure: opts.secure, path: "/api/screen", maxAge: TEN_YEARS });
    return c.json({ state: "paired" });
  });

  // Everything registered below asks for the screen's token. The two pairing routes above answer before this runs, so no path
  // is let through by how it is spelled.
  app.use("*", async (c, next) => {
    const token = getCookie(c, COOKIE) ?? "";
    const screen = token ? await verifyDeviceToken(db, token, now()) : null;
    if (!screen) return c.json({ error: "This screen is not paired.", unpaired: true }, 401);
    // Store screens are a part a business can switch off: the screen stays paired and shows these words until it is on again.
    if (!(await withCompany(db, screen.companyId, (s) => getCompanyApps(s, opts.startApp))).screens)
      return c.json(
        {
          error: "Store screens are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
          appOff: "screens",
        },
        403,
      );
    c.set("screen", screen);
    await next();
  });

  /** The screen's own settings, read every 30 to 60 seconds so a change in the back office reaches it by itself. */
  app.get("/config", async (c) => {
    const d = c.get("screen");
    // The look of this kind of screen (ADR 0047, amendment of 2 January 2027: a kitchen display, a staff screen or a customer screen)
    // comes with the settings, so the screen follows the business's colours and font, or the ones chosen for screens like it.
    const { site, look, template } = await withCompany(db, d.companyId, async (s) => ({
      site: (await listSites(s)).find((x) => x.id === d.siteId) ?? null,
      look: await getLookFor(s, screenLookKind(d.mode)),
      // The wait time screen follows the business's template for customer screens (ADR 0050, eighth step): its columns and its style sheet.
      template: d.mode === "board" ? await getTemplate(s, "customer") : null,
    }));
    // A prep display may offer "Start receiving orders" only where there are orders to receive.
    const canOrders = d.mode === "prep" ? await appOn(d, "kitchen") : undefined;
    return c.json({ name: d.name, mode: d.mode, siteName: site?.name ?? "", config: d.config, now: now(), canOrders, look, template });
  });

  /**
   * The code a clock kiosk shows for own-device clock-in (ADR 0029, phase 4): six digits that change every 30 seconds, made from a key
   * that only this kiosk's token gives. Only a clock kiosk not set to the PIN pad alone answers it: no other screen ever does. It says
   * nothing about the business.
   */
  app.get("/place-code", async (c) => {
    const d = c.get("screen");
    if (d.mode !== "clock" || d.config.clockEntry === "pin") return c.json({ error: "This screen does not show a clock-in code." }, 403);
    const key = placeKeyOfToken(getCookie(c, COOKIE) ?? "");
    const t = now();
    const slot = slotOf(t);
    return c.json({
      code: codeFor(key, slot),
      secondsLeft: Math.max(1, Math.ceil(((slot + 1) * CODE_SECONDS * 1000 - t) / 1000)),
      seconds: CODE_SECONDS,
    });
  });

  const need = (mode: ScreenMode | readonly ScreenMode[]) => async (c: Context<Vars>, next: () => Promise<void>) => {
    const d = c.get("screen");
    if (!d.mode || !(typeof mode === "string" ? [mode] : mode).includes(d.mode))
      return c.json({ error: "This screen shows something else." }, 403);
    await next();
  };
  /** The app a mode belongs to must be on for the business. */
  const appOn = async (d: DeviceIdentity, name: "kitchen" | "shifts" | "tasks") =>
    (await withCompany(db, d.companyId, (s) => getCompanyApps(s, opts.startApp)))[name];

  app.get("/kitchen", need("kitchen"), async (c) => {
    const d = c.get("screen");
    // Until a till sends orders: today's tasks at this site, as the lowest level sees them. No prices, no steps, no pictures.
    const tasks = (await appOn(d, "tasks"))
      ? await withCompany(db, d.companyId, async (s) => {
          const tz = (await listSites(s)).find((x) => x.id === d.siteId)?.timeZone ?? "Europe/Brussels";
          const day = localOf(now(), tz).day;
          const given = await listGiven(s, { from: day, to: day, siteId: d.siteId }, { level: "staff", staffId: null, plans: false });
          return given
            .filter((t) => t.day === day && t.completedAt == null)
            .map((t) => ({ id: t.id, title: t.title, minutes: t.minutes, startMin: t.startMin }));
        })
      : [];
    return c.json({ waitingForOrders: true, orders: [], tasks });
  });

  /** The pictures a screen shows today, in order, with how long each shows. The picture itself is fetched by its id from this same server. */
  app.get("/slides", need("pictures"), async (c) => {
    const d = c.get("screen");
    const slides = await withCompany(db, d.companyId, async (s) => {
      const tz = (await listSites(s)).find((x) => x.id === d.siteId)?.timeZone ?? "Europe/Brussels";
      return activeSlides(s, d.deviceId, localOf(now(), tz).day);
    });
    return c.json({ slides: slides.map((x) => ({ id: x.id, seconds: x.seconds, fit: x.fit })) });
  });
  app.get("/slides/:id/picture", need("pictures"), async (c) => {
    const d = c.get("screen");
    const picture = await withCompany(db, d.companyId, (s) => slidePicture(s, c.req.param("id") ?? "", d.deviceId));
    if (!picture) return c.json({ error: "That picture isn't here." }, 404);
    return servePicture(c, picture);
  });

  app.get("/display", need("display"), async (c) => {
    const d = c.get("screen");
    const site = await withCompany(db, d.companyId, async (s) => (await listSites(s)).find((x) => x.id === d.siteId) ?? null);
    return c.json({
      siteName: site?.name ?? "",
      hours: site ? DAYS.map((day) => ({ day, text: site.hours[day] })) : [],
      timeZone: site?.timeZone ?? "Europe/Brussels",
    });
  });

  app.get("/today", need("other"), async (c) => {
    const d = c.get("screen");
    if (d.config.page === "notice" || !(await appOn(d, "shifts"))) return c.json({ people: [] });
    // What staff were told, never the working draft; the end only where it is shown to staff.
    const people = await withCompany(db, d.companyId, async (s) => {
      const tz = (await listSites(s)).find((x) => x.id === d.siteId)?.timeZone ?? "Europe/Brussels";
      const day = localOf(now(), tz).day;
      const rows = (await shiftRows(s, { from: day, to: day, siteId: d.siteId })).filter((r) => !r.removed);
      const told = rows.flatMap((r) => {
        const t = readTold(r.told);
        return t && t.staffId && t.day === day && t.siteId === d.siteId ? [{ ...t }] : [];
      });
      const ids = [...new Set(told.map((t) => t.staffId!))];
      const names = ids.length ? await s.selectFrom("staff").select(["id", "display_name"]).where("id", "in", ids).execute() : [];
      const nameOf = new Map(names.map((n) => [n.id, shortName(n.display_name)]));
      const positions = await s.selectFrom("positions").select(["id", "name"]).execute();
      const positionOf = new Map(positions.map((p) => [p.id, p.name]));
      return told
        .map((t) => ({
          name: nameOf.get(t.staffId!) ?? "",
          position: t.positionId ? (positionOf.get(t.positionId) ?? null) : null,
          startMin: t.startMin,
          endMin: t.hideEnd ? null : t.endMin,
        }))
        .filter((p) => p.name)
        .sort((a, b) => a.startMin - b.startMin || a.name.localeCompare(b.name));
    });
    return c.json({ people });
  });

  const kit: ScreenKit = { need, appOn, now };
  clockKiosk(app, kit, { db, startApp: opts.startApp, now, over, ip: opts.ip, shortName });
  screenTasks(app, kit, { db, now, shortName });
  prepOrders(app, kit, { db });
  opts.extras?.(app, kit);
  return app;
}
