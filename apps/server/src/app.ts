import type { KeyObject } from "node:crypto";
import type { Mailer } from "@foodcost/mail";
import type { Pusher } from "@foodcost/push";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import {
  accountExists,
  acceptedInvitationIds,
  defaultProductName,
  getCompanyApps,
  getLook,
  getLookFor,
  getTemplate,
  invitationInfo,
  loadAccess,
  mayCreateCompany,
  verifyDeviceToken,
  type Auth,
  type DeviceIdentity,
  type StartApp,
} from "@foodcost/auth";
import { withCompany, type Db, type Sealer } from "@foodcost/db";
import { linkInvitedLogin, linkLoginByEmail } from "@foodcost/staff";
import { INVOICE_MAX_BYTES, PHOTOS_REQUEST_MAX } from "@foodcost/importer";
import { getNumberFormat, IMAGE_MAX_BYTES } from "@foodcost/kitchen";
import { LOGO_MAX_BYTES, PDF_MAX_BYTES } from "@foodcost/media";
import { ARIA_STYLE_HASHES } from "./aria-styles.ts";
import { kitchenRoutes } from "./kitchen-routes.ts";
import type { ServerSettings } from "./server-routes.ts";
import { apiV1 } from "./api-v1.ts";
import type { BackupSettings } from "./backup-routes.ts";
import { BACKUP_UPLOAD_MAX } from "@foodcost/backup";
import { calendarOf, MAX_FILE_BYTES, splitToken } from "@foodcost/roster";
import { staticFiles } from "./static.ts";
import { screenRoutes } from "./screen-routes.ts";
import { tillV1Routes } from "./till-v1-routes.ts";
import { screenMenuRoutes } from "./screen-menu-routes.ts";
import { screenBoardRoutes } from "./screen-board-routes.ts";
import { screenOrdersRoutes } from "./screen-orders-routes.ts";
import { screenRecipeRoutes } from "./screen-recipe-routes.ts";
import { clientIp, proxyWatcher, withClientIp } from "./client-ip.ts";
import { loyaltyPageRoutes } from "./loyalty-page-routes.ts";
import { onlinePageRoutes } from "./online-page-routes.ts";
import type { PartnerPost } from "@foodcost/partners";
import { partnerCallRoutes } from "./partner-call-routes.ts";
import { partnerSandboxRoutes } from "./partner-sandbox-routes.ts";
import { quotePageRoutes } from "./quote-page-routes.ts";
import type { AppVersion } from "./version.ts";
import { passwordConfirmations, securityLog, sessionGuard, type SessionVars } from "./session.ts";
import type { BlockList } from "node:net";

