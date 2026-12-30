import type { Context, Hono } from "hono";
import type { BlockList } from "node:net";
import { InputError, withCompany, type CompanyScope, type Db } from "@foodcost/db";
import { menuForDisplay } from "@foodcost/kitchen";
import {
  cleanReference,
  noteOrder,
  bookedOrder,
  orderIdFor,
  ordersInLastHour,
  splitToken,
  tokenFor,
  type PartnerToken,
} from "@foodcost/partners";
import { bookOrder, refuseWhereTillSigns } from "@foodcost/stock";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { clientIp } from "./client-ip.ts";

/**
 * Partners calling in (ADR 0049, phase 5): `/api/partner/v1`, one key per partner and site, sent as `Authorization: Bearer <key>`. A key may
 * read the site's takeaway menu (what a guest would see) and put an order in the kitchen, as a takeout order parked until shortly before
 * the time wanted. It never sees a cost, a person, a table, another order or anything of another site. A key that is unknown, revoked or
 * of a partner switched off gets the same plain 401; a slowed address or key gets 429. An order carries the partner's own reference, so
 * sending it again books nothing twice.
 */
const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
const BODY_MAX = 64_000;
const NOTE_MAX = 200;

// These routes read no session variable, so any app environment fits.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function partnerCallRoutes(app: Hono<Any>, deps: { db: Db; startApp: StartApp; trustedProxies: BlockList | null }) {
  const { db, startApp, trustedProxies } = deps;
  // Failed attempts per address, so guessing a key gets nowhere; asks per key, so a runaway program is slowed before it does harm.
  const failures = new Map<string, { at: number; n: number }>();
  const perKey = new Map<string, { at: number; n: number }>();
  const slowed = (book: Map<string, { at: number; n: number }>, who: string, most: number, count: boolean): boolean => {
    const now = Date.now();
    const seen = book.get(who);
    if (!seen || now - seen.at > 60_000) {
      if (count) book.set(who, { at: now, n: 1 });
    } else if (count && ++seen.n > most) return true;
    else if (!count && seen.n >= most) return true;
    if (book.size > 5000) for (const [k, v] of book) if (now - v.at > 60_000) book.delete(k);
    return false;
  };
  const slow = (c: Context) => c.json({ error: "Too many requests. Try again in a minute." }, 429, { ...HEADERS, "Retry-After": "60" });
  const no = (c: Context) => c.json({ error: "This key is not valid." }, 401, { ...HEADERS, "WWW-Authenticate": "Bearer" });

  /** The live key behind the request, inside its company; every failure is the same answer. */
  async function withKey<T>(
    c: Context,
    scope: "orders.create" | "menu",
    fn: (s: CompanyScope, key: PartnerToken & { partnerName: string }, companyId: string) => Promise<T>,
  ): Promise<{ done: T } | Response> {
    const ip = clientIp(c, trustedProxies) ?? "unknown";
    if (slowed(failures, ip, 20, false)) return slow(c);
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const parts = splitToken(token);
    const found = parts
      ? await withCompany(db, parts.companyId, async (s) => {
          if (!(await getCompanyApps(s, startApp)).kitchen) return null;
          const key = await tokenFor(s, token);
          if (!key || (scope === "orders.create" && !key.scopes.includes("orders.create"))) return null;
          if (slowed(perKey, key.id, 120, true)) return "slow" as const;
          return { key, done: await fn(s, key, parts.companyId) };
        }).catch((e) => {
          if (e instanceof InputError) throw e;
          return null;
        })
      : null;
    if (!found) {
      slowed(failures, ip, 20, true);
      return no(c);
    }
    if (found === "slow") return slow(c);
    return { done: found.done };
  }

  app.get("/api/partner/v1/menu", async (c) => {
    const company = await companyOf(c);
    const out = await withKey(c, "menu", async (s, key) => ({
      siteId: key.siteId,
      menu: await menuForDisplay(s, {
        channel: "takeaway",
        categories: [],
        pricesIncludeTax: company === null ? true : company.includeTax,
        siteId: key.siteId,
      }),
    }));
    return out instanceof Response ? out : c.json(out.done, 200, HEADERS);
  });

  async function companyOf(c: Context): Promise<{ includeTax: boolean } | null> {
    const parts = splitToken((c.req.header("authorization") ?? "").replace(/^Bearer /, "").trim());
    if (!parts) return null;
    const row = await db.kysely.selectFrom("companies").select("prices_include_tax").where("id", "=", parts.companyId).executeTakeFirst();
    return row ? { includeTax: row.prices_include_tax === 1 } : null;
  }

  app.post("/api/partner/v1/orders", async (c) => {
    const length = Number(c.req.header("content-length"));
    if (!Number.isFinite(length)) return c.json({ error: "Say how long the body is (Content-Length)." }, 411, HEADERS);
    if (length > BODY_MAX) return c.json({ error: "That order is too large." }, 413, HEADERS);
    const raw = await c.req.json().catch(() => null);
    const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    if (!o) return c.json({ error: "That order could not be read." }, 400, HEADERS);
    const includeTax = (await companyOf(c))?.includeTax ?? true;
    try {
      const out = await withKey(c, "orders.create", async (s, key) => {
        const now = Date.now();
        const reference = cleanReference(o.reference);
        const id = orderIdFor(key.id, reference);
        // A resend of an order already booked answers the same, books nothing and counts nothing.
        if (await bookedOrder(s, id)) return { status: 200, order: { orderId: id, reference } };
        if (!Array.isArray(o.lines) || o.lines.length === 0) throw new InputError("Add at least one dish.", "lines");
        if (o.lines.length > key.linesMax) throw new InputError(`This key may send at most ${key.linesMax} lines in an order.`, "lines");
        if ((await ordersInLastHour(s, key.id, now)) >= key.ordersPerHour)
          throw new InputError(`This key may send at most ${key.ordersPerHour} orders an hour. Try again later.`);
        let readyAt: number | undefined;
        if (o.readyAt !== undefined && o.readyAt !== null) {
          if (typeof o.readyAt !== "number" || !Number.isFinite(o.readyAt) || o.readyAt < now - 60_000)
            throw new InputError("Say when the order is wanted as a moment in the future.", "readyAt");
          if (o.readyAt > now + key.aheadDays * 86_400_000)
            throw new InputError(`This key may send orders wanted at most ${key.aheadDays} days ahead.`, "readyAt");
          readyAt = Math.max(o.readyAt, now);
        }
        const label = typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 40) : key.partnerName.slice(0, 40);
        const note = typeof o.note === "string" ? o.note.trim().slice(0, NOTE_MAX) || null : null;
        await refuseWhereTillSigns(
          s,
          key.siteId,
          "This restaurant takes its orders at the till, so a program cannot put one in the kitchen here.",
        );
        // Only a dish a guest could order: on the takeaway menu of this site, not sold out, with a price.
        const menu = await menuForDisplay(s, {
          channel: "takeaway",
          categories: [],
          pricesIncludeTax: includeTax,
          siteId: key.siteId,
        });
        const byId = new Map(menu.categories.flatMap((cat) => cat.items).map((i) => [i.id, i]));
        const lines = o.lines.map((l) => {
          const x = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
          const dish = typeof x.menuItemId === "string" ? byId.get(x.menuItemId) : undefined;
          if (!dish) throw new InputError("One of the dishes is not on the menu this key may order from.", "lines");
          if (dish.soldOut) throw new InputError(`${dish.name} is sold out.`, "lines");
          if (dish.priceCents == null) throw new InputError(`${dish.name} cannot be ordered this way.`, "lines");
          return { menuItemId: dish.id, qty: x.qty, note: typeof x.note === "string" ? x.note : null };
        });
        await bookOrder(s, { id, siteId: key.siteId, label, note, kind: "takeout", lines, userId: null, readyAt, now });
        await noteOrder(s, id, key.id, reference, now);
        return { status: 201, order: { orderId: id, reference } };
      });
      if (out instanceof Response) return out;
      return c.json(out.done.order, out.done.status as 200 | 201, HEADERS);
    } catch (e) {
      if (e instanceof InputError) return c.json({ error: e.message, field: e.field ?? null }, 400, HEADERS);
      throw e;
    }
  });

  // How an order is getting on: waiting, being made, ready or cancelled. Only an order this key booked; any other id is the same 404.
  app.get("/api/partner/v1/orders/:reference", async (c) => {
    const out = await withKey(c, "orders.create", async (s, key) => {
      let reference: string;
      try {
        reference = cleanReference(c.req.param("reference"));
      } catch {
        return null;
      }
      const id = orderIdFor(key.id, reference);
      const mine = await bookedOrder(s, id);
      if (!mine || mine.tokenId !== key.id) return null;
      const order = await s.selectFrom("kitchen_orders").select(["id", "closed_at", "ready_at"]).where("id", "=", id).executeTakeFirst();
      if (!order) return null;
      const lines = await s
        .selectFrom("kitchen_order_lines")
        .select(["accepted_at", "done_at", "removed_at", "out_at"])
        .where("order_id", "=", id)
        .execute();
      const live = lines.filter((l) => l.removed_at == null);
      const state =
        live.length === 0
          ? "cancelled"
          : live.every((l) => l.done_at != null || l.out_at != null)
            ? "ready"
            : live.some((l) => l.accepted_at != null || l.done_at != null)
              ? "in_progress"
              : "waiting";
      return { orderId: id, reference, state, readyAt: order.ready_at == null ? null : Number(order.ready_at) };
    });
    if (out instanceof Response) return out;
    return out.done ? c.json(out.done, 200, HEADERS) : c.json({ error: "That order is not here." }, 404, HEADERS);
  });
}
