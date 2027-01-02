import { Hono, type Context } from "hono";
import { loadAccess, logSecurity, verifyApiToken, type Access, type Auth, type StartApp } from "@foodcost/auth";
import type { Db, Sealer } from "@foodcost/db";
import { kitchenRoutes } from "./kitchen-routes.ts";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member; apiToken?: { id: string; name: string }; ip?: string | null } };

/**
 * /api/v1: the app's own API for scripts, spreadsheets and other apps, with a
 * personal API token (Authorization: Bearer fct_...). Each request runs with
 * the token owner's current role, so can() decides exactly as in the app; a
 * read token only reads. Backups, keys and security settings stay in the app.
 */

/** Paths a token never reaches: they hold or change keys, passwords or whole-business data. */
export const APP_ONLY =
  /^\/(apps\/licence|team|roles|backups|options|person-settings|open-on|home-layout|looks?|templates?|language|texts|server-settings|backoffice|screens|tills|books|floor|loyalty|quotes|quote-contacts|price-requests|mealplan|food-safety|online|partners|menus|menu-schedules|menu-logo|confirm-password|security-log|api-tokens|import\/(settings|learned|mealie)|nutrition\/(settings|test)|barcodes\/(services|scale-labels)|invoices\/settings|people\/[^/]+\/(documents\/[^/]+\/file|national-number|bank-account|address|private-details)|home|my\/(clock|home|pin|details)|clock\/(pins|rules|my-address)|mail|my\/mail|push|my\/swaps|my\/calendar|swaps|tasks\/(media|library\/[^/]+\/media)|vendor-papers|stock\/orders-email|stock\/orders\/[^/]+\/email)(\/|$)/;

/** Requests per token per minute, and bad-token tries per address per minute. */
export const API_LIMITS = { perToken: 300, badTokensPerAddress: 20, windowMs: 60_000 };

export function apiV1(
  db: Db,
  auth: Auth,
  opts: { sealer?: Sealer | null; baseURL: string; ip: (c: Context) => string | null; now?: () => number; startApp?: StartApp },
) {
  const now = opts.now ?? Date.now;
  const app = new Hono<Env>();
  const counts = new Map<string, { start: number; n: number }>();
  /** Counts one more hit for key; true when it is over the limit for this minute. */
  const over = (key: string, limit: number) => {
    const t = now();
    if (counts.size > 10_000) for (const [k, v] of counts) if (t - v.start >= API_LIMITS.windowMs) counts.delete(k);
    const e = counts.get(key);
    if (!e || t - e.start >= API_LIMITS.windowMs) {
      counts.set(key, { start: t, n: 1 });
      return 1 > limit;
    }
    e.n++;
    return e.n > limit;
  };
  const log = async (kind: string, fields: Omit<Parameters<typeof logSecurity>[1], "kind">) => {
    try {
      await logSecurity(db, { ...fields, kind }, now());
    } catch (e) {
      console.error("security log failed", (e as Error).message);
    }
  };

  // The description needs no token, so tools can read it.
  app.get("/openapi.json", (c) => c.json(openApi(opts.baseURL)));

  app.use(async (c, next) => {
    const ip = opts.ip(c);
    c.set("ip", ip);
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const badKey = `bad:${ip ?? "?"}`;
    const bad = counts.get(badKey);
    if (bad && now() - bad.start < API_LIMITS.windowMs && bad.n >= API_LIMITS.badTokensPerAddress) {
      return c.json({ error: "Too many wrong tokens from this address. Wait a minute." }, 429);
    }
    const who = token ? await verifyApiToken(db, token, now()) : null;
    if (!who) {
      over(badKey, API_LIMITS.badTokensPerAddress);
      const n = counts.get(badKey)!.n;
      if (n === 1 || n === API_LIMITS.badTokensPerAddress)
        await log("api.token_refused", { ip, detail: { prefix: token.slice(0, 10) || null, path: c.req.path } });
      c.header("WWW-Authenticate", 'Bearer realm="foodcost"');
      return c.json(
        {
          error: token
            ? "This API token is not valid: it may have been revoked or expired, or its owner left the business."
            : "Send an API token: Authorization: Bearer fct_… (make one under Account > API tokens).",
        },
        401,
      );
    }
    const path = c.req.path.replace(/^\/api\/v1/, "");
    if (APP_ONLY.test(path)) {
      await log("api.refused", {
        ip,
        userId: who.userId,
        companyId: who.companyId,
        detail: { apiToken: who.tokenName, path, reason: "app only" },
      });
      return c.json({ error: "This can only be done in the app, not with an API token." }, 403);
    }
    if (who.scope === "read" && !["GET", "HEAD"].includes(c.req.method)) {
      return c.json({ error: "This token may only read. Make a token that may also change things." }, 403);
    }
    if (over(`token:${who.tokenId}`, API_LIMITS.perToken)) {
      c.header("Retry-After", "60");
      return c.json(
        { error: `More than ${API_LIMITS.perToken} requests in a minute with this token. Slow down and try again in a minute.` },
        429,
      );
    }
    const access = await loadAccess(db, who.companyId, who.role);
    c.set("member", { userId: who.userId, companyId: who.companyId, role: who.role, access });
    c.set("apiToken", { id: who.tokenId, name: who.tokenName });
    await next();
  });

  app.route("/", kitchenRoutes(db, auth, { sealer: opts.sealer ?? null, startApp: opts.startApp ?? "kitchen" }));
  return app;
}