export interface AppDeps {
  db: Db;
  auth: Auth;
  /** Public address, e.g. https://foodcost.example.com. Used for CSRF and HSTS. */
  baseURL: string;
  log?: (message: string, detail?: unknown) => void;
  /** Folder with the built phone app (apps/web/dist). Left out, only the API is served. */
  webRoot?: string;
  /** Folder with the built inventory app (apps/inventory/dist), served under /inventory/. */
  inventoryRoot?: string;
  /** Folder with the built shift planning app (apps/shifts/dist), served under /shifts/. */
  shiftsRoot?: string;
  /** Folder with the built rental app (apps/rentout/dist), served under /rent/ (ADR 0044). */
  rentRoot?: string;
  /** Folder with the built back office (apps/admin/dist), served under /admin/ (ADR 0029). */
  adminRoot?: string;
  /** Folder with the built screens app (apps/screen/dist), served under /screen/ (ADR 0029). */
  screenRoot?: string;
  /** What the install is called on its screens (PRODUCT_NAME): "Foodcost", or "Shifty" where it only plans shifts. */
  productName?: string;
  /** Sends mail (SMTP_*); null when no mail host is set. */
  mailer?: Mailer | null;
  /** Sends web push (ADR 0033); null when the install has no https address. */
  pusher?: Pusher | null;
  /** What the install is for (START_APP): the app the front page opens, and the apps a business uses when it has not chosen. */
  startApp?: StartApp;
  /** The public key that checks licence codes of the template editor (TEMPLATES_LICENCE_PUBLIC_KEY, ADR 0050); null or missing = no code asked. */
  templatesLicenceKey?: KeyObject | null;
  /** The server's own settings and where its settings file is (the server settings screen). */
  serverSettings?: ServerSettings;
  /** Seals secrets kept in the database (FOODCOST_SEAL_KEY); without it, an import token can't be saved. */
  sealer?: Sealer | null;
  /** How a partner is called when a till asks one (ask hooks); left out, the guarded call over https. Tests hand in their own. */
  partnerPost?: PartnerPost;
  /** Where backups are kept and when the nightly one runs; left out, backups are off. */
  backups?: BackupSettings | null;
  /** Reverse proxies whose X-Forwarded-For is believed (TRUSTED_PROXIES); left out, only the connection's address counts. */
  trustedProxies?: BlockList | null;
  /** Which update this is, told to the account screen. */
  version?: AppVersion;
  /** Where a warning about the set-up goes (the log); the proxy warning is said once. */
  warn?: (message: string) => void;
  /** SESSION_MAX_DAYS: everyone signs in again this long after their last sign-in (default 14). */
  sessionMaxDays?: number;
  /** Months a business keeps its saves when it has not chosen (HISTORY_KEEP_MONTHS). */
  historyKeepMonths?: number;
}

type Env = { Variables: { device: DeviceIdentity } & SessionVars };

/**
 * The HTTP app without a listening socket, so tests can call it directly.
 * Every response gets strict security headers; the page may only load its
 * own scripts, styles, fonts and images (no inline code), which is why the
 * theme tokens are a generated CSS file.
 */
/**
 * The sign-in library's organization routes the apps use. Everything else under /api/auth/organization/ answers 404:
 * changing a role, removing a member and inviting have their own routes in team-routes.ts, which ask for the password
 * again, and the library's own routes for the same actions ask for nothing (hardening 3.2). A new organization route
 * the apps need is added here on purpose; test/organization-routes.test.ts reads the library's list and fails for
 * a route that is neither here nor in BLOCKED_ORGANIZATION_ROUTES.
 */
export const ALLOWED_ORGANIZATION_ROUTES = ["/organization/create", "/organization/set-active", "/organization/accept-invitation"];

/** True for a path that is not an organization route at all, or one of the allowed ones. */
export function organizationRouteOpen(path: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return false;
  }
  const rest = decoded.replace(/^\/api\/auth/i, "").replace(/\/+$/, "");
  if (!/organization/i.test(rest)) return true;
  return ALLOWED_ORGANIZATION_ROUTES.includes(rest);
}

