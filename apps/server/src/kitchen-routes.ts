import type { KeyObject } from "node:crypto";
import type { Mailer } from "@foodcost/mail";
import type { Pusher } from "@foodcost/push";
import { Hono, type Context } from "hono";
import { routePath } from "hono/route";
import {
  ApiTokenError,
  defaultProductName,
  getCompanyApps,
  loadAccess,
  type Auth,
  type SecurityEvent,
  type StartApp,
} from "@foodcost/auth";
import {
  ConflictError,
  InputError,
  UndoRefusedError,
  withCompany,
  type ChangeContext,
  type CompanyScope,
  type Db,
  type Sealer,
} from "@foodcost/db";
import { BackupOpenError, RemoteError } from "@foodcost/backup";
import { backofficeRoutes } from "./backoffice-routes.ts";
import { accountRoutes } from "./account-routes.ts";
import { allergenRoutes } from "./allergen-routes.ts";
import { appRoutes } from "./app-routes.ts";
import { backupRoutes, type BackupSettings } from "./backup-routes.ts";
import { barcodeRoutes } from "./barcode-routes.ts";
import { historyRoutes } from "./history-routes.ts";
import { importRoutes } from "./import-routes.ts";
import { invoiceRoutes } from "./invoice-routes.ts";
import { menuRoutes } from "./menu-routes.ts";
import { menuVersionRoutes } from "./menu-version-routes.ts";
import { floorRoutes } from "./floor-routes.ts";
import { rentalRoutes } from "./rental-routes.ts";
import { rentalInvoiceRoutes } from "./rental-invoice-routes.ts";
import { quoteRoutes } from "./quote-routes.ts";
import { loyaltyRoutes } from "./loyalty-routes.ts";
import { loyaltyMailingRoutes } from "./loyalty-mailing-routes.ts";
import { quoteWorkRoutes } from "./quote-work-routes.ts";
import { quoteInvoiceRoutes } from "./quote-invoice-routes.ts";
import { onlineRoutes } from "./online-routes.ts";
import { partnerRoutes } from "./partner-routes.ts";
import { priceRequestRoutes } from "./price-request-routes.ts";
import { priceRequestOrderRoutes } from "./price-request-order-routes.ts";
import { priceRequestReadRoutes } from "./price-request-read-routes.ts";
import { priceRequestUseRoutes } from "./price-request-use-routes.ts";
import { stationRoutes } from "./station-routes.ts";
import { tillRoutes } from "./till-routes.ts";
import { sayOf } from "./say.ts";
import { homeLayoutRoutes } from "./home-layout-routes.ts";
import { lookRoutes } from "./look-routes.ts";
import { templateRoutes } from "./template-routes.ts";
import { languageRoutes } from "./language-routes.ts";
import { textRoutes } from "./text-routes.ts";
import { homeRoutes } from "./home-routes.ts";
import { kitchenOrderRoutes } from "./kitchen-order-routes.ts";
import { orderHistoryRoutes } from "./order-history-routes.ts";
import { nutritionRoutes } from "./nutrition-routes.ts";
import { orderRoutes } from "./order-routes.ts";
import { productionRoutes } from "./production-routes.ts";
import { packRoutes } from "./pack-routes.ts";
import { priceRoutes } from "./price-routes.ts";
import { recipeRoutes } from "./recipe-routes.ts";
import { cookbookRoutes } from "./cookbook-routes.ts";
import { mealPlanRoutes } from "./mealplan-routes.ts";
import { foodSafetyRoutes } from "./food-safety-routes.ts";
import { mealPlanWorkRoutes } from "./mealplan-work-routes.ts";
import { mealPlanListRoutes } from "./mealplan-list-routes.ts";
import { mealPlanShoppingRoutes } from "./mealplan-shopping-routes.ts";
import { reportRoutes } from "./report-routes.ts";
import { supplierRoutes } from "./supplier-routes.ts";
import type { Env, Kit, Resource } from "./route-kit.ts";
import { checkShape, shapeFor } from "./schemas.ts";
import { optionRoutes } from "./option-routes.ts";
import { personRoutes } from "./person-routes.ts";
import { peopleRoutes } from "./people-routes.ts";
import { rosterRoutes } from "./roster-routes.ts";
import { leaveRoutes } from "./leave-routes.ts";
import { clockRoutes } from "./clock-routes.ts";
import { slideRoutes } from "./slide-routes.ts";
import { menuBuildRoutes } from "./menu-build-routes.ts";
import type { BlockList } from "node:net";
import { mailRoutes } from "./mail-routes.ts";
import { pushRoutes } from "./push-routes.ts";
import { swapRoutes } from "./swap-routes.ts";
import { announcementRoutes } from "./announcement-routes.ts";
import { billRoutes } from "./bill-routes.ts";
import { bankRoutes } from "./bank-routes.ts";
import { vatRoutes } from "./vat-routes.ts";
import { wageRoutes } from "./wage-routes.ts";
import { yearRoutes } from "./year-routes.ts";
import { figuresRoutes } from "./figures-routes.ts";
import { saleInvoiceRoutes } from "./sale-invoice-routes.ts";
import { salesRoutes } from "./sales-routes.ts";
import { booksRoutes } from "./books-routes.ts";
import { myRoutes } from "./my-routes.ts";
import { taskRecipeRoutes } from "./task-recipe-routes.ts";
import { taskRoutes } from "./task-routes.ts";
import { checkRoutes } from "./check-routes.ts";
import { documentRoutes } from "./document-routes.ts";
import { myDetailsRoutes } from "./my-details-routes.ts";
import { needPassword, passwordConfirmations, securityLog, type PasswordConfirmations } from "./session.ts";
import { serverRoutes, type ServerSettings } from "./server-routes.ts";
import { screensRoutes } from "./screens-routes.ts";
import { siteRoutes } from "./site-routes.ts";
import { stockRoutes } from "./stock-routes.ts";
import { roleRoutes } from "./role-routes.ts";
import { teamRoutes } from "./team-routes.ts";
import { trendRoutes } from "./trend-routes.ts";

