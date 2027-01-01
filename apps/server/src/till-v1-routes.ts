import { Hono, type Context } from "hono";
import { createHash } from "node:crypto";
import {
  collectPairing,
  getCompanyApps,
  getTemplate,
  logSecurity,
  noticePeople,
  startPairing,
  verifyDeviceToken,
  type DeviceIdentity,
  type StartApp,
} from "@foodcost/auth";
import { InputError, withCompany, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import { getMenuVersion, getTillDisplay } from "@foodcost/kitchen";
import { clockAction, nationalNumbers } from "@foodcost/roster";
import { checkGiftCard, kitchenState, recordTillEvent, type TillEventResult } from "@foodcost/stock";
import { askPartner, httpsPostGuarded, listPartners, type PartnerPost } from "@foodcost/partners";
import { tellPartnersOfTillEvent } from "./partner-feed.ts";
import {
  CONTRACT_VERSION,
  EVENTS_MAX,
  fits,
  hookAskSchema,
  unavailableAnswer,
  type ClockPunch,
  type HookAnswer,
  type HookAsk,
  type HookOffer,
  type EventAnswer,
  type TillSettings,
  type TillStaff,
} from "@foodcost/till-contract";

/**
 * What the hub of our own till talks to (ADR 0011), in the shapes of `@foodcost/till-contract`. A hub is a server on the site's
 * network, not a person and not a browser: it shows a code once, someone types that code in the back office (Till), and from then
 * on the hub sends its device token as `Authorization: Bearer`. Every route below the pairing asks for that token and for a
 * device of kind "pos", so a screen's token opens nothing here. The hub reads its site's settings and menu versions and sends
 * orders, sales and clock-ins; it reads no recipe, cost or stock. Of people it reads names, and national numbers only when the
 * business switched that on for this hub. A change that an older till can't read becomes `/till/v2`.
 */
type Vars = { Variables: { hub: DeviceIdentity } };
/**
 * The layout a hub is told. A hub that does not say it reads contract 0.12.0 or later (the `x-till-contract` header of
 * `tillClient`) refuses a preset it does not name, and with it the whole answer about the site, so it is told `standard` for
 * the presets added in 0.12.0 (contract 0.12.0).
 */
const OLD_PRESETS = ["standard", "ticket_left", "large_products"];
export function layoutFor(layout: TillSettings["layout"] & object, header: string | undefined): TillSettings["layout"] & object {
  const [major, minor] = (header ?? "").split(".").map((n) => Number(n));
  const reads12 = Number.isInteger(major) && Number.isInteger(minor) && (major! > 0 || minor! >= 12);
  return reads12 || OLD_PRESETS.includes(layout.preset) ? layout : { ...layout, preset: "standard" };
}

/** Whether the hub's `x-till-contract` header says it reads a minor version of the contract or later. */
const readsMinor = (header: string | undefined, minorWanted: number): boolean => {
  const [major, minor] = (header ?? "").split(".").map((n) => Number(n));
  return Number.isInteger(major) && Number.isInteger(minor) && (major! > 0 || minor! >= minorWanted);
};
/** Ask hooks are told only to a hub that says it reads contract 0.13.0 or later: an older one refuses a settings answer with a field it does not know. */
export const readsHooks = (header: string | undefined): boolean => readsMinor(header, 13);
/**
 * The regions of the order screen (contract 0.15.0, ADR 0050 sixth step) are told only to a hub that says it reads 0.15.0 or later, because
 * an older hub refuses a field of the layout it does not name. They come from the business's live template of the kind "till": a business
 * that never made one sends none, and the hub draws its preset as always.
 */
export const readsRegions = (header: string | undefined): boolean => readsMinor(header, 15);
export const regionsFor = (
  template: Awaited<ReturnType<typeof getTemplate>>,
  header: string | undefined,
): NonNullable<TillSettings["layout"]>["regions"] | undefined => {
  const regions = readsRegions(header) ? template?.pages.order?.regions : undefined;
  return regions && Object.keys(regions).length > 0 ? regions : undefined;
};

const BODY_MAX = 2_000_000;

/** The establishment unit number as the FDM wants it: ten digits. People type it as 2.123.456.789; anything else is "not filled in". */
export function establishmentUnit(typed: string | null): string | null {
  const digits = (typed ?? "").replace(/[\s.-]/g, "");
  return /^\d{10}$/.test(digits) ? digits : null;
}

export function tillV1Routes(
  db: Db,
  opts: {
    ip: (c: Context) => string | null;
    startApp: StartApp;
    sealer?: Sealer | null;
    now?: () => number;
    /** The call to a partner; tests hand in their own. */
    partnerPost?: PartnerPost;
  },
) {
  const app = new Hono<Vars>();
  const now = opts.now ?? Date.now;
  const asks = new Map<string, { at: number; n: number }>();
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

  // A hub that is not enrolled asks for a code, shows it, and asks every few seconds whether it was typed in.
  app.post("/pair", async (c) => {
    if (over(`pair:${opts.ip(c) ?? "?"}`, 30)) return tooMany(c);
    // Contract 0.10.0: a hub that is not a registered cash register says so here; no body, or anything else, means registered.
    const input = (await c.req.json().catch(() => ({}))) as { registered?: unknown };
    const registered = input.registered === false ? false : true;
    return c.json({ ...(await startPairing(db, now(), { registered })), contract: CONTRACT_VERSION });
  });
  app.post("/pair/poll", async (c) => {
    if (over(`poll:${opts.ip(c) ?? "?"}`, 90)) return tooMany(c);
    const input = (await c.req.json().catch(() => ({}))) as { secret?: unknown };
    const answer = await collectPairing(db, typeof input.secret === "string" ? input.secret : "", now());
    // The token is handed over once, to the holder of the secret; the hub keeps it and sends it as a Bearer token.
    return c.json(answer);
  });

  app.use("*", async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const hub = token ? await verifyDeviceToken(db, token, now()) : null;
    if (!hub || hub.kind !== "pos") return c.json({ error: "This till is not enrolled, or was removed.", unpaired: true }, 401);
    // A till sells what food costing holds: with that app off there is no menu to sell. The till has a switch of its own
    // too; while it is off the hub keeps what it could not send and sends it again later.
    const apps = await withCompany(db, hub.companyId, (s) => getCompanyApps(s, opts.startApp));
    if (!apps.kitchen) return c.json({ error: "Food costing is switched off for this business.", appOff: "kitchen" }, 403);
    if (!apps.till) return c.json({ error: "The till is switched off for this business.", appOff: "till" }, 403);
    c.set("hub", hub);
    await next();
  });

  app.get("/site", async (c) => {
    const hub = c.get("hub");
    const co = await db.kysely
      .selectFrom("companies")
      .select(["id", "name", "currency", "vat_number"])
      .where("id", "=", hub.companyId)
      .executeTakeFirstOrThrow();
    const settings = await withCompany(db, hub.companyId, async (s): Promise<TillSettings> => {
      const site = await s
        .selectFrom("sites")
        .select([
          "id",
          "name",
          "establishment_number",
          "commercial_name",
          "receipt_address",
          "receipt_language",
          "till_cash",
          "time_zone",
          "business_day_starts_minute",
        ])
        .where("id", "=", hub.siteId)
        .executeTakeFirstOrThrow();
      const latest = await getMenuVersion(s, site.id, "latest");
      const display = await getTillDisplay(s, site.id);
      const regions = regionsFor(await getTemplate(s, "till"), c.req.header("x-till-contract"));
      // The questions this till may ask a partner (contract 0.13.0): from partners that are on and hear about this site.
      const hooks: HookOffer[] = readsHooks(c.req.header("x-till-contract"))
        ? (await listPartners(s))
            .filter((p) => p.enabled && (p.siteIds === null || p.siteIds.includes(site.id)))
            .flatMap((p) => p.hooks.map((h) => ({ id: h.id, kind: h.kind, label: h.label, mustAnswer: h.mustAnswer })))
            .slice(0, 20)
        : [];
      return {
        contract: CONTRACT_VERSION,
        companyId: co.id,
        companyName: co.name,
        vatNumber: co.vat_number,
        establishmentNumber: establishmentUnit(site.establishment_number),
        siteId: site.id,
        siteName: site.commercial_name?.trim() || site.name,
        receiptAddress: (site.receipt_address ?? "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 6),
        receiptLanguage: site.receipt_language,
        cash: site.till_cash === 1,
        timeZone: site.time_zone,
        businessDayStartsMinute: site.business_day_starts_minute,
        currency: co.currency,
        latestMenuVersion: latest?.info.number ?? null,
        trainingDisplay: display.trainingDisplay,
        layout: { ...layoutFor(display.layout, c.req.header("x-till-contract")), ...(regions ? { regions } : {}) },
        ...(hub.config.registered === false ? { registered: false } : {}),
        ...(hooks.length > 0 ? { hooks } : {}),
      };
    });
    return c.json(settings);
  });

  // A menu version exactly as it was published: the bytes whose SHA-256 the ETag carries, so the hub can check what it imported.
  app.get("/menu/:number", async (c) => {
    const hub = c.get("hub");
    const raw = c.req.param("number");
    const number = raw === "latest" ? "latest" : /^\d{1,9}$/.test(raw) ? Number(raw) : null;
    const found = number === null ? null : await withCompany(db, hub.companyId, (s) => getMenuVersion(s, hub.siteId, number));
    if (!found) return c.json({ error: "This site has no such menu version." }, 404);
    const etag = `"${found.info.sha256}"`;
    c.header("ETag", etag);
    if (c.req.header("if-none-match") === etag) return c.body(null, 304);
    c.header("Content-Type", "application/json; charset=utf-8");
    return c.body(found.snapshot);
  });

  /**
   * The people who may work on the till. A registered till names the person behind each ticket by national number, so the numbers
   * are in the answer when the business switched that on for this hub (back office, Till), and null otherwise. Each answer that
   * carries numbers is written to the security log; the ETag lets a hub ask often without being sent them again.
   */
  app.get("/staff", async (c) => {
    const hub = c.get("hub");
    const withNumbers = hub.config.nationalNumbers === true && hub.config.registered !== false && !!opts.sealer;
    // Who may enter the till's manager places is read from the logins before the company transaction is opened.
    const managers = new Set((await noticePeople(db, hub.companyId)).tillManagers);
    const answer = await withCompany(db, hub.companyId, async (s): Promise<TillStaff> => {
      const people = await s
        .selectFrom("staff")
        .select(["id", "display_name", "user_id"])
        .where("archived_at", "is", null)
        .orderBy("display_name")
        .orderBy("id")
        .execute();
      const numbers = withNumbers ? await nationalNumbers(s, opts.sealer!) : new Map<string, string>();
      return {
        staff: people.map((p) => ({
          staffId: p.id,
          name: p.display_name,
          nationalNumber: numbers.get(p.id) ?? null,
          manager: p.user_id !== null && managers.has(p.user_id),
        })),
      };
    });
    const text = JSON.stringify(answer);
    const etag = `"${createHash("sha256").update(text).digest("hex")}"`;
    c.header("ETag", etag);
    c.header("Cache-Control", "no-store");
    if (c.req.header("if-none-match") === etag) return c.body(null, 304);
    const sent = answer.staff.filter((p) => p.nationalNumber !== null).length;
    if (sent > 0)
      await logSecurity(
        db,
        { kind: "till.national_numbers_sent", companyId: hub.companyId, ip: opts.ip(c), detail: { till: hub.deviceId, people: sent } },
        now(),
      );
    c.header("Content-Type", "application/json; charset=utf-8");
    return c.body(text);
  });

  // What the kitchen tells the till: sold out, and how far each order is. Asked every few seconds, so it is one small answer.
  app.get("/kitchen", async (c) => {
    const hub = c.get("hub");
    return c.json(await withCompany(db, hub.companyId, (s) => kitchenState(s, hub.siteId, now())));
  });

  // How much is on a gift card (contract 0.8.0). The code is in the body, never the address, and a till that asks too often is slowed down:
  // a code is 12 characters from 31, so guessing one is not a way in, but nobody needs to try.
  app.post("/giftcards/check", async (c) => {
    const hub = c.get("hub");
    if (over(`gift:${hub.deviceId}`, 60)) return tooMany(c);
    const length = Number(c.req.header("content-length"));
    if (!Number.isFinite(length)) return c.json({ error: "Say how long the body is (Content-Length)." }, 411);
    if (length > 1000) return c.json({ error: "That is too long for a gift card code." }, 413);
    const input = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
    if (!input || typeof input.code !== "string") return c.json({ error: "Send the code of the card." }, 400);
    const code = input.code;
    const answer = await withCompany(db, hub.companyId, (s) => checkGiftCard(s, code, now()));
    return answer ? c.json(answer) : c.json({ error: "No gift card has that code. Check it and try again." }, 404);
  });

  /**
   * An ask hook (contract 0.13.0, ADR 0049 phase 3): the hub asks, Foodcost asks the partner within three seconds and answers in the
   * contract's shape. The answer is always 200: a partner that is late, down, unsigned or wrong is `unavailable`, which the hub treats as
   * "carry on without" (or, for a hook the owner marked must-answer, "offer another way"). The query (a card or room number) goes to the
   * partner and is kept nowhere here. A partner that is paused or a hook that was removed also answers `unavailable`.
   */
  app.post("/hooks/ask", async (c) => {
    const hub = c.get("hub");
    if (over(`hook:${hub.deviceId}`, 120)) return tooMany(c);
    const length = Number(c.req.header("content-length"));
    if (!Number.isFinite(length)) return c.json({ error: "Say how long the body is (Content-Length)." }, 411);
    if (length > 64_000) return c.json({ error: "That question is too large." }, 413);
    const input = (await c.req.json().catch(() => null)) as unknown;
    if (!fits(hookAskSchema, input)) return c.json({ error: "That question does not follow the till contract." }, 400);
    const a = input as HookAsk;
    if (!opts.sealer) return c.json(unavailableAnswer(a.hookId));
    const got = await askPartner(
      db,
      opts.sealer,
      opts.partnerPost ?? httpsPostGuarded,
      {
        companyId: hub.companyId,
        siteId: hub.siteId,
        hookId: a.hookId,
        query: a.query,
        lines: a.lines,
        totalCents: a.totalCents,
        training: a.training,
      },
      now(),
    );
    const answer: HookAnswer = {
      hookId: a.hookId,
      status: got.status,
      text: got.text,
      discounts: got.discounts,
      accepted: got.accepted,
      reference: got.reference,
    };
    return c.json(answer);
  });

  /**
   * Clocking in or out on the till is the timesheet's clock-in too (John, 15 Dec 2026): the same `clockAction` as a phone or the
   * kiosk, at the till's own moment. With shift planning off there is no timesheet, and the event is refused with that reason.
   */
  async function clockPunch(s: CompanyScope, hub: DeviceIdentity, e: ClockPunch): Promise<TillEventResult> {
    const refused = (reason: string): TillEventResult => ({ eventId: e.eventId, status: "refused", reason });
    if (!(await getCompanyApps(s, opts.startApp)).shifts)
      return refused("Shift planning is switched off, so clocking in on the till is not counted.");
    if (await s.selectFrom("events").select("id").where("id", "=", e.eventId).executeTakeFirst())
      return { eventId: e.eventId, status: "duplicate", reason: null };
    try {
      await clockAction(
        s,
        {
          staffId: e.staffId,
          action: e.type === "clock.in" ? "in" : "out",
          source: "till",
          eventId: e.eventId,
          siteId: hub.siteId,
          userId: null,
          deviceId: hub.deviceId,
          // A till whose clock runs ahead can't clock anyone in in the future.
          madeAt: Math.min(e.at, now()),
        },
        now(),
      );
    } catch (err) {
      // Nothing was written before a refusal, so the transaction of this event holds nothing to undo.
      if (err instanceof InputError) return refused(err.message);
      throw err;
    }
    return { eventId: e.eventId, status: "recorded", reason: null };
  }

  // Orders and sales, oldest first. Each event is recorded in a transaction of its own, so one refused event undoes no other.
  app.post("/events", async (c) => {
    const hub = c.get("hub");
    const length = Number(c.req.header("content-length"));
    if (!Number.isFinite(length)) return c.json({ error: "Say how long the body is (Content-Length)." }, 411);
    if (length > BODY_MAX) return c.json({ error: "Send fewer events at a time." }, 413);
    const input = (await c.req.json().catch(() => null)) as { events?: unknown } | null;
    if (!input || !Array.isArray(input.events)) return c.json({ error: "Send a list of events." }, 400);
    if (input.events.length > EVENTS_MAX) return c.json({ error: `Send at most ${EVENTS_MAX} events at a time.` }, 413);
    const results: TillEventResult[] = [];
    for (const raw of input.events)
      results.push(
        await withCompany(db, hub.companyId, async (s) => {
          const result = await recordTillEvent(s, { siteId: hub.siteId, deviceId: hub.deviceId }, raw, now(), (scope, e) =>
            clockPunch(scope, hub, e),
          );
          // Partners are told only of what was newly recorded, in the same transaction, so a resend tells nobody twice.
          if (result.status === "recorded") await tellPartnersOfTillEvent(s, hub.siteId, raw, now());
          return result;
        }),
      );
    const answer: EventAnswer = { results };
    return c.json(answer);
  });

  return app;
}