export function createApp({
  db,
  auth,
  baseURL,
  log = () => {},
  webRoot,
  inventoryRoot,
  shiftsRoot,
  rentRoot,
  adminRoot,
  screenRoot,
  serverSettings,
  startApp = "kitchen",
  templatesLicenceKey = null,
  productName = defaultProductName(startApp),
  mailer = null,
  pusher = null,
  sealer = null,
  partnerPost,
  backups = null,
  trustedProxies = null,
  version = { version: "0.0.0", build: null },
  warn = (m: string) => console.warn(m),
  sessionMaxDays = 14,
  historyKeepMonths = 12,
}: AppDeps) {
  const https = baseURL.startsWith("https://");
  const origin = new URL(baseURL).origin;
  const app = new Hono<Env>();
  const watchProxy = proxyWatcher(trustedProxies, warn);
  app.use("*", async (c, next) => {
    watchProxy(c);
    await next();
  });

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", ...ARIA_STYLE_HASHES],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(https ? { upgradeInsecureRequests: [] } : {}),
      },
      strictTransportSecurity: https ? "max-age=31536000; includeSubDomains" : false,
      referrerPolicy: "no-referrer",
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: "same-origin",
      crossOriginResourcePolicy: "same-origin",
      xFrameOptions: "DENY",
      // Camera stays available to the app itself, for barcode and invoice scanning.
      permissionsPolicy: { camera: ["self"], microphone: [], geolocation: ["self"], payment: [], usb: [] },
    }),
  );

  app.use("/api/*", async (c, next) => {
    await next();
    // Pictures set their own (private, immutable: an image id never changes content).
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  const tooLarge = (c: Context) => c.json({ error: "That upload is too large." }, 413);
  const jsonLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
  const imageLimit = bodyLimit({ maxSize: IMAGE_MAX_BYTES, onError: tooLarge });
  const slideLimit = bodyLimit({
    maxSize: PDF_MAX_BYTES,
    onError: (c) => c.json({ error: "That file is too large (20 MB at most)." }, 413),
  });
  const logoLimit = bodyLimit({
    maxSize: LOGO_MAX_BYTES,
    onError: (c) => c.json({ error: "That logo is too large (2 MB at most)." }, 413),
  });
  const documentLimit = bodyLimit({ maxSize: MAX_FILE_BYTES, onError: tooLarge });
  const rentalPhotoLimit = bodyLimit({
    maxSize: 5 * 1024 * 1024,
    onError: (c) => c.json({ error: "That picture is too large (5 MB at most)." }, 413),
  });
  const invoiceLimit = bodyLimit({
    maxSize: INVOICE_MAX_BYTES,
    onError: (c) => c.json({ error: "That file is too large (12 MB at most)." }, 413),
  });
  const photosLimit = bodyLimit({
    maxSize: PHOTOS_REQUEST_MAX,
    onError: (c) => c.json({ error: "Those photos are too large. Send fewer or smaller ones." }, 413),
  });
  const backupLimit = bodyLimit({
    maxSize: BACKUP_UPLOAD_MAX,
    onError: (c) => c.json({ error: "That file is too large (256 MB at most)." }, 413),
  });
  app.use("/api/*", (c, next) => {
    const { method } = c.req;
    // The same routes answer under /api/kitchen (the app) and /api/v1 (API tokens).
    const path = c.req.path.replace(/^\/api\/(kitchen|v1)(?=\/)/, "");
    const raw =
      method === "POST" && path === "/images"
        ? imageLimit
        : method === "POST" && path === "/floor/draft"
          ? photosLimit
          : method === "POST" &&
              (path === "/invoices/preview" ||
                path === "/books/bank/import" ||
                path === "/books/wages/import" ||
                /^\/price-requests\/[^/]+\/read\/[^/]+$/.test(path) ||
                /^\/vendors\/[^/]+\/papers$/.test(path))
            ? invoiceLimit
            : method === "PUT" && path === "/backups/upload"
              ? backupLimit
              : (method === "POST" && /^\/screens\/[^/]+\/slides$/.test(path)) ||
                  (method === "PUT" && /^\/(menus|menu-schedules)\/[^/]+\/picture$/.test(path))
                ? slideLimit
                : method === "PUT" && path === "/menu-logo"
                  ? logoLimit
                  : method === "PUT" && /^\/people\/[^/]+\/documents\/[^/]+\/file$/.test(path)
                    ? documentLimit
                    : method === "POST" && /^\/rental\/bookings\/[^/]+\/files$/.test(path)
                      ? rentalPhotoLimit
                      : jsonLimit;
    // Uploads must say their size up front, so the limit (and "one backup at a time") is checked
    // before the body is read; browsers always send it for a file. Without it the whole body would be
    // read into memory first.
    if (raw !== jsonLimit && !c.req.header("content-length")) {
      return Promise.resolve(c.json({ error: "The upload didn't say how large it is. Try again from the app." }, 411));
    }
    return raw(c, next);
  });
  // Browsers send Origin (and Sec-Fetch-Site) on writes: refuse any write
  // that comes from another site, whatever its content type. Devices and
  // scripts that send neither are judged by their token instead.
  app.use("/api/*", async (c, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const from = c.req.header("origin");
      const site = c.req.header("sec-fetch-site");
      if ((from && from !== origin) || site === "cross-site" || site === "same-site") {
        return c.json({ error: "This request came from another website and was refused." }, 403);
      }
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  // Sign-in throttling counts per client address, taken from the connection (client-ip.ts).
  // Refusals by the per-address limit happen before Better Auth's hooks, so they are logged here.
  const security = securityLog(db);
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    if (!organizationRouteOpen(c.req.path)) return c.json({ error: "There is nothing here." }, 404);
    const res = await auth.handler(withClientIp(c, trustedProxies));
    if (res.status === 429 && res.headers.has("x-retry-after")) {
      await security({
        kind: "sign_in.throttled",
        ip: clientIp(c, trustedProxies),
        detail: { path: c.req.path.replace(/^\/api\/auth/, "") },
      });
    }
    return res;
  });

  // Ends sessions older than SESSION_MAX_DAYS, and tells the routes who is signed in.
  const guard = sessionGuard({ db, auth, maxDays: sessionMaxDays, ip: (c) => clientIp(c, trustedProxies) });
  app.use("/api/me", guard);
  app.use("/api/kitchen/*", guard);
  const confirmations = passwordConfirmations(db, auth);

  // Tells the first screen whether to offer "set up" (no accounts yet) or sign-in, what the install is called
  // and which app it opens with. Read before anyone is signed in, so it says nothing about a business.
  app.get("/api/setup", async (c) => {
    const row = (await db.kysely
      .selectFrom("users" as never)
      .select(db.kysely.fn.countAll().as("n"))
      .executeTakeFirst()) as { n: number | string } | undefined;
    // Which providers the join page may offer next to a password: the ones this server was given credentials for.
    const providers = Object.keys((auth.options as { socialProviders?: Record<string, unknown> }).socialProviders ?? {});
    return c.json({
      needsFirstUser: Number(row?.n ?? 0) === 0,
      productName,
      startApp,
      version,
      ...(providers.length ? { signInWith: providers } : {}),
    });
  });

  // What an invitation link is for (the join screen shows it before anyone has an account). The id in the
  // link is the secret; only open invitations answer, and nothing else about the business is shown.
  app.get("/api/invitations/:id", async (c) => {
    const info = await invitationInfo(db, c.req.param("id"));
    if (!info) return c.json({ error: "This invitation link has expired or was already used. Ask for a new one." }, 404);
    return c.json({ ...info, hasAccount: await accountExists(db, info.email) });
  });

  // A private calendar address (ADR 0026). The secret in the address is the key: an unknown, replaced or removed one
  // gets the same plain 404, and one address may ask only so often, so guessing gets nowhere.
  const feedAsks = new Map<string, { at: number; n: number }>();
  app.get("/api/calendar/:file", async (c) => {
    const miss = () => c.text("This calendar address is not valid. Make a new one in the app.", 404, { "Cache-Control": "no-store" });
    const ip = clientIp(c, trustedProxies) ?? "unknown";
    const now = Date.now();
    const seen = feedAsks.get(ip);
    if (!seen || now - seen.at > 60_000) feedAsks.set(ip, { at: now, n: 1 });
    else if (++seen.n > 30) return c.text("Too many requests. Try again in a minute.", 429, { "Retry-After": "60" });
    if (feedAsks.size > 5000) for (const [k, v] of feedAsks) if (now - v.at > 60_000) feedAsks.delete(k);
    const token = splitToken(c.req.param("file").replace(/\.ics$/, ""));
    if (!token) return miss();
    const found = await withCompany(db, token.companyId, async (s) =>
      (await getCompanyApps(s, startApp)).shifts ? calendarOf(s, token.secret, now) : null,
    ).catch(() => null);
    if (!found) return miss();
    // An address is made by a signed-in person, so it ends when that login is unlinked or leaves the business (read outside the
    // company transaction: the table is the sign-in library's).
    if (!found.userId) return miss();
    const member = await db.kysely
      .selectFrom("memberships" as never)
      .select("id" as never)
      .where("userId" as never, "=", found.userId as never)
      .where("organizationId" as never, "=", token.companyId as never)
      .executeTakeFirst();
    if (!member) return miss();
    return c.body(found.ics, 200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    });
  });

  quotePageRoutes(app, { db, startApp, trustedProxies });
  partnerSandboxRoutes(app, { trustedProxies });
  partnerCallRoutes(app, { db, startApp: startApp ?? "kitchen", trustedProxies });
  onlinePageRoutes(app, { db, startApp: startApp ?? "kitchen", trustedProxies });
  loyaltyPageRoutes(app, { db, startApp: startApp ?? "kitchen", sealer, baseURL, trustedProxies, mailOn: mailer !== null });

  app.get("/api/me", async (c) => {
    const headers = c.req.raw.headers;
    const session = await auth.api.getSession({ headers });
    if (!session) return c.json({ error: "Sign in first." }, 401);
    const { user } = session;
    const companies = await auth.api.listOrganizations({ headers });
    const member = session.session.activeOrganizationId ? await auth.api.getActiveMember({ headers }).catch(() => null) : null;
    const active = member ? companies.find((co) => co.id === member.organizationId) : undefined;
    // What the person may do, from all their roles: the screens only hide buttons by it, the routes decide (ADR 0027).
    const access = active && member ? await loadAccess(db, active.id, member.role) : null;
    // Someone who has just joined by invitation is linked to the person with their email address, when that is clear.
    // Never allowed to stop the app from opening.
    // The invitation names its person when a manager made them together (ADR 0043); the email address is the fallback.
    if (active && member) {
      const ctx = { userId: user.id, source: "system" as const, batchId: crypto.randomUUID() };
      // The sign-in library's own table is not company data, so it is read here, never inside the company transaction.
      const ids = await acceptedInvitationIds(db, active.id, user.email).catch(() => [] as string[]);
      await withCompany(db, active.id, async (s) => {
        if (ids.length && (await linkInvitedLogin(s, ctx, { userId: user.id }, async () => ids))) return;
        await linkLoginByEmail(s, ctx, { userId: user.id, email: user.email });
      }).catch(() => undefined);
    }
    return c.json({
      user: { id: user.id, name: user.name, email: user.email, twoFactorEnabled: Boolean(user.twoFactorEnabled) },
      companies: companies.map((co) => ({ id: co.id, name: co.name })),
      // Only asked for someone in no business: the app then offers the first business of a new install, or says to ask for an invitation.
      ...(companies.length === 0 ? { mayCreateCompany: await mayCreateCompany(db, user.id) } : {}),
      activeCompany:
        active && member
          ? {
              id: active.id,
              name: active.name,
              role: member.role,
              roles: access!.roles,
              permissions: [...access!.switches],
              taskLevel: access!.taskLevel,
              plan: access!.plan,
              currency: (active as { currency?: string }).currency ?? "EUR",
              // How prices are written, as the business chose ("" = follow the app's language), and the business's look (ADR 0047).
              ...(await withCompany(db, active.id, async (s) => ({
                numberFormat: await getNumberFormat(s),
                look: await getLook(s),
                // What each kind of screen gets (amendment of 2 January 2027): its own look where it has one, else the business's.
                looks: { backOffice: await getLookFor(s, "backOffice"), staff: await getLookFor(s, "staff") },
                // The live templates of the kinds with pages (ADR 0050): the pages follow them, null = the standard one.
                templates: { backOffice: await getTemplate(s, "backOffice"), staff: await getTemplate(s, "staff") },
              }))),
            }
          : null,
    });
  });

  app.route(
    "/api/kitchen",
    kitchenRoutes(db, auth, {
      sealer,
      backups,
      confirmations,
      baseURL,
      historyKeepMonths,
      startApp,
      templatesLicenceKey,
      productName,
      mailer,
      pusher,
      trustedProxies,
      ...(serverSettings ? { serverSettings } : {}),
    }),
  );
  // The same API for scripts and other apps, with a personal API token (Authorization: Bearer fct_...).
  app.route("/api/v1", apiV1(db, auth, { sealer, baseURL, startApp, ip: (c) => clientIp(c, trustedProxies) }));

  // Paired screens (ADR 0029): a code to pair, then a device cookie. Not a person's session, so outside /api/kitchen.
  app.route(
    "/api/screen",
    screenRoutes(db, {
      ip: (c) => clientIp(c, trustedProxies),
      secure: baseURL.startsWith("https://"),
      startApp: startApp ?? "kitchen",
      extras: (a, k) => {
        screenMenuRoutes(db)(a, k);
        screenOrdersRoutes(db)(a, k);
        screenBoardRoutes(db)(a, k);
        screenRecipeRoutes(db)(a, k);
      },
    }),
  );

  // The hub of our own till (ADR 0011): a code to enrol, then a device token as a Bearer token. Not a person's session.
  app.route(
    "/api/till/v1",
    tillV1Routes(db, {
      ip: (c) => clientIp(c, trustedProxies),
      startApp: startApp ?? "kitchen",
      sealer,
      ...(partnerPost ? { partnerPost } : {}),
    }),
  );

  // Kitchen screens, tills and terminals: Authorization: Bearer fcd_...
  app.use("/api/device/*", async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const device = token ? await verifyDeviceToken(db, token) : null;
    if (!device) return c.json({ error: "This device is not paired, or was removed." }, 401);
    c.set("device", device);
    await next();
  });
  app.get("/api/device/whoami", (c) => {
    const d = c.get("device");
    return c.json({ deviceId: d.deviceId, siteId: d.siteId, kind: d.kind, name: d.name });
  });

  if (inventoryRoot) {
    const serve = staticFiles(inventoryRoot, "/inventory");
    app.on(["GET", "HEAD"], "/inventory", (c) => c.redirect("/inventory/", 301));
    app.on(["GET", "HEAD"], "/inventory/*", async (c, next) => (await serve(c)) ?? next());
  }
  if (screenRoot) {
    const serve = staticFiles(screenRoot, "/screen");
    app.on(["GET", "HEAD"], "/screen", (c) => c.redirect("/screen/", 301));
    app.on(["GET", "HEAD"], "/screen/*", async (c, next) => (await serve(c)) ?? next());
  }
  if (adminRoot) {
    const serve = staticFiles(adminRoot, "/admin");
    app.on(["GET", "HEAD"], "/admin", (c) => c.redirect("/admin/", 301));
    app.on(["GET", "HEAD"], "/admin/*", async (c, next) => (await serve(c)) ?? next());
  }
  if (shiftsRoot) {
    const serve = staticFiles(shiftsRoot, "/shifts");
    app.on(["GET", "HEAD"], "/shifts", (c) => c.redirect("/shifts/", 301));
    app.on(["GET", "HEAD"], "/shifts/*", async (c, next) => (await serve(c)) ?? next());
  }
  if (rentRoot) {
    const serve = staticFiles(rentRoot, "/rent");
    app.on(["GET", "HEAD"], "/rent", (c) => c.redirect("/rent/", 301));
    app.on(["GET", "HEAD"], "/rent/*", async (c, next) => (await serve(c)) ?? next());
  }
  if (webRoot) {
    const serve = staticFiles(webRoot);
    app.on(["GET", "HEAD"], "*", async (c, next) => {
      if (c.req.path.startsWith("/api/")) return next();
      return (await serve(c)) ?? next();
    });
  }

  app.notFound((c) => c.json({ error: "Not found." }, 404));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message || "Request refused." }, err.status);
    // Details go to the log, never to the browser.
    log("request failed", { path: c.req.path, error: err instanceof Error ? err.stack : String(err) });
    return c.json({ error: "Something went wrong on our side. Try again; if it keeps happening, tell your admin." }, 500);
  });

  return app;
}