/* ---------------- OpenAPI description ---------------- */

type Op = [method: string, path: string, summary: string, tag: string];
const OPS: Op[] = [
  ["get", "/ingredients", "Price list: every ingredient, with prices when your role may see them", "Prices"],
  ["post", "/ingredients", "Add an ingredient", "Prices"],
  ["patch", "/ingredients/{id}", "Change an ingredient (a new price is kept in its price history)", "Prices"],
  ["delete", "/ingredients/{id}", "Remove an ingredient", "Prices"],
  ["get", "/ingredients/{id}/price-history", "Price history of one ingredient", "Prices"],
  ["get", "/price-changes", "Price changes in a period, biggest first", "Prices"],
  ["get", "/price-alerts", "Prices that rose by the alert percentage, and the recipes and dishes they affect", "Prices"],
  ["get", "/vendors", "Suppliers", "Prices"],
  ["post", "/vendors", "Add a supplier", "Prices"],
  ["patch", "/vendors/{id}", "Change a supplier", "Prices"],
  ["get", "/vendors/{id}/papers", "Kept papers of a supplier (delivery notes, contracts, price lists)", "Prices"],
  ["post", "/vendors/{id}/papers", "Keep a paper of a supplier (the file as the body; ?kind=&filename=&date=&note=)", "Prices"],
  ["get", "/groups", "Ingredients that are the same product from different suppliers", "Prices"],
  ["post", "/groups", "Say that ingredients are the same product", "Prices"],
  ["get", "/recipes", "Recipes, with cost per serving when your role may see costs", "Recipes"],
  ["get", "/recipes/{id}", "One recipe with lines, steps, allergens, nutrition and costs", "Recipes"],
  ["post", "/recipes", "Add a recipe", "Recipes"],
  ["put", "/recipes/{id}", "Replace a recipe", "Recipes"],
  ["delete", "/recipes/{id}", "Remove a recipe", "Recipes"],
  ["get", "/recipes/{id}/cost-trend", "Cost per serving over time", "Recipes"],
  ["get", "/menu", "Dishes on the menu with prices per channel and food cost", "Menu"],
  ["get", "/menu/{id}", "One dish", "Menu"],
  ["post", "/menu", "Add a dish", "Menu"],
  ["put", "/menu/{id}", "Replace a dish", "Menu"],
  ["delete", "/menu/{id}", "Remove a dish", "Menu"],
  ["get", "/menu/{id}/cost-trend", "A dish's cost over time", "Menu"],
  ["get", "/menu-settings", "Target food cost and VAT", "Menu"],
  ["put", "/menu-settings", "Change target food cost and VAT", "Menu"],
  ["get", "/reports/costs", "Cost report as CSV (?of=recipes|menu&sep=;|,)", "Reports"],
  [
    "get",
    "/reports/suppliers/overview",
    "Per supplier: what was bought, weighted price change, how orders came in (?period=, ?format=csv)",
    "Reports",
  ],
  ["get", "/reports/suppliers/compare", "The same product at two or more suppliers, from groups and invoices (?format=csv)", "Reports"],
  ["get", "/reports/suppliers/prices", "Price changes per supplier in a period (?period=30|90|365|year; ?format=csv)", "Reports"],
  ["get", "/stock", "Stock locations, tracked items and levels", "Stock"],
  ["put", "/stock/count", "Record a stock count", "Stock"],
  ["post", "/stock/used", "Record stock made, sold, thrown away or received (send an id so a retry isn't counted twice)", "Stock"],
  ["post", "/stock/moved", "Move stock from one location to another", "Stock"],
  ["get", "/stock/items/{id}/history", "What happened to one item: counts, deliveries, moves, waste, use", "Stock"],
  ["get", "/stock/waste-reasons", "Reasons offered when stock is thrown away", "Stock"],
  ["post", "/stock/counts", "Record up to 200 counts at once, each with its own id and the time it was counted", "Stock"],
  ["get", "/stock/reports/value", "What the stock is worth per site and location (?format=csv)", "Stock"],
  ["get", "/stock/reports/usage", "Usage between two stocktakes (?from=&to= stocktake ids, default the last two; ?format=csv)", "Stock"],
  ["get", "/stock/reports/waste", "Stock thrown away per reason (?from=&to= dates; ?format=csv)", "Stock"],
  ["get", "/stock/reports/check", "Every stock figure worked out again from its counts and movements, and where they differ", "Stock"],
  ["get", "/stock/orders/suggestions", "What to order now, per supplier, in whole packs", "Stock"],
  [
    "get",
    "/stock/orders/plan-notes",
    "What open production plans take that the suggestions cannot count: ingredients not tracked at the site, kept-ready recipes that are short",
    "Stock",
  ],
  ["get", "/stock/orders", "Orders: drafts, sent ones, and those closed in the last 60 days", "Stock"],
  ["post", "/stock/orders", "Make a draft order for one supplier", "Stock"],
  ["get", "/stock/orders/{id}", "One order (?format=csv for a spreadsheet)", "Stock"],
  ["put", "/stock/orders/{id}", "Change a draft order's lines or note", "Stock"],
  ["post", "/stock/orders/{id}/ordered", "Mark an order as sent", "Stock"],
  ["post", "/stock/orders/{id}/cancel", "Cancel an order nothing came in for", "Stock"],
  ["post", "/stock/orders/{id}/join", "Send a draft together with another site's draft for the same supplier (orderId)", "Stock"],
  ["post", "/stock/orders/{id}/leave", "Take a draft out of the orders it goes out with", "Stock"],
  ["post", "/stock/orders/{id}/receive", "Tick off a delivery: packs per line go into stock (close: true closes the order)", "Stock"],
  ["get", "/stocktakes", "The running stocktake and recent ones", "Stock"],
  ["post", "/stocktakes", "Start a stocktake (or get the one already running)", "Stock"],
  ["get", "/stocktakes/{id}", "A stocktake: progress and differences per item", "Stock"],
  ["post", "/stocktakes/{id}/finish", "Finish a stocktake", "Stock"],
  ["post", "/stocktakes/{id}/cancel", "Cancel a stocktake", "Stock"],
  ["get", "/apps", "Which apps the business uses", "Settings"],
  ["get", "/sites", "The places of the business, with opening hours", "Settings"],
  ["post", "/sites", "Add a site", "Settings"],
  ["patch", "/sites/{id}", "Change a site, or archive it", "Settings"],
  ["get", "/people", "People who work for the business, with positions (and their contract when your role may see HR data)", "People"],
  ["get", "/people/{id}", "One person, with every contract when your role may see HR data", "People"],
  ["post", "/people", "Add a person", "People"],
  ["put", "/people/{id}", "Change a person, or archive them", "People"],
  ["post", "/people/{id}/contracts", "New contract terms from a date (the contract before it ends the day before)", "People"],
  ["put", "/people/{id}/contracts/{contractId}", "Correct a contract", "People"],
  ["delete", "/people/{id}/contracts/{contractId}", "Remove a contract typed by mistake", "People"],
  ["get", "/positions", "Positions a shift needs and a person can do", "People"],
  ["post", "/positions", "Add a position", "People"],
  ["patch", "/positions/{id}", "Rename a position, or archive it", "People"],
  ["get", "/stock/production", "Plans to make a recipe (?site=, ?recipeId=, ?open=1)", "Stock"],
  [
    "post",
    "/stock/production",
    "Plan to make a recipe: servings, day, site and optionally a person (staffId, needs tasks); its ingredients join the suggested orders",
    "Stock",
  ],
  ["put", "/stock/production/{id}", "Change an open plan's day, servings, site or note", "Stock"],
  ["post", "/stock/production/{id}/cancel", "Cancel a plan nobody will make", "Stock"],
  [
    "post",
    "/stock/production/{id}/send",
    "Send the shares of a plan to the other sites (shareId for one): the batch moves out of this site's stock of the recipe into theirs",
    "Stock",
  ],
  [
    "post",
    "/stock/production/{id}/take-back",
    "Take a sent share back (shareId): the same quantity returns from the other site, and the share waits to be sent again",
    "Stock",
  ],
  ["get", "/stock/production-asks", "What sites asked other sites to make for them (site, recipeId, waiting=1)", "Stock"],
  ["post", "/stock/production-asks", "Ask another site to make a batch (recipeId, siteId, fromSiteId, day, servings, note)", "Stock"],
  ["post", "/stock/production-asks/{id}/accept", "Say yes to an ask: it becomes a share of a production plan (day to move it)", "Stock"],
  ["post", "/stock/production-asks/{id}/refuse", "Say no to an ask (note)", "Stock"],
  ["post", "/stock/production-asks/{id}/withdraw", "Take back an ask that was not answered yet", "Stock"],
  [
    "post",
    "/stock/production/{id}/finish",
    "Finish a plan: record: true books the servings as made, otherwise it only closes the plan",
    "Stock",
  ],
  ["get", "/packs", "Other pack sizes of ingredients (?ingredientId=)", "Stock"],
  ["get", "/barcodes", "Barcodes on ingredients", "Stock"],
  ["get", "/barcodes/lookup", "Find the ingredient for a barcode (?code=)", "Stock"],
  ["get", "/invoices", "Imported invoices", "Invoices"],
  ["get", "/invoices/suppliers", "Prices compared between suppliers", "Invoices"],
  ["get", "/history", "Recent saves, newest first", "History"],
  ["post", "/history/{batchId}/undo", "Undo one save", "History"],
  ["post", "/images", "Upload a picture (raw JPEG, PNG, WebP or GIF body with Content-Length)", "Pictures"],
  ["get", "/images/{id}", "A picture", "Pictures"],
];