/**
 * The API of every app (the name is from when food costing was the only one): price list, recipes, menu
 * and stock, and people, positions and sites for shift planning, for the signed-in person's active
 * company. Every handler checks the role with can(); a cook's answers never
 * contain prices or costs. This file holds what all routes share (who is asking,
 * the helpers in `kit`, error answers); the routes themselves are one file per area.
 */
export function kitchenRoutes(
  db: Db,
  auth: Auth,
  opts: {
    sealer?: Sealer | null;
    backups?: BackupSettings | null;
    confirmations?: PasswordConfirmations;
    baseURL?: string;
    /** Months a business keeps its saves when it has not chosen (HISTORY_KEEP_MONTHS); 0 keeps everything. */
    historyKeepMonths?: number;
    /** What the install is for (START_APP): the apps a business uses when it has not chosen. */
    startApp?: StartApp;
    /** The public key that checks licence codes of the template editor (TEMPLATES_LICENCE_PUBLIC_KEY); null or missing = no code asked. */
    templatesLicenceKey?: KeyObject | null;
    /** The server's own settings, for the settings screen; without it that screen's routes don't exist. */
    serverSettings?: ServerSettings;
    productName?: string;
    /** Sends mail (SMTP_*); null or missing when no mail host is set. */
    mailer?: Mailer | null;
    /** Sends web push; null or missing when the install has no https address. */
    pusher?: Pusher | null;
    /** TRUSTED_PROXIES, so a place rule by address can tell whether the visitor's address is known. */
    trustedProxies?: BlockList | null;
  } = {},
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
    const access = await loadAccess(db, member.organizationId, member.role);
    c.set("member", { userId: member.userId, companyId: member.organizationId, role: member.role, access });
    await next();
  });

  const allowed = (c: Context<Env>, resource: Resource, action: string) => c.get("member").access.has(resource, action);
  const refuse = (c: Context<Env>) => {
    void log(c, "access.refused", { role: c.get("member").role, method: c.req.method, path: c.req.path });
    return c.json({ error: "Your role can't do this. Ask an admin if you need it." }, 403);
  };
  /** Null when the person typed their password in the last 10 minutes; otherwise the answer that asks for it. */
  const passwordAgain = (c: Context<Env>) => (confirmations.recent(c.get("session")) ? null : needPassword(c));

  const changeContext = (c: Context<Env>): ChangeContext => ({
    userId: c.get("member").userId,
    source: "app",
    batchId: crypto.randomUUID(),
  });
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  /** Reads the JSON body and checks it against the route's shape in `schemas.ts` before anything uses it. */
  async function body<T>(c: Context<Env>): Promise<T> {
    const shape = shapeFor(c.req.method, routePath(c));
    // A programming mistake, caught by test/bodies.test.ts: every route that reads a body names its shape.
    if (!shape) throw new Error(`No body shape for ${c.req.method} ${routePath(c)} in schemas.ts`);
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new InputError("The request was not valid JSON.");
    }
    return checkShape<T>(shape, raw);
  }

  // Read the company before opening the company transaction: SQLite has one connection.
  async function company(c: Context<Env>) {
    const co = await db.kysely
      .selectFrom("companies")
      .select(["country", "prices_include_tax"])
      .where("id", "=", c.get("member").companyId)
      .executeTakeFirstOrThrow();
    return { pricesIncludeTax: co.prices_include_tax === 1, country: co.country };
  }
  const kit: Kit = {
    db,
    confirmations,
    allowed,
    refuse,
    passwordAgain,
    changeContext,
    run,
    body,
    log,
    company,
    productName: opts.productName ?? defaultProductName(opts.startApp),
    mailer: opts.mailer ?? null,
    pusher: opts.pusher ?? null,
    baseURL: opts.baseURL ?? "",
  };

  // First: the gate that closes the routes of an app that is switched off.
  backofficeRoutes(app, kit);
  appRoutes(app, kit, opts.startApp ?? "kitchen", { publicKey: opts.templatesLicenceKey ?? null });
  accountRoutes(app, kit);
  siteRoutes(app, kit);
  screensRoutes(app, kit);
  slideRoutes(app, kit);
  menuBuildRoutes(app, kit);
  // Before the people routes: `/people/details-status` must not be read as a person's id.
  myDetailsRoutes(app, kit, opts.sealer ?? null);
  peopleRoutes(app, kit);
  rosterRoutes(app, kit);
  leaveRoutes(app, kit);
  myRoutes(app, kit);
  clockRoutes(app, kit, opts.startApp ?? "kitchen", opts.trustedProxies ?? null);
  mailRoutes(app, kit);
  pushRoutes(app, kit, opts.startApp ?? "kitchen");
  swapRoutes(app, kit);
  announcementRoutes(app, kit);
  booksRoutes(app, kit);
  billRoutes(app, kit, opts.sealer ?? null);
  salesRoutes(app, kit);
  saleInvoiceRoutes(app, kit);
  bankRoutes(app, kit);
  vatRoutes(app, kit);
  wageRoutes(app, kit);
  yearRoutes(app, kit);
  figuresRoutes(app, kit);
  taskRoutes(app, kit);
  taskRecipeRoutes(app, kit, opts.startApp ?? "kitchen");
  checkRoutes(app, kit, opts.sealer ?? null);
  documentRoutes(app, kit, opts.sealer ?? null);
  serverRoutes(app, kit, opts.serverSettings);
  roleRoutes(app, kit);
  teamRoutes(
    app,
    db,
    auth,
    opts.baseURL ?? "",
    {
      allowed,
      refuse,
      body,
      passwordAgain,
      log: (c, kind, detail) => log(c, kind, (detail ?? null) as SecurityEvent["detail"]),
    },
    { mailer: kit.mailer, productName: kit.productName, startApp: opts.startApp },
  );

  priceRoutes(app, kit);

  recipeRoutes(app, kit);
  cookbookRoutes(app, kit);
  mealPlanRoutes(app, kit);
  foodSafetyRoutes(app, kit);
  mealPlanWorkRoutes(app, kit);
  mealPlanShoppingRoutes(app, kit);
  mealPlanListRoutes(app, kit);
  partnerRoutes(app, kit, opts.sealer ?? null);

  menuRoutes(app, kit);
  stationRoutes(app, kit);
  floorRoutes(app, kit, opts.sealer ?? null);
  rentalRoutes(app, kit, opts.sealer ?? null);
  rentalInvoiceRoutes(app, kit, opts.sealer ?? null);
  quoteRoutes(app, kit);
  loyaltyRoutes(app, kit, opts.sealer ?? null);
  loyaltyMailingRoutes(app, kit, opts.sealer ?? null);
  quoteWorkRoutes(app, kit);
  quoteInvoiceRoutes(app, kit);
  onlineRoutes(app, kit);
  priceRequestRoutes(app, kit);
  priceRequestOrderRoutes(app, kit);
  priceRequestReadRoutes(app, kit, opts.sealer ?? null);
  priceRequestUseRoutes(app, kit);
  menuVersionRoutes(app, kit);
  tillRoutes(app, kit);

  stockRoutes(app, kit, opts.startApp ?? "kitchen");
  // Before the history routes: "/orders/menu" and "/orders/open" are fixed paths, not an order's id.
  kitchenOrderRoutes(app, kit);
  orderHistoryRoutes(app, kit);
  homeRoutes(app, kit, opts.startApp ?? "kitchen");
  homeLayoutRoutes(app, kit);
  lookRoutes(app, kit);
  templateRoutes(app, kit, opts.startApp ?? "kitchen");
  languageRoutes(app, kit);
  textRoutes(app, kit);

  orderRoutes(app, kit);
  productionRoutes(app, kit, opts.startApp ?? "kitchen");
  packRoutes(app, kit);

  importRoutes(app, db, opts.sealer ?? null, {
    allowed,
    refuse,
    body,
    log: (c, kind, detail) => log(c, kind, (detail ?? null) as SecurityEvent["detail"]),
  });
  nutritionRoutes(app, db, opts.sealer ?? null, { allowed, refuse, body });
  barcodeRoutes(app, db, opts.sealer ?? null, { allowed, refuse, body, changeContext });
  invoiceRoutes(app, db, opts.sealer ?? null, {
    allowed,
    refuse,
    body,
    changeContext,
    company,
    stockOn: async (c) => (await run(c, (s) => getCompanyApps(s, opts.startApp ?? "kitchen"))).stock,
  });
  if (opts.backups)
    backupRoutes(app, db, opts.sealer ?? null, opts.backups, { allowed, refuse, body, changeContext, company, passwordAgain, log });

  trendRoutes(app, kit);

  reportRoutes(app, kit);
  supplierRoutes(app, kit);

  historyRoutes(app, kit);

  optionRoutes(app, kit, { historyKeepMonths: opts.historyKeepMonths ?? 12 });

  personRoutes(app, kit);

  allergenRoutes(app, kit);

  app.onError((err, c) => {
    if (err instanceof BackupOpenError)
      return c.json({ error: err.message, field: err.field ?? null, needsPassphrase: err.needsPassphrase }, 422);
    if (err instanceof RemoteError) return c.json({ error: err.message }, 502);
    if (err instanceof ConflictError) return c.json({ error: err.message, field: err.field ?? null, ...sayOf(err) }, 409);
    if (err instanceof ApiTokenError) return c.json({ error: err.message, field: err.field }, 400);
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field ?? null, ...sayOf(err) }, 400);
    if (err instanceof UndoRefusedError) return c.json({ error: err.message }, 409);
    throw err;
  });
  return app;
}
