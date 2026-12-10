import { Hono, type Context } from "hono";
import {
  ApiTokenError,
  can,
  createApiToken,
  memberNames,
  listApiTokens,
  listSecurityEvents,
  revokeApiToken,
  type Auth,
  type SecurityEvent,
} from "@foodcost/auth";
import {
  listBatches,
  listChanges,
  undoBatch,
  UndoRefusedError,
  withCompany,
  type ChangeContext,
  type CompanyScope,
  type Db,
  type Sealer,
} from "@foodcost/db";
import { importRoutes } from "./import-routes.ts";
import { nutritionRoutes } from "./nutrition-routes.ts";
import { barcodeRoutes } from "./barcode-routes.ts";
import { invoiceRoutes } from "./invoice-routes.ts";
import { teamRoutes } from "./team-routes.ts";
import { backupRoutes, type BackupSettings } from "./backup-routes.ts";
import { needPassword, passwordConfirmations, securityLog, type PasswordConfirmations, type SessionVars } from "./session.ts";
import { BackupOpenError, RemoteError } from "@foodcost/backup";
import {
  ConflictError,
  createIngredient,
  deleteIngredient,
  deleteMenuItem,
  deleteRecipe,
  getMenuItem,
  getMenuSettings,
  getRecipe,
  InputError,
  listIngredients,
  listMenuItems,
  listRecipes,
  listVendors,
  saveMenuItem,
  saveRecipe,
  setMenuSettings,
  updateIngredient,
  createVendor,
  updateVendor,
  type IngredientInput,
  type MenuItemInput,
  type MenuSettings,
  type RecipeInput,
  getAlertPercent,
  getCompanyApps,
  setCompanyApps,
  getImage,
  saveImage,
  menuCostTrend,
  menuReport,
  recipeReport,
  toCsv,
  priceAlerts,
  priceChanges,
  priceHistory,
  recipeCostTrend,
  setAlertPercent,
} from "@foodcost/kitchen";
import {
  archiveLocation,
  cancelStocktake,
  createLocation,
  finishStocktake,
  getStock,
  getStocktake,
  itemHistory,
  listStocktakes,
  moveStock,
  openStocktake,
  recordCount,
  recordUsage,
  renameLocation,
  setWasteReasons,
  startStocktake,
  wasteReasons,
  type MoveInput,
  lastTwoStocktakes,
  stockValueReport,
  usageReport,
  usageTable,
  valueTable,
  wasteReport,
  wasteTable,
  cancelOrder,
  createOrder,
  getOrder,
  listOrders,
  markOrdered,
  orderSuggestions,
  orderTable,
  receiveOrder,
  updateOrder,
  type OrderInput,
  stopTracking,
  trackItem,
  updateItem,
  type CountInput,
  type TrackInput,
  type UsageInput,
} from "@foodcost/stock";

type Member = { userId: string; companyId: string; role: string };
type Env = { Variables: { member: Member; apiToken?: { id: string; name: string } } & SessionVars };
type Resource = Parameters<typeof can>[1];

/**
 * Kitchen API: price list and recipes for the signed-in person's active
 * company. Every handler checks the role with can(); a cook's answers never
 * contain prices or costs.
 */
