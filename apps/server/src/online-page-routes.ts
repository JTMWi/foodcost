import type { Context, Hono } from "hono";
import type { BlockList } from "node:net";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { menuForDisplay } from "@foodcost/kitchen";
import { cleanGuest, cleanPickup, guestOrderByCode, pageByCode, recordGuestOrder, type OnlinePage } from "@foodcost/online";
import { bookOrder, refuseWhereTillSigns } from "@foodcost/stock";
import { clientIp } from "./client-ip.ts";

/**
 * The guest order door (ADR 0042, slice 1): no sign-in, the secret in the address is the key (like the quote page, ADR 0038). An unknown,
 * switched-off or replaced address gets the same plain 404. A guest sees customer fields and menu prices only, never a cost, and an order
 * becomes an ordinary takeout order in the kitchen, parked until shortly before the pickup time. Nothing is paid here: pay at pickup.
 */
const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
const LINES_AT_MOST = 40;

// These routes read no session variable, so any app environment fits.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export const splitOrderToken = (token: string): { companyId: string; code: string } | null => {
  const m = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{32})$/.exec(token);
  return m ? { companyId: m[1]!, code: m[2]! } : null;
};

export function onlinePageRoutes(app: Hono<Any>, deps: { db: Db; startApp: StartApp; trustedProxies: BlockList | null }) {
  const { db, startApp, trustedProxies } = deps;
  const asks = new Map<string, { at: number; n: number }>();
  const sent = new Map<string, { at: number; n: number }>();
  const limited = (c: Context, book: Map<string, { at: number; n: number }>, most: number): boolean => {
    const ip = clientIp(c, trustedProxies) ?? "unknown";
    const now = Date.now();
    const seen = book.get(ip);
    if (!seen || now - seen.at > 60_000) book.set(ip, { at: now, n: 1 });
    else if (++seen.n > most) return true;
    if (book.size > 5000) for (const [k, v] of book) if (now - v.at > 60_000) book.delete(k);
    return false;
  };
  const miss = (c: Context) =>
    c.json({ error: "This address is not valid." }, 404, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  const slow = (c: Context) => c.json({ error: "Too many requests. Try again in a minute." }, 429, { ...HEADERS, "Retry-After": "60" });

  /** The page behind an address, only while the part is on in that business. */
  const open = async <T>(
    token: string,
    fn: (s: Parameters<Parameters<typeof withCompany>[2]>[0], page: OnlinePage, companyId: string) => Promise<T>,
  ) => {
    const t = splitOrderToken(token);
    if (!t) return null;
    return withCompany(db, t.companyId, async (s) => {
      if (!(await getCompanyApps(s, startApp)).online) return null;
      const page = await pageByCode(s, t.code);
      return page ? fn(s, page, t.companyId) : null;
    }).catch((e) => {
      if (e instanceof InputError) throw e;
      return null;
    });
  };

  app.get("/api/order/:token/menu", async (c) => {
    if (limited(c, asks, 60)) return slow(c);
    const co = splitOrderToken(c.req.param("token"));
    if (!co) return miss(c);
    const company = await db.kysely
      .selectFrom("companies")
      .select(["prices_include_tax", "currency"])
      .where("id", "=", co.companyId)
      .executeTakeFirst();
    if (!company) return miss(c);
    const found = await open(c.req.param("token"), async (s, page) => ({
      site: page.site,
      leadMinutes: page.leadMinutes,
      currency: company.currency,
      menu: await menuForDisplay(s, {
        channel: "takeaway",
        categories: [],
        pricesIncludeTax: company.prices_include_tax === 1,
        siteId: page.siteId,
      }),
    }));
    if (!found) return miss(c);
    return c.json(found, 200, HEADERS);
  });

  app.post("/api/order/:token/orders", async (c) => {
    if (limited(c, sent, 8)) return slow(c);
    const token = c.req.param("token");
    const who = splitOrderToken(token);
    const company = who
      ? await db.kysely.selectFrom("companies").select("prices_include_tax").where("id", "=", who.companyId).executeTakeFirst()
      : undefined;
    if (!company) return miss(c);
    const raw = await c.req.json().catch(() => null);
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    if (!o) return c.json({ error: "That order could not be read." }, 400, HEADERS);
    const lines = Array.isArray(o.lines) ? o.lines : null;
    if (!lines || lines.length === 0) return c.json({ error: "Add at least one dish.", field: "lines" }, 400, HEADERS);
    if (lines.length > LINES_AT_MOST)
      return c.json({ error: "That is too many different dishes for one order.", field: "lines" }, 400, HEADERS);
    try {
      const made = await open(token, async (s, page) => {
        const now = Date.now();
        const guest = cleanGuest({ name: o.name, phone: o.phone, note: o.note });
        const readyAt = cleanPickup(o.readyAt, page.leadMinutes, now);
        await refuseWhereTillSigns(s, page.siteId, "This restaurant cannot take online orders right now. Please call them.");
        const menu = await menuForDisplay(s, {
          channel: "takeaway",
          categories: [],
          pricesIncludeTax: company.prices_include_tax === 1,
          siteId: page.siteId,
        });
        const byId = new Map(menu.categories.flatMap((cat) => cat.items).map((i) => [i.id, i]));
        const clean = lines.map((l) => {
          const x = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
          const dish = typeof x.menuItemId === "string" ? byId.get(x.menuItemId) : undefined;
          if (!dish) throw new InputError("One of the dishes is no longer on the menu.", "lines");
          if (dish.soldOut) throw new InputError(`${dish.name} is sold out.`, "lines");
          if (dish.priceCents == null) throw new InputError(`${dish.name} cannot be ordered online.`, "lines");
          return { menuItemId: dish.id, qty: x.qty, note: typeof x.note === "string" ? x.note : null };
        });
        const kitchenOrderId = await bookOrder(s, {
          siteId: page.siteId,
          label: guest.name,
          note: guest.note,
          kind: "takeout",
          // A guest who ordered ahead waits on the wait time screen under their first name.
          board: true,
          boardName: guest.name,
          lines: clean,
          userId: null,
          readyAt,
          now,
        });
        const order = await recordGuestOrder(s, { pageId: page.id, siteId: page.siteId, kitchenOrderId, ...guest, readyAt }, now);
        return { code: order.code, readyAt: order.readyAt, payStatus: order.payStatus };
      });
      if (!made) return miss(c);
      return c.json(made, 201, HEADERS);
    } catch (e) {
      if (e instanceof InputError) return c.json({ error: e.message, field: e.field ?? null }, 400, HEADERS);
      throw e;
    }
  });

  app.get("/api/order/:token/orders/:code", async (c) => {
    if (limited(c, asks, 60)) return slow(c);
    const code = c.req.param("code");
    if (!/^[a-z0-9]{10}$/.test(code)) return miss(c);
    const found = await open(c.req.param("token"), async (s, page) => {
      const order = await guestOrderByCode(s, code);
      return order && order.siteId === page.siteId
        ? { code: order.code, name: order.name, readyAt: order.readyAt, payStatus: order.payStatus }
        : null;
    });
    return found ? c.json(found, 200, HEADERS) : miss(c);
  });
}
