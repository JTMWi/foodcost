import type { Context, Hono } from "hono";
import type { BlockList } from "node:net";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { answerFromLink, pageOf, QUOTE_PAGE_CSS, renderQuotePage, splitQuoteToken } from "@foodcost/quotes";
import { clientIp } from "./client-ip.ts";
import { tellQuoteSenders } from "./kitchen-pushes.ts";

/**
 * The customer's page for a quote (ADR 0038, phase Q2), the same idea as the calendar address (ADR 0026): no sign-in, the secret in the
 * address is the key, an unknown, replaced or removed address gets the same plain 404, and one client address may ask only so often.
 * Plain HTML with no script; the answer is an ordinary form that posts back and redirects. Nothing here ever shows a cost.
 */
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

// These routes read no session variable, so any app environment fits (app.ts has its own, apart from the kitchen routes).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function quotePageRoutes(app: Hono<Any>, deps: { db: Db; startApp: StartApp; trustedProxies: BlockList | null }) {
  const { db, startApp, trustedProxies } = deps;
  const asks = new Map<string, { at: number; n: number }>();
  const tooMany = (c: Context): boolean => {
    const ip = clientIp(c, trustedProxies) ?? "unknown";
    const now = Date.now();
    const seen = asks.get(ip);
    if (!seen || now - seen.at > 60_000) asks.set(ip, { at: now, n: 1 });
    else if (++seen.n > 30) return true;
    if (asks.size > 5000) for (const [k, v] of asks) if (now - v.at > 60_000) asks.delete(k);
    return false;
  };
  const miss = (c: Context) =>
    c.text("This address is not valid. Ask the business for a new link.", 404, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  const today = () => new Date().toISOString().slice(0, 10);

  app.get("/api/quote-page.css", (c) =>
    c.body(QUOTE_PAGE_CSS, 200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=3600" }),
  );

  const open = async (token: string) => {
    const t = splitQuoteToken(token);
    if (!t) return null;
    return withCompany(db, t.companyId, async (s) =>
      (await getCompanyApps(s, startApp)).quotes ? pageOf(s, t.secret, today()) : null,
    ).catch(() => null);
  };
  const show = (page: NonNullable<Awaited<ReturnType<typeof open>>>, token: string, error: string | null, status: 200 | 400 = 200) =>
    new Response(renderQuotePage(page, { action: `/api/quote/${encodeURIComponent(token)}/answer`, css: "/api/quote-page.css", error }), {
      status,
      headers: HEADERS,
    });

  app.get("/api/quote/:token", async (c) => {
    if (tooMany(c)) return c.text("Too many requests. Try again in a minute.", 429, { "Retry-After": "60" });
    const token = c.req.param("token");
    const page = await open(token);
    return page ? show(page, token, null) : miss(c);
  });

  app.post("/api/quote/:token/answer", async (c) => {
    if (tooMany(c)) return c.text("Too many requests. Try again in a minute.", 429, { "Retry-After": "60" });
    const token = c.req.param("token");
    const t = splitQuoteToken(token);
    if (!t) return miss(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const input = {
      answer: typeof form.answer === "string" ? form.answer : undefined,
      name: typeof form.name === "string" ? form.name : undefined,
      message: typeof form.message === "string" ? form.message : undefined,
    };
    let failed: string | null = null;
    let answered: { quoteId: string; answer: "accepted" | "declined" } | null = null;
    const done = await withCompany(db, t.companyId, async (s) => {
      if (!(await getCompanyApps(s, startApp)).quotes) return false;
      if (!(await pageOf(s, t.secret, today()))) return false;
      try {
        answered = await answerFromLink(s, t.secret, input, today());
      } catch (e) {
        if (!(e instanceof InputError)) throw e;
        failed = e.message;
      }
      return true;
    }).catch(() => false);
    if (!done) return miss(c);
    if (answered)
      await tellQuoteSenders(
        db,
        t.companyId,
        (answered as { quoteId: string }).quoteId,
        (answered as { answer: "accepted" | "declined" }).answer,
      );
    if (failed) {
      const page = await open(token);
      return page ? show(page, token, failed, 400) : miss(c);
    }
    return c.redirect(`/api/quote/${encodeURIComponent(token)}`, 303);
  });
}
