import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { verifyDeviceToken, type Auth, type DeviceIdentity } from "@foodcost/auth";
import type { Db } from "@foodcost/db";
import { kitchenRoutes } from "./kitchen-routes.ts";

export interface AppDeps {
  db: Db;
  auth: Auth;
  /** Public address, e.g. https://foodcost.example.com. Used for CSRF and HSTS. */
  baseURL: string;
  log?: (message: string, detail?: unknown) => void;
}

type Env = { Variables: { device: DeviceIdentity } };

/**
 * The HTTP app without a listening socket, so tests can call it directly.
 * Every response gets strict security headers; the page may only load its
 * own scripts, styles, fonts and images (no inline code), which is why the
 * theme tokens are a generated CSS file.
 */
export function createApp({ db, auth, baseURL, log = () => {} }: AppDeps) {
  const https = baseURL.startsWith("https://");
  const origin = new URL(baseURL).origin;
  const app = new Hono<Env>();

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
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
      permissionsPolicy: { camera: ["self"], microphone: [], geolocation: [], payment: [], usb: [] },
    }),
  );

  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ error: "That upload is too large." }, 413) }));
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

  app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

  app.get("/api/me", async (c) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Sign in first." }, 401);
    const { user } = session;
    return c.json({
      user: { id: user.id, name: user.name, email: user.email, twoFactorEnabled: Boolean(user.twoFactorEnabled) },
      activeCompanyId: session.session.activeOrganizationId ?? null,
    });
  });

  app.route("/api/kitchen", kitchenRoutes(db, auth));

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

  app.notFound((c) => c.json({ error: "Not found." }, 404));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message || "Request refused." }, err.status);
    // Details go to the log, never to the browser.
    log("request failed", { path: c.req.path, error: err instanceof Error ? err.stack : String(err) });
    return c.json({ error: "Something went wrong on our side. Try again; if it keeps happening, tell your admin." }, 500);
  });

  return app;
}
