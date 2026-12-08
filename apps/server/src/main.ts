import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { parseBackupTime, startNightlyBackups } from "@foodcost/backup";
import { configFromEnv, connect, isolationWarning, migrateToLatest, sealerFromKey, withCompany } from "@foodcost/db";
import { sweepInvoices } from "@foodcost/importer";
import { sweepImages } from "@foodcost/kitchen";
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

const db = connect(configFromEnv(env));
await migrateToLatest(db);
const authConfig: AuthConfig = {
  db,
  secret,
  baseURL,
  breachedPasswordCheck: env.BREACHED_PASSWORD_CHECK === "true",
  ...(env.DEFAULT_TIME_ZONE ? { defaultTimeZone: env.DEFAULT_TIME_ZONE } : {}),
};
await migrateAuth(authConfig);
const warning = await isolationWarning(db);
if (warning) log("warning", warning);

// The built phone app; build it with `pnpm build`. Without it only the API runs.
const webRoot = resolve(env.WEB_ROOT ?? resolve(import.meta.dirname, "../../web/dist"));
const hasWeb = existsSync(resolve(webRoot, "index.html"));
if (!hasWeb) log("warning", `No phone app found in ${webRoot}; serving the API only. Run pnpm build first.`);

const sealer = env.FOODCOST_SEAL_KEY?.trim() ? sealerFromKey(env.FOODCOST_SEAL_KEY.trim()) : null;
if (!sealer) log("warning", "FOODCOST_SEAL_KEY is not set: staff data and the Mealie token can't be saved.");
// Backups: one folder per company; a nightly one at BACKUP_TIME (server time, "off" to stop it).
const backups = {
  dir: resolve(env.BACKUP_DIR?.trim() || (env.DATABASE_URL ? "data/backups" : resolve(dirname(env.SQLITE_PATH?.trim() || "data/foodcost.db"), "backups"))),
  keep: Math.max(1, Number.parseInt(env.BACKUP_KEEP ?? "", 10) || 14),
  time: parseBackupTime(env.BACKUP_TIME),
};
if (env.BACKUP_TIME && !backups.time && env.BACKUP_TIME.trim().toLowerCase() !== "off") log("warning", `BACKUP_TIME "${env.BACKUP_TIME}" isn't HH:MM; nightly backups are off.`);
let trustedProxies;
try { trustedProxies = parseTrustedProxies(env.TRUSTED_PROXIES); } catch (e) { console.error((e as Error).message); process.exit(1); }
const app = createApp({ db, auth: createAuth(authConfig), baseURL, log, sealer, backups, trustedProxies, ...(hasWeb ? { webRoot } : {}) });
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
}
setInterval(() => void sweepAllImages().catch((e: Error) => log("warning", `Picture clean-up failed: ${e.message}`)), 3600_000).unref();

const server = serve({ fetch: app.fetch, port }, () => log("listening", { port, database: db.kind }));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log("stopping", { signal });
    server.close(() => void db.close().then(() => process.exit(0)));
  });
}
