import { randomBytes, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { StartApp } from "@foodcost/auth";
import { cleanBaseURL, type Env } from "./settings-file.ts";
import { staticFiles } from "./static.ts";

/*
 * Set-up mode: what a server answers while it has no address or sign-in secret yet (plan: "Set-up wizard").
 * It has no database and no accounts. It serves the wizard and takes its answers once, from whoever can read
 * the server's log: the one-time code printed there is the proof. Everything else is refused.
 */
export interface SetupAnswers {
  baseURL: string;
  /** Empty for SQLite. */
  databaseUrl: string;
  startApp: StartApp;
  productName: string;
}
export interface SetupDeps {
  /** What is already decided (the environment and the settings file together). */
  known: Env;
  code: string;
  webRoot?: string;
  /** Null when the PostgreSQL address works and its account is an ordinary user; otherwise what is wrong. */
  testDatabase(url: string): Promise<string | null>;
  /** Writes the settings; returns the seal key when it made one, for the person to keep. */
  finish(answers: SetupAnswers): Promise<{ sealKey: string | null }>;
  /** Called after the answer has gone out: the real server takes over. */
  done(): void;
  log(message: string, detail?: unknown): void;
}

/** Eight letters and digits that can't be mistaken for each other, as XXXX-XXXX. */
export function newSetupCode(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const text = [...randomBytes(8)].map((b) => letters[b % letters.length]).join("");
  return `${text.slice(0, 4)}-${text.slice(4)}`;
}
const sameCode = (given: unknown, code: string) => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(
    given
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, ""),
  );
  const b = Buffer.from(code.replace("-", ""));
  return a.length === b.length && timingSafeEqual(a, b);
};
/** Wrong codes before the server stops listening to codes until it is restarted (and prints a new one). */
export const SETUP_TRIES = 10;

/** What the wizard still has to ask: only what nobody has set. */
export function setupNeeds(known: Env) {
  const has = (name: string) => Boolean(known[name]?.trim());
  return { address: !has("BASE_URL"), database: !has("DATABASE_URL"), product: !has("START_APP"), name: !has("PRODUCT_NAME") };
}
/** A server needs setting up when it has no address or no sign-in secret. */
export const needsSetup = (known: Env) => !known.BASE_URL?.trim() || !known.BETTER_AUTH_SECRET?.trim();

export function createSetupApp(deps: SetupDeps) {
  const app = new Hono();
  let wrong = 0;
  let finished = false;
  const known = deps.known.START_APP?.trim().toLowerCase();
  const startApp: StartApp = known === "shifts" || known === "rental" || known === "stock" ? known : "kitchen";

  app.use(async (c, next) => {
    await next();
    c.header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cache-Control", "no-store");
  });
  app.get("/api/health", (c) => c.json({ ok: true, setup: true }));
  app.get("/api/setup", (c) =>
    c.json({
      needsFirstUser: false,
      productName:
        deps.known.PRODUCT_NAME?.trim() ||
        (startApp === "shifts" ? "Shifty" : startApp === "rental" ? "RentOut" : startApp === "stock" ? "Stock" : "Foodcost"),
      startApp,
      serverSetup: setupNeeds(deps.known),
    }),
  );
  app.post("/api/setup/server", async (c) => {
    if (finished) return c.json({ error: "This server is already set up. Open it again in a moment." }, 409);
    if (wrong >= SETUP_TRIES)
      return c.json({ error: "Too many wrong codes. Restart the server; it prints a new set-up code in its log." }, 429);
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Send the answers as JSON." }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "Send the answers as JSON." }, 400);
    if (!sameCode(body.code, deps.code)) {
      wrong++;
      deps.log("setup.wrong_code", { tries: wrong });
      return c.json(
        { error: "That isn't the set-up code. It is in the server's log, on the line that starts with \"Set-up code\".", field: "code" },
        403,
      );
    }
    const needs = setupNeeds(deps.known);
    const bad = (error: string, field: string) => c.json({ error, field }, 400);

    let baseURL = deps.known.BASE_URL?.trim() ?? "";
    if (needs.address) {
      const url = cleanBaseURL(body.baseURL);
      if (!url) return bad("Give the address people open, starting with http:// or https://.", "baseURL");
      baseURL = url;
    }
    let databaseUrl = "";
    if (needs.database && body.database === "postgres") {
      if (typeof body.databaseUrl !== "string" || !/^postgres(ql)?:\/\/\S+$/.test(body.databaseUrl.trim()))
        return bad("Give the PostgreSQL address as postgres://user:password@host:5432/database.", "databaseUrl");
      databaseUrl = body.databaseUrl.trim();
      const problem = await deps.testDatabase(databaseUrl);
      if (problem) return bad(problem, "databaseUrl");
    } else if (needs.database && body.database != null && body.database !== "sqlite") {
      return bad("Choose SQLite or PostgreSQL.", "database");
    }
    let start: StartApp = startApp;
    if (needs.product) {
      if (body.startApp !== "kitchen" && body.startApp !== "shifts") return bad("Choose food costing or shift planning.", "startApp");
      start = body.startApp;
    }
    let productName = "";
    if (needs.name && body.productName != null) {
      if (typeof body.productName !== "string" || body.productName.trim().length > 40 || /[\r\n]/.test(body.productName))
        return bad("Keep the name to 40 characters.", "productName");
      productName = body.productName.trim();
    }
    try {
      const { sealKey } = await deps.finish({ baseURL, databaseUrl, startApp: start, productName });
      finished = true;
      deps.log("setup.done", { baseURL, database: databaseUrl ? "postgres" : "sqlite", startApp: start });
      // The answer first, then the change of server: the browser keeps the seal key on screen while it waits.
      setTimeout(() => deps.done(), 200);
      return c.json({ ok: true, sealKey, baseURL });
    } catch (e) {
      deps.log("setup.failed", (e as Error).message);
      return c.json({ error: `The settings could not be saved: ${(e as Error).message}` }, 500);
    }
  });
  app.all("/api/*", (c) =>
    c.json({ error: "This server is not set up yet. Open its address in a browser to set it up.", setup: true }, 503),
  );

  if (deps.webRoot) {
    const serve = staticFiles(deps.webRoot, "");
    app.get("*", async (c) => (await serve(c)) ?? c.json({ error: "Not found." }, 404));
  }
  return app;
}
