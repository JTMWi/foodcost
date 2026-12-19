import type { Hono } from "hono";
import {
  addContact,
  answerQuote,
  archiveContact,
  CHANNEL_OF_SERVICE,
  copyQuote,
  deleteQuote,
  finishQuote,
  getQuote,
  getSeller,
  linkOf,
  makeLink,
  removeLink,
  setSeller,
  listContacts,
  listQuotes,
  saveQuote,
  sendQuote,
  updateContact,
  withdrawQuote,
  type DishLookup,
  type QuoteInput,
} from "@foodcost/quotes";
import { getMenuItem, getMenuSettings } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Quotes for customers (ADR 0038, phase Q1): who is offered (`/quote-contacts`) and the offers (`/quotes`). A quote has prices, so every
 * route needs `quote` rights; costs and margins come back only to a reader with `cost read`. Nothing here is a sale: no stock, no till, no
 * books. The customer's page and link come in phase Q2.
 */
export function quoteRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, company } = k;
  const today = () => new Date().toISOString().slice(0, 10);
  const withCosts = (c: Parameters<typeof allowed>[0]) => allowed(c, "cost", "read");

  /** The menu's answer for each dish, for the audience and kind of service of the quote (the prices of the matching channel). */
  const dishLookup = async (
    c: Parameters<typeof allowed>[0],
  ): Promise<(scopeOf: Parameters<Parameters<typeof run>[1]>[0]) => DishLookup> => {
    const co = await company(c);
    const costs = withCosts(c);
    return (s) => async (ids, audience, service) => {
      const settings = await getMenuSettings(s, co.country);
      const out = new Map<string, { name: string; unitCents: number | null; vatPercent: number | null; costCents: number | null }>();
      for (const id of ids) {
        const m = await getMenuItem(s, id, { withCosts: costs, withPrices: true, pricesIncludeTax: co.pricesIncludeTax, settings });
        if (!m) continue;
        const price = m.prices?.find((p) => p.channel === CHANNEL_OF_SERVICE[service]);
        let unitCents: number | null = null;
        if (price) {
          const v = 1 + price.vatPercent / 100;
          const gross = co.pricesIncludeTax ? price.priceCents : Math.round(price.priceCents * v);
          const net = co.pricesIncludeTax ? Math.round(price.priceCents / v) : price.priceCents;
          unitCents = audience === "private" ? gross : net;
        }
        out.set(id, {
          name: m.name,
          unitCents,
          vatPercent: price?.vatPercent ?? null,
          costCents: costs && m.cost ? Math.round(m.cost.cents) : null,
        });
      }
      return out;
    };
  };

  // Contacts first: `/quote-contacts` must not be read as a quote id.
  app.get("/quote-contacts", async (c) => {
    if (!allowed(c, "quote", "read")) return refuse(c);
    return c.json(await run(c, (s) => listContacts(s)));
  });
  app.post("/quote-contacts", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => addContact(s, input)), 201);
  });
  app.put("/quote-contacts/:id", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => updateContact(s, c.req.param("id"), input)));
  });
  app.post("/quote-contacts/:id/archive", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<{ archived?: unknown }>(c);
    await run(c, (s) => archiveContact(s, c.req.param("id"), input.archived !== false));
    return c.json({ ok: true });
  });

  app.get("/quotes", async (c) => {
    if (!allowed(c, "quote", "read")) return refuse(c);
    const status = c.req.query("status") || null;
    return c.json(await run(c, (s) => listQuotes(s, { today: today(), status })));
  });
  // The seller's own details come before `/quotes/:id`, so "seller" is never read as a quote id.
  app.get("/quotes/seller", async (c) => {
    if (!allowed(c, "quote", "read")) return refuse(c);
    return c.json(await run(c, (s) => getSeller(s)));
  });
  app.put("/quotes/seller", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => setSeller(s, input)));
  });
  app.get("/quotes/:id", async (c) => {
    if (!allowed(c, "quote", "read")) return refuse(c);
    return c.json(await run(c, (s) => getQuote(s, c.req.param("id"), { withCosts: withCosts(c), today: today() })));
  });
  app.post("/quotes", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<QuoteInput>(c);
    const lookup = await dishLookup(c);
    const id = await run(c, (s) => saveQuote(s, input, { userId: c.get("member").userId }, lookup(s), undefined));
    return c.json({ id }, 201);
  });
  app.put("/quotes/:id", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<QuoteInput>(c);
    const lookup = await dishLookup(c);
    const id = c.req.param("id");
    await run(c, (s) => saveQuote(s, input, { userId: c.get("member").userId }, lookup(s), id));
    return c.json({ id });
  });
  app.post("/quotes/:id/send", async (c) => {
    if (!allowed(c, "quote", "send")) return refuse(c);
    return c.json(
      await run(c, async (s) => sendQuote(s, c.req.param("id"), { userId: c.get("member").userId }, await getSeller(s), today())),
    );
  });
  // The customer's address: made (and replaced) here, shown once, never read back. Only the hash of its secret is kept.
  app.get("/quotes/:id/link", async (c) => {
    if (!allowed(c, "quote", "read")) return refuse(c);
    return c.json(await run(c, (s) => linkOf(s, c.req.param("id"))));
  });
  app.post("/quotes/:id/link", async (c) => {
    if (!allowed(c, "quote", "send")) return refuse(c);
    const companyId = c.get("member").companyId;
    const made = await run(c, (s) => makeLink(s, companyId, c.req.param("id")));
    return c.json({ path: `/api/quote/${made.token}` }, 201);
  });
  app.delete("/quotes/:id/link", async (c) => {
    if (!allowed(c, "quote", "send")) return refuse(c);
    await run(c, (s) => removeLink(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/quotes/:id/answer", async (c) => {
    if (!allowed(c, "quote", "send")) return refuse(c);
    const input = await body<{ answer?: unknown; name?: unknown; message?: unknown }>(c);
    await run(c, (s) => answerQuote(s, c.req.param("id"), input, { userId: c.get("member").userId, source: "staff" }, today()));
    return c.json({ ok: true });
  });
  app.post("/quotes/:id/withdraw", async (c) => {
    if (!allowed(c, "quote", "send")) return refuse(c);
    await run(c, (s) => withdrawQuote(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/quotes/:id/done", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    await run(c, (s) => finishQuote(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/quotes/:id/copy", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const lookup = await dishLookup(c);
    const id = await run(c, (s) => copyQuote(s, c.req.param("id"), { userId: c.get("member").userId }, lookup(s), today()));
    return c.json({ id }, 201);
  });
  app.delete("/quotes/:id", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    await run(c, (s) => deleteQuote(s, c.req.param("id")));
    return c.json({ ok: true });
  });
}