export function openApi(baseURL: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [method, path, summary, tag] of OPS) {
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    const write = method !== "get";
    (paths[path] ??= {})[method] = {
      summary,
      tags: [tag],
      ...(params.length ? { parameters: params } : {}),
      ...(write && path !== "/images" && !path.endsWith("/undo") && method !== "delete"
        ? { requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } } }
        : {}),
      responses: {
        "200": { description: "Done" },
        "400": {
          description: "Something in the request isn't valid; `error` says what and `field` which input",
          content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
        },
        "401": { description: "No token, or the token is not valid" },
        "403": { description: write ? "Your role can't do this, or the token may only read" : "Your role can't see this" },
        "429": { description: "Too many requests with this token in a minute" },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Foodcost API",
      version: "1",
      description:
        "The app's own API. Make a token under Account > API tokens and send it as `Authorization: Bearer fct_…`. A token can do what its owner's role allows in the business it was made for (a cook's token never sees prices or costs); a read token only reads. Money is in cents. Backups, keys and security settings are only in the app.",
    },
    servers: [{ url: `${baseURL.replace(/\/$/, "")}/api/v1` }],
    security: [{ token: [] }],
    components: {
      securitySchemes: { token: { type: "http", scheme: "bearer", description: "A personal API token (fct_…)" } },
      schemas: {
        Error: { type: "object", properties: { error: { type: "string" }, field: { type: ["string", "null"] } }, required: ["error"] },
      },
    },
    paths,
  };
}
