import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createAuth, migrateAuth, pruneSecurityEvents, type AuthConfig } from "@foodcost/auth";
import { parseBackupTime, startNightlyBackups } from "@foodcost/backup";
import { configFromEnv, connect, isolationWarning, migrateToLatest, sealerFromKey, withCompany } from "@foodcost/db";
import { sweepInvoices } from "@foodcost/importer";
import { pruneOldChanges, sweepImages } from "@foodcost/kitchen";
import { createApp } from "./app.ts";
import { parseTrustedProxies } from "./client-ip.ts";

/** Starts the server: reads settings from the environment, migrates, listens. */
const env = process.env;
const log = (message: string, detail?: unknown) => console.log(JSON.stringify({ at: new Date().toISOString(), message, detail }));

function required(name: string): string {
  const v = env[name]?.trim();
  if (!v) {
    console.error(`${name} is not set. See README.md for the settings the server needs.`);
    process.exit(1);
  }
  return v;
}

const baseURL = required("BASE_URL");
const secret = required("BETTER_AUTH_SECRET");
const port = Number(env.PORT ?? 3000);

/** A whole number setting within limits, or the default when it is not set. */
function numberSetting(name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    console.error(`${name} must be a number from ${min} to ${max} (it is "${raw}").`);
    process.exit(1);
  }
  return n;
}
// Signed out after this long without using the app, and this long after signing in, whatever happens.
const sessionIdleHours = numberSetting("SESSION_IDLE_HOURS", 24, 1, 720);
const sessionMaxDays = numberSetting("SESSION_MAX_DAYS", 14, 1, 90);

// What this install is for: food costing (the default) or shift planning alone. It decides which app the front
// page opens and which apps a business uses until it chooses for itself; PRODUCT_NAME is what the screens call it.
const startApp = (env.START_APP?.trim().toLowerCase() || "kitchen") as "kitchen" | "shifts";
if (startApp !== "kitchen" && startApp !== "shifts") {
  console.error(`START_APP must be "kitchen" or "shifts" (it is "${env.START_APP}").`);
  process.exit(1);
}
const productName = env.PRODUCT_NAME?.trim().slice(0, 40) || (startApp === "shifts" ? "Shifty" : "Foodcost");

const db = connect(configFromEnv(env));
await migrateToLatest(db);
const authConfig: AuthConfig = {
  db,
  secret,
  baseURL,
  breachedPasswordCheck: env.BREACHED_PASSWORD_CHECK === "true",
  sessionIdleHours,
  productName,
  ...(env.DEFAULT_TIME_ZONE ? { defaultTimeZone: env.DEFAULT_TIME_ZONE } : {}),
};
await migrateAuth(authConfig);
const warning = await isolationWarning(db);
if (warning) log("warning", warning);

// The built phone app; build it with `pnpm build`. Without it only the API runs.
const webRoot = resolve(env.WEB_ROOT ?? resolve(import.meta.dirname, "../../web/dist"));
const hasWeb = existsSync(resolve(webRoot, "index.html"));
if (!hasWeb) log("warning", `No phone app found in ${webRoot}; serving the API only. Run pnpm build first.`);
// The inventory app, served under /inventory/.
const inventoryRoot = resolve(env.INVENTORY_ROOT ?? resolve(import.meta.dirname, "../../inventory/dist"));
const hasInventory = existsSync(resolve(inventoryRoot, "index.html"));
if (!hasInventory) log("warning", `No inventory app found in ${inventoryRoot}; /inventory/ is not served. Run pnpm build first.`);

// The shift planning app, served under /shifts/.
const shiftsRoot = resolve(env.SHIFTS_ROOT ?? resolve(import.meta.dirname, "../../shifts/dist"));
const hasShifts = existsSync(resolve(shiftsRoot, "index.html"));
if (!hasShifts) log("warning", `No shift planning app found in ${shiftsRoot}; /shifts/ is not served. Run pnpm build first.`);
let sealer = null;
try {
  sealer = env.FOODCOST_SEAL_KEY?.trim() ? sealerFromKey(env.FOODCOST_SEAL_KEY.trim()) : null;
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
if (!sealer) {
  log(
    "warning",
    "FOODCOST_SEAL_KEY is not set. Backups are written unencrypted (no passphrase can be kept) and backup locations " +
      "can't store a password. Staff details and API keys (Mealie, USDA, barcode services, the invoice AI reader) can't be saved. " +
      "Set it once (openssl rand -base64 32) and keep a copy apart from the server.",
  );
}
// Backups: one folder per company; a nightly one at BACKUP_TIME (server time, "off" to stop it).
const backups = {
  dir: resolve(
    env.BACKUP_DIR?.trim() ||
      (env.DATABASE_URL ? "data/backups" : resolve(dirname(env.SQLITE_PATH?.trim() || "data/foodcost.db"), "backups")),
  ),
  keep: Math.max(1, Number.parseInt(env.BACKUP_KEEP ?? "", 10) || 14),
  time: parseBackupTime(env.BACKUP_TIME),
};
if (env.BACKUP_TIME && !backups.time && env.BACKUP_TIME.trim().toLowerCase() !== "off")
  log("warning", `BACKUP_TIME "${env.BACKUP_TIME}" isn't HH:MM; nightly backups are off.`);
// How long saves stay in the change history (and can be undone). 0 keeps everything.
const historyKeepMonths = env.HISTORY_KEEP_MONTHS?.trim() ? Math.max(0, Number.parseInt(env.HISTORY_KEEP_MONTHS, 10) || 0) : 12;
let trustedProxies;
try {
  trustedProxies = parseTrustedProxies(env.TRUSTED_PROXIES);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const app = createApp({
  db,
  auth: createAuth(authConfig),
  baseURL,
  log,
  sealer,
  backups,
  trustedProxies,
  sessionMaxDays,
  historyKeepMonths,
  ...(hasWeb ? { webRoot } : {}),
  ...(hasInventory ? { inventoryRoot } : {}),
  ...(hasShifts ? { shiftsRoot } : {}),
  startApp,
  productName,
});
startNightlyBackups({ db, dir: backups.dir, sealer, keep: backups.keep }, backups.time, log);
// Pictures no recipe uses (a removed photo, an abandoned upload) and unapplied invoice readings go after a day; checked every hour.
async function sweepAllImages() {
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const removed = await withCompany(db, id, (s) => sweepImages(s));
    if (removed) log("pictures", { company: id, removed });
    // Invoice files that were read but never applied, also after a day.
    const invoices = await withCompany(db, id, (s) => sweepInvoices(s));
    if (invoices) log("invoices", { company: id, removed: invoices });
  }
  // The security log keeps 180 days (addresses are personal data).
  await pruneSecurityEvents(db);
  // Old change history goes after the months a business keeps it (price history is kept for good).
  // Each business chooses the months under You, Changes; HISTORY_KEEP_MONTHS is for those that have not.
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    const { removed, months } = await withCompany(db, id, (s) => pruneOldChanges(s, historyKeepMonths));
    if (removed) log("history", { company: id, removed, olderThanMonths: months });
  }
}
setInterval(() => void sweepAllImages().catch((e: Error) => log("warning", `Picture clean-up failed: ${e.message}`)), 3600_000).unref();

const server = serve({ fetch: app.fetch, port }, () => log("listening", { port, database: db.kind }));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log("stopping", { signal });
    server.close(() => void db.close().then(() => process.exit(0)));
  });
}