export function kitchenRoutes(
  db: Db,
  auth: Auth,
  opts: { sealer?: Sealer | null; backups?: BackupSettings | null; confirmations?: PasswordConfirmations; baseURL?: string } = {},
) {
  const app = new Hono<Env>();
  const confirmations = opts.confirmations ?? passwordConfirmations(db, auth);
  const security = securityLog(db);
  /** Logs a security event for the signed-in person and their company. */
  const log = (c: Context<Env>, kind: string, detail: SecurityEvent["detail"] = null) => {
    const m = c.get("member");
    const token = c.get("apiToken");
    return security({
      kind,
      userId: m?.userId ?? null,
      companyId: m?.companyId ?? null,
      email: c.get("session")?.email ?? null,
      ip: c.get("ip") ?? null,
      detail: token ? { ...detail, apiToken: token.name } : detail,
    });
  };

  app.use(async (c, next) => {
    // /api/v1 has already found the person from their API token.
    if (c.get("member")) return next();
    const member = await auth.api.getActiveMember({ headers: c.req.raw.headers }).catch(() => null);
    if (!member) {
      const session = await auth.api.getSession({ headers: c.req.raw.headers });
      return session ? c.json({ error: "Choose a company first." }, 409) : c.json({ error: "Sign in first." }, 401);
    }
    c.set("member", { userId: member.userId, companyId: member.organizationId, role: member.role });
    await next();
  });

  const allowed = (c: Context<Env>, resource: Resource, action: string) => can(c.get("member").role, resource as never, action as never);
  const refuse = (c: Context<Env>) => {
    void log(c, "access.refused", { role: c.get("member").role, method: c.req.method, path: c.req.path });
    return c.json({ error: "Your role can't do this. Ask an admin if you need it." }, 403);
  };
  /** Null when the person typed their password in the last 10 minutes; otherwise the answer that asks for it. */
  const passwordAgain = (c: Context<Env>) => (confirmations.recent(c.get("session")) ? null : needPassword(c));

  /** Whether this session typed its password in the last 10 minutes (the app asks before a download). */
  app.get("/confirm-password", (c) => c.json({ recent: confirmations.recent(c.get("session")) }));
  app.post("/confirm-password", async (c) => {
    const session = c.get("session");
    if (!session) return c.json({ error: "Sign in first." }, 401);
    const input = await body<{ password?: unknown }>(c);
    return confirmations.confirm(c, session, typeof input.password === "string" ? input.password : "", c.get("member").companyId);
  });
  /** API tokens: everyone manages their own; owners and admins see and revoke everyone's in the business. */
  app.get("/api-tokens", async (c) => {
    const m = c.get("member");
    const all = allowed(c, "settings", "write");
    return c.json({ tokens: await listApiTokens(db, m.companyId, all ? {} : { userId: m.userId }), seesEveryone: all });
  });
  app.post("/api-tokens", async (c) => {
    // A token keeps working without the password, so making one asks for it again.
    const again = passwordAgain(c);
    if (again) return again;
    const m = c.get("member");
    const input = await body<{ name?: unknown; scope?: unknown; expiresInDays?: unknown }>(c);
    const made = await createApiToken(db, {
      companyId: m.companyId,
      userId: m.userId,
      name: input.name,
      scope: input.scope,
      expiresInDays: input.expiresInDays,
    });
    await log(c, "api_token.created", { token: made.view.name, scope: made.view.scope, prefix: made.view.prefix });
    return c.json({ ...made.view, token: made.token }, 201);
  });
  app.delete("/api-tokens/:id", async (c) => {
    const m = c.get("member");
    const ok = await revokeApiToken(db, m.companyId, c.req.param("id"), allowed(c, "settings", "write") ? {} : { userId: m.userId });
    if (!ok) return c.json({ error: "That token doesn't exist or was already revoked." }, 404);
    await log(c, "api_token.revoked", { id: c.req.param("id") });
    return c.json({ ok: true });
  });

  /** Sign-ins, lock-outs, role changes, restores and refusals: for owners and admins. */
  app.get("/security-log", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const before = Number(c.req.query("before") ?? 0) || undefined;
    return c.json(
      await listSecurityEvents(db, c.get("member").companyId, {
        limit: Number(c.req.query("limit") ?? 100) || 100,
        ...(before ? { before } : {}),
      }),
    );
  });
  const changeContext = (c: Context<Env>): ChangeContext => ({
    userId: c.get("member").userId,
    source: "app",
    batchId: crypto.randomUUID(),
  });
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  async function body<T>(c: Context<Env>): Promise<T> {
    try {
      return (await c.req.json()) as T;
    } catch {
      throw new InputError("The request was not valid JSON.");
    }
  }

  teamRoutes(app, db, auth, opts.baseURL ?? "", {
    allowed,
    refuse,
    body,
    passwordAgain,
    log: (c, kind, detail) => log(c, kind, (detail ?? null) as SecurityEvent["detail"]),
  });

  app.get("/ingredients", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    return c.json(await run(c, (s) => listIngredients(s, { withPrices: allowed(c, "price", "read") })));
  });
  app.post("/ingredients", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<IngredientInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => createIngredient(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/ingredients/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<Partial<IngredientInput>>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateIngredient(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/ingredients/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const ctx = changeContext(c);
    const out = await run(c, (s) => deleteIngredient(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId, archived: out?.archived ?? false });
  });

  // Vendors are price information: cooks never see them.
  app.get("/vendors", async (c) => {
    if (!allowed(c, "price", "read")) return refuse(c);
    return c.json(await run(c, (s) => listVendors(s, { includeArchived: c.req.query("archived") === "1" })));
  });
  app.post("/vendors", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<{ name: string; contact?: string | null; notes?: string | null }>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => createVendor(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/vendors/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<{ name?: string; contact?: string | null; notes?: string | null; archived?: boolean }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateVendor(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });

  app.get("/recipes", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    return c.json(await run(c, (s) => listRecipes(s, { withCosts: allowed(c, "cost", "read") })));
  });
  app.get("/recipes/:id", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const r = await run(c, (s) => getRecipe(s, c.req.param("id"), { withCosts: allowed(c, "cost", "read") }));
    return r ? c.json(r) : c.json({ error: "That recipe doesn't exist." }, 404);
  });
  app.post("/recipes", async (c) => {
    if (!allowed(c, "recipe", "write")) return refuse(c);
    const input = await body<RecipeInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => saveRecipe(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/recipes/:id", async (c) => {
    if (!allowed(c, "recipe", "write")) return refuse(c);
    const input = await body<RecipeInput>(c);
    const ctx = changeContext(c);
    await run(c, (s) => saveRecipe(s, ctx, input, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/recipes/:id", async (c) => {
    if (!allowed(c, "recipe", "delete")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => deleteRecipe(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });

  // Menu items. Prices and costs only for roles that may see them.
  // Read the company before opening the company transaction: SQLite has one connection.
  async function company(c: Context<Env>) {
    const co = await db.kysely
      .selectFrom("companies")
      .select(["country", "prices_include_tax"])
      .where("id", "=", c.get("member").companyId)
      .executeTakeFirstOrThrow();
    return { pricesIncludeTax: co.prices_include_tax === 1, country: co.country };
  }
  app.get("/menu", async (c) => {
    if (!allowed(c, "menu", "read")) return refuse(c);
    const co = await company(c);
    return c.json(
      await run(c, async (s) =>
        listMenuItems(s, { withCosts: allowed(c, "cost", "read"), ...co, settings: await getMenuSettings(s, co.country) }),
      ),
    );
  });
  app.get("/menu/:id", async (c) => {
    if (!allowed(c, "menu", "read")) return refuse(c);
    const co = await company(c);
    const m = await run(c, async (s) =>
      getMenuItem(s, c.req.param("id"), {
        withCosts: allowed(c, "cost", "read"),
        withPrices: allowed(c, "price", "read"),
        ...co,
        settings: await getMenuSettings(s, co.country),
      }),
    );
    return m ? c.json(m) : c.json({ error: "That menu item doesn't exist." }, 404);
  });
  app.post("/menu", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<MenuItemInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => saveMenuItem(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/menu/:id", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<MenuItemInput>(c);
    const ctx = changeContext(c);
    await run(c, (s) => saveMenuItem(s, ctx, input, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/menu/:id", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => deleteMenuItem(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.get("/menu-settings", async (c) => {
    if (!allowed(c, "menu", "read")) return refuse(c);
    const co = await company(c);
    return c.json(await run(c, async (s) => ({ ...(await getMenuSettings(s, co.country)), pricesIncludeTax: co.pricesIncludeTax })));
  });
  app.put("/menu-settings", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<MenuSettings>(c);
    return c.json(await run(c, (s) => setMenuSettings(s, input)));
  });

  // Stock: counting is for cooks too (stock count); setting up locations and items needs stock setup.
  app.get("/stock", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => getStock(s, { siteId: c.req.query("site") ?? null, withValue: allowed(c, "cost", "read") })));
  });
  app.post("/stock/locations", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ name: string; siteId?: string }>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => createLocation(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/stock/locations/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ name: string }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => renameLocation(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/stock/locations/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => archiveLocation(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.post("/stock/items", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<TrackInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => trackItem(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.patch("/stock/items/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{
      minQty?: number | null;
      parQty?: number | null;
      step?: number;
      packName?: string | null;
      packSize?: number | null;
      locationIds?: string[];
    }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateItem(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/stock/items/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => stopTracking(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  /** A count as sent by a phone; `at` only for counts made without signal and sent later (at most a week back). */
  type CountBody = Pick<CountInput, "itemId" | "locationId" | "qty" | "packs" | "at" | "stocktakeId" | "eventId">;
  const countInput = (c: Context<Env>, b: CountBody): CountInput => {
    const now = Date.now();
    if (b.at != null && (!Number.isFinite(b.at) || b.at < now - 7 * 86_400_000))
      throw new InputError("This count is more than a week old, so it wasn't added. Count again.", "at");
    return {
      itemId: String(b.itemId ?? ""),
      locationId: String(b.locationId ?? ""),
      qty: b.qty,
      packs: b.packs ?? null,
      at: b.at ?? undefined,
      stocktakeId: b.stocktakeId ?? null,
      eventId: b.eventId ?? null,
      userId: c.get("member").userId,
    };
  };
  app.put("/stock/count", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = countInput(c, await body<CountBody>(c));
    return c.json(await run(c, (s) => recordCount(s, input)));
  });
  // Counts kept on a phone while it had no signal, sent together. Each is saved on its own, so one
  // that can't be saved (an item no longer kept) doesn't hold up the others; each says how it went.
  app.post("/stock/counts", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ counts?: CountBody[] }>(c);
    if (!Array.isArray(input.counts) || input.counts.length > 200) throw new InputError("Send up to 200 counts at a time.", "counts");
    const results = [];
    for (const b of input.counts) {
      try {
        const r = await run(c, (s) => recordCount(s, countInput(c, b)));
        results.push({ eventId: b.eventId ?? null, ok: true as const, ...r });
      } catch (e) {
        if (!(e instanceof InputError)) throw e;
        results.push({ eventId: b.eventId ?? null, ok: false as const, error: e.message });
      }
    }
    return c.json({ results });
  });

  // Stocktakes: whoever counts can start, count and finish one; cancelling needs stock setup.
  // The value of the stock (and of the differences) only for roles that see costs.
  app.get("/stocktakes", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    const siteId = c.req.query("site") ?? null;
    return c.json(await run(c, async (s) => ({ open: await openStocktake(s, { siteId }), recent: await listStocktakes(s, { siteId }) })));
  });
  app.post("/stocktakes", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ siteId?: string | null; note?: string | null }>(c);
    const r = await run(c, (s) =>
      startStocktake(s, { siteId: input.siteId ?? null, note: input.note ?? null, userId: c.get("member").userId }),
    );
    return c.json(r, r.alreadyOpen ? 200 : 201);
  });
  app.get("/stocktakes/:id", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => getStocktake(s, c.req.param("id"), { withValue: allowed(c, "cost", "read") })));
  });
  app.post("/stocktakes/:id/finish", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await finishStocktake(s, { id, userId: c.get("member").userId });
        return getStocktake(s, id, { withValue: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stocktakes/:id/cancel", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    await run(c, (s) => cancelStocktake(s, { id: c.req.param("id"), userId: c.get("member").userId }));
    return c.json({ ok: true });
  });

  // Which apps this business uses (the inventory app can be turned off). Everyone may read it.
  app.get("/apps", async (c) => c.json(await run(c, (s) => getCompanyApps(s))));
  app.put("/apps", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => setCompanyApps(s, input)));
  });
  // Made or thrown away: whoever counts stock (cooks too). Sold by hand: stock setup (tills will send sales themselves).
  app.post("/stock/used", async (c) => {
    const input = await body<Omit<UsageInput, "userId" | "deviceId" | "training" | "at">>(c);
    if (!allowed(c, "stock", input.kind === "sold" ? "setup" : "count")) return refuse(c);
    const { kind, recipeId, menuItemId, ingredientId, qty, unit, siteId, locationId, channel, note, eventId, reason } = input;
    return c.json(
      await run(c, (s) =>
        recordUsage(s, {
          kind,
          recipeId,
          menuItemId,
          ingredientId,
          qty,
          unit,
          siteId,
          locationId,
          channel,
          note,
          eventId,
          reason,
          userId: c.get("member").userId,
        }),
      ),
      201,
    );
  });
  // Moving stock between locations: whoever counts stock.
  app.post("/stock/moved", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const b = await body<Omit<MoveInput, "userId" | "deviceId">>(c);
    return c.json(
      await run(c, (s) =>
        moveStock(s, {
          itemId: b.itemId,
          fromLocationId: b.fromLocationId,
          toLocationId: b.toLocationId,
          qty: b.qty,
          unit: b.unit ?? null,
          note: b.note ?? null,
          eventId: b.eventId ?? null,
          userId: c.get("member").userId,
        }),
      ),
      201,
    );
  });
  /** What happened to one item: amounts only, so cooks see it too. Names of the people come from their accounts. */
  app.get("/stock/items/:id/history", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    const entries = await run(c, (s) => itemHistory(s, c.req.param("id"), { limit: Number(c.req.query("limit") ?? 50) || 50 }));
    const ids = [...new Set(entries.map((e) => e.userId).filter((x): x is string => !!x))];
    // Only people who are members of this company are named.
    const names = await memberNames(db, c.get("member").companyId, ids);
    return c.json(entries.map((e) => ({ ...e, by: e.userId ? (names.get(e.userId) ?? null) : null })));
  });
  app.get("/stock/waste-reasons", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, wasteReasons));
  });
  app.put("/stock/waste-reasons", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ reasons?: unknown }>(c);
    return c.json(await run(c, (s) => setWasteReasons(s, input.reasons)));
  });

  // Stock numbers (value, usage between two stocktakes, waste by reason): roles that see costs and reports.
  // JSON, or a CSV download with ?format=csv (&sep=semicolon for a decimal comma).
  const numbers = (c: Context<Env>) => allowed(c, "report", "read") && allowed(c, "cost", "read") && allowed(c, "stock", "read");
  const csvOr = (c: Context<Env>, data: object, table: Parameters<typeof toCsv>[0], name: string) => {
    if (c.req.query("format") !== "csv") return c.json(data);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
    return c.body(toCsv(table, c.req.query("sep") === "semicolon"));
  };
  app.get("/stock/reports/value", async (c) => {
    if (!numbers(c)) return refuse(c);
    const v = await run(c, stockValueReport);
    return csvOr(c, v, valueTable(v), "stock-value");
  });
  app.get("/stock/reports/usage", async (c) => {
    if (!numbers(c)) return refuse(c);
    const u = await run(c, async (s) => {
      let ids: [string, string] | null = c.req.query("from") && c.req.query("to") ? [c.req.query("from")!, c.req.query("to")!] : null;
      ids ??= await lastTwoStocktakes(s, { siteId: c.req.query("site") ?? null });
      if (!ids) throw new InputError("Finish two stocktakes at this site first: usage is worked out between two of them.", "from");
      return usageReport(s, { fromId: ids[0], toId: ids[1] });
    });
    return csvOr(c, u, usageTable(u), "stock-usage");
  });
  app.get("/stock/reports/waste", async (c) => {
    if (!numbers(c)) return refuse(c);
    const w = await run(c, (s) =>
      wasteReport(s, { siteId: c.req.query("site") ?? null, from: c.req.query("from") ?? "", to: c.req.query("to") ?? "" }),
    );
    return csvOr(c, w, wasteTable(w), "stock-waste");
  });

  // Ordering: managers and up make and send orders; whoever counts stock ticks off a delivery.
  // Prices only for roles that see costs. A CSV of one order with ?format=csv.
  app.get("/stock/orders/suggestions", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(
      await run(c, (s) => orderSuggestions(s, { siteId: c.req.query("site") ?? null, withPrices: allowed(c, "cost", "read") })),
    );
  });
  app.get("/stock/orders", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => listOrders(s, { siteId: c.req.query("site") ?? null, withPrices: allowed(c, "cost", "read") })));
  });
  app.get("/stock/orders/:id", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    const o = await run(c, (s) => getOrder(s, c.req.param("id"), { withPrices: allowed(c, "cost", "read") }));
    const name = `order-${
      (o.vendorName || "supplier")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "supplier"
    }`;
    return csvOr(c, o, orderTable(o), name);
  });
  app.post("/stock/orders", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const b = await body<OrderInput>(c);
    const id = await run(c, (s) =>
      createOrder(s, {
        siteId: b.siteId ?? null,
        vendorId: b.vendorId ?? null,
        note: b.note ?? null,
        lines: b.lines,
        userId: c.get("member").userId,
      }),
    );
    return c.json(await run(c, (s) => getOrder(s, id, { withPrices: allowed(c, "cost", "read") })), 201);
  });
  app.put("/stock/orders/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const b = await body<{ note?: string | null; lines?: OrderInput["lines"] }>(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await updateOrder(s, id, {
          ...("note" in b ? { note: b.note ?? null } : {}),
          ...(b.lines !== undefined ? { lines: b.lines } : {}),
        });
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/ordered", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await markOrdered(s, id, { userId: c.get("member").userId, via: "manual" });
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/cancel", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await cancelOrder(s, id, { userId: c.get("member").userId });
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/receive", async (c) => {
    const b = await body<{ lines?: { lineId: string; packs: number }[]; close?: boolean; receiptId?: string | null }>(c);
    // Closing an order with part of it missing is a manager's call; ticking off what came in is not.
    if (!allowed(c, "stock", b.close ? "setup" : "count")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        receiveOrder(s, c.req.param("id"), {
          lines: b.lines ?? [],
          close: b.close === true,
          receiptId: b.receiptId ?? null,
          userId: c.get("member").userId,
          withPrices: allowed(c, "cost", "read"),
        }),
      ),
    );
  });

  importRoutes(app, db, opts.sealer ?? null, { allowed, refuse, body });
  nutritionRoutes(app, db, opts.sealer ?? null, { allowed, refuse, body });
  barcodeRoutes(app, db, opts.sealer ?? null, { allowed, refuse, body, changeContext });
  invoiceRoutes(app, db, opts.sealer ?? null, { allowed, refuse, body, changeContext, company });
  if (opts.backups)
    backupRoutes(app, db, opts.sealer ?? null, opts.backups, { allowed, refuse, body, changeContext, company, passwordAgain, log });

  // Price history and cost trends: never for cooks (price read / cost read).
  const days = (c: Context<Env>, fallback: number) => (c.req.query("days") ? Number(c.req.query("days")) : fallback);
  app.get("/ingredients/:id/price-history", async (c) => {
    if (!allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => priceHistory(s, c.req.param("id"))));
  });
  app.get("/price-changes", async (c) => {
    if (!allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    const min = c.req.query("minPercent");
    return c.json(await run(c, (s) => priceChanges(s, { days: days(c, 30), minPercent: min ? Number(min) : null })));
  });
  app.get("/price-alerts", async (c) => {
    if (!allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    return c.json({ ...(await run(c, (s) => priceAlerts(s))), editable: allowed(c, "settings", "write") });
  });
  app.put("/price-alerts/threshold", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ percent: number }>(c);
    return c.json({ thresholdPercent: await run(c, (s) => setAlertPercent(s, input.percent)) });
  });
  app.get("/price-alerts/threshold", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json({ thresholdPercent: await run(c, getAlertPercent) });
  });
  app.get("/recipes/:id/cost-trend", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => recipeCostTrend(s, c.req.param("id"), { days: days(c, 180) })));
  });
  app.get("/menu/:id/cost-trend", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => menuCostTrend(s, c.req.param("id"), { days: days(c, 180) })));
  });

  // Pictures: the body is the image itself (the phone shrinks it first).
  app.post("/images", async (c) => {
    if (!allowed(c, "recipe", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const id = await run(c, (s) => saveImage(s, bytes, { userId: c.get("member").userId }));
    return c.json({ id }, 201);
  });
  app.get("/images/:id", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const img = await run(c, (s) => getImage(s, c.req.param("id")));
    if (!img) return c.json({ error: "That picture doesn't exist." }, 404);
    // Only picture types are served as such; anything else (an old or damaged row) is a plain download.
    const safe = ["image/jpeg", "image/png", "image/webp"].includes(img.mime);
    c.header("Content-Type", safe ? img.mime : "application/octet-stream");
    if (!safe) c.header("Content-Disposition", "attachment");
    c.header("Cache-Control", "private, max-age=31536000, immutable");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(img.data as Uint8Array<ArrayBuffer>);
  });

  // Cost reports, as JSON or as a CSV download (?format=csv, &sep=semicolon for a decimal comma).
  app.get("/reports/costs", async (c) => {
    const of = c.req.query("of") === "menu" ? "menu" : "recipes";
    if (
      !allowed(c, "cost", "read") ||
      (of === "menu" ? !allowed(c, "menu", "read") || !allowed(c, "price", "read") : !allowed(c, "recipe", "read"))
    )
      return refuse(c);
    const co = of === "menu" ? await company(c) : null;
    const report = await run(c, async (s) =>
      co ? menuReport(s, { pricesIncludeTax: co.pricesIncludeTax, settings: await getMenuSettings(s, co.country) }) : recipeReport(s),
    );
    if (c.req.query("format") !== "csv") return c.json(report);
    const day = new Date().toISOString().slice(0, 10);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${of === "menu" ? "menu" : "recipe"}-costs-${day}.csv"`);
    return c.body(toCsv(report, c.req.query("sep") === "semicolon"));
  });

  app.get("/history", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => listChanges(s, { limit: Number(c.req.query("limit") ?? 50) || 50 })));
  });
  /** One line per save, with the name of who saved it (members of this company only). */
  app.get("/history/saves", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    const saves = await run(c, (s) => listBatches(s, { limit: Number(c.req.query("limit") ?? 50) || 50 }));
    const names = await memberNames(db, c.get("member").companyId, [
      ...new Set(saves.map((b) => b.userId).filter((x): x is string => !!x)),
    ]);
    return c.json(saves.map((b) => ({ ...b, by: b.userId ? (names.get(b.userId) ?? null) : null })));
  });
  // Undo puts rows back as they were, so it needs the right for every kind of row in the save:
  // a restore also brings back staff and contracts (HR) and sites.
  const UNDO_NEEDS: Record<string, [Resource, string]> = {
    staff: ["hr", "write"],
    employment_contracts: ["hr", "write"],
    sites: ["settings", "write"],
    stations: ["settings", "write"],
    devices: ["device", "write"],
  };
  app.post("/history/:batchId/undo", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const entities = await run(c, (s) =>
      s.selectFrom("changes").select("entity").distinct().where("batch_id", "=", c.req.param("batchId")).execute(),
    );
    if (entities.some(({ entity }) => UNDO_NEEDS[entity] && !allowed(c, ...UNDO_NEEDS[entity]))) {
      await log(c, "undo.refused", { batchId: c.req.param("batchId"), entities: entities.map((e) => e.entity) });
      return c.json(
        { error: "This save also changed staff or business settings, which your role can't change. Ask an owner or admin to undo it." },
        403,
      );
    }
    const ctx = changeContext(c);
    await run(c, (s) => undoBatch(s, ctx, c.req.param("batchId")));
    return c.json({ batchId: ctx.batchId });
  });

  app.onError((err, c) => {
    if (err instanceof BackupOpenError)
      return c.json({ error: err.message, field: err.field ?? null, needsPassphrase: err.needsPassphrase }, 422);
    if (err instanceof RemoteError) return c.json({ error: err.message }, 502);
    if (err instanceof ConflictError) return c.json({ error: err.message, field: err.field ?? null }, 409);
    if (err instanceof ApiTokenError) return c.json({ error: err.message, field: err.field }, 400);
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field ?? null }, 400);
    if (err instanceof UndoRefusedError) return c.json({ error: err.message }, 409);
    throw err;
  });
  return app;
}
