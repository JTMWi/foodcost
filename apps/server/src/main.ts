import { randomBytes } from "node:crypto";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import {
  createAuth,
  defaultProductName,
  licencePublicKey,
  migrateAuth,
  pruneSecurityEvents,
  type AuthConfig,
  type StartApp,
} from "@foodcost/auth";
import { parseBackupTime, startNightlyBackups, writeUpgradeCopy } from "@foodcost/backup";
import { configFromEnv, connect, isolationWarning, scrubHistory, sealerFromKey, withCompany } from "@foodcost/db";
import { sweepInvoices } from "@foodcost/importer";
import { startOffExtract } from "./off-extract-service.ts";
import { pruneOldChanges, sweepImages } from "@foodcost/kitchen";
import type { Mailer } from "@foodcost/mail";
import { createPusher, type Pusher } from "@foodcost/push";
import { createApp } from "./app.ts";
import { startAllergenRefresh } from "./allergen-refresh.ts";
import { startMailSender } from "./mail-service.ts";
import { liveMailExtras, mailAtStart } from "./mail-start.ts";
import { pushSetup } from "./push-keys.ts";
import { startPartnerSender } from "./partner-service.ts";
import { startPushSender } from "./push-service.ts";
import { startTaskRepeats } from "./task-repeat-service.ts";
import { startLoyaltyExpiry } from "./loyalty-service.ts";
import { startReadingPruning } from "./food-safety-service.ts";
import { parseTrustedProxies } from "./client-ip.ts";
import { dataFolderProblem } from "./data-folder.ts";
import { mergeSettings, readSettingsFile, settingsPath, writeSettingsFile, type Env, type Source } from "./settings-file.ts";
import { createSetupApp, needsSetup, newSetupCode } from "./setup-mode.ts";
import { UpgradeError, upgradeDatabase } from "./upgrade.ts";
import { appVersion } from "./version.ts";

/**
 * Starts the server. Settings come from the environment (someone's own .env) and, for what that leaves open,
 * from the settings file the set-up wizard writes into the data folder. A server with no address or sign-in
 * secret yet starts in set-up mode: it serves the wizard, and becomes the real server when the wizard is done.
 */
const log = (message: string, detail?: unknown) => console.log(JSON.stringify({ at: new Date().toISOString(), message, detail }));
const port = Number(process.env.PORT ?? 3000);
const file = settingsPath(process.env);
// The built phone app; build it with `pnpm build`. Without it only the API runs (and there is no wizard to show).
const webRoot = resolve(process.env.WEB_ROOT ?? resolve(import.meta.dirname, "../../web/dist"));
const hasWeb = existsSync(resolve(webRoot, "index.html"));

const first = mergeSettings(process.env, readSettingsFile(file));
if (needsSetup(first.values)) setUp(first.values);
else await start(first.values, first.source, first.replaced);

/** Set-up mode: the wizard and nothing else, until its answers are in the settings file. */
function setUp(known: Env) {
  if (!hasWeb) {
    console.error(
      "BASE_URL and BETTER_AUTH_SECRET are not set, and there is no built phone app to show the set-up wizard. " +
        "Set them (see README.md), or run pnpm build first.",
    );
    process.exit(1);
  }
  const code = newSetupCode();
  // Also in a file beside the settings file, for whoever can't reach the log (docker compose exec app cat ...).
  const codeFile = resolve(dirname(file), "setup-code.txt");
  const problem = dataFolderProblem(dirname(file));
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  writeFileSync(codeFile, `${code}\n`, { mode: 0o600 });
  const app = createSetupApp({
    known,
    code,
    webRoot,
    log,
    async testDatabase(url) {
      let db;
      try {
        db = connect(configFromEnv({ DATABASE_URL: url }));
        return (await isolationWarning(db))
          ? "That account is a superuser. Make an ordinary database user for this server and give its address instead: it keeps each business's data apart."
          : null;
      } catch (e) {
        return `The database did not answer: ${(e as Error).message}`;
      } finally {
        await db?.close().catch(() => {});
      }
    },
    async finish(answers) {
      // Only what the environment leaves open is written; what it sets stays its own.
      const kept = readSettingsFile(file);
      const open = (name: string) => !process.env[name]?.trim();
      const next: Record<string, string> = { ...kept };
      if (open("BASE_URL")) next.BASE_URL = answers.baseURL;
      if (open("BETTER_AUTH_SECRET") && !kept.BETTER_AUTH_SECRET) next.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
      let sealKey: string | null = null;
      if (open("FOODCOST_SEAL_KEY") && !kept.FOODCOST_SEAL_KEY) {
        sealKey = randomBytes(32).toString("base64");
        next.FOODCOST_SEAL_KEY = sealKey;
      }
      if (open("DATABASE_URL") && answers.databaseUrl) next.DATABASE_URL = answers.databaseUrl;
      if (open("START_APP")) next.START_APP = answers.startApp;
      if (open("PRODUCT_NAME") && answers.productName) next.PRODUCT_NAME = answers.productName;
      writeSettingsFile(file, next);
      return { sealKey };
    },
    done() {
      rmSync(codeFile, { force: true });
      waiting.close(() => {
        const now = mergeSettings(process.env, readSettingsFile(file));
        void start(now.values, now.source, now.replaced).catch((e: Error) => {
          console.error(e.message);
          process.exit(1);
        });
      });
      // Browsers keep connections open; the wizard's own are not worth waiting for.
      (waiting as { closeAllConnections?: () => void }).closeAllConnections?.();
    },
  });
  const waiting = serve({ fetch: app.fetch, port }, () => {
    log("set-up mode", { port, settingsFile: file, codeFile });
    // On a line of its own, so it is easy to find in `docker compose logs`.
    console.log(`Set-up code: ${code}   (open this server in a browser and type it there)`);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => waiting.close(() => process.exit(0)));
}

/** The real server: migrates, listens. */
async function start(env: Env, source: Record<string, Source>, replaced: Record<string, string>) {
  // Changed on the settings screen although the server's own .env sets them: say so, or the .env looks ignored.
  if (Object.keys(replaced).length > 0)
    console.log(
      `Used from ${file} instead of the environment (changed in the back office, Server settings): ${Object.keys(replaced).join(", ")}`,
    );
  // The time zone is the one setting Node reads from its own environment.
  if (source.TZ === "file" && env.TZ) process.env.TZ = env.TZ;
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
  const startApp = (env.START_APP?.trim().toLowerCase() || "kitchen") as StartApp;
  if (startApp !== "kitchen" && startApp !== "shifts" && startApp !== "rental" && startApp !== "stock") {
    console.error(`START_APP must be "kitchen", "shifts", "rental" or "stock" (it is "${env.START_APP}").`);
    process.exit(1);
  }
  const productName = env.PRODUCT_NAME?.trim().slice(0, 40) || defaultProductName(startApp);

  // With SQLite the data folder must be writable; say so plainly before SQLite fails with "error 14".
  if (!env.DATABASE_URL?.trim()) {
    const problem = dataFolderProblem(dirname(resolve(env.SQLITE_PATH?.trim() || "data/foodcost.db")));
    if (problem) {
      console.error(problem);
      process.exit(1);
    }
  }
  // Where backups go; also where the copy made before an update is kept.
  const backupDir = resolve(
    env.BACKUP_DIR?.trim() ||
      (env.DATABASE_URL ? "data/backups" : resolve(dirname(env.SQLITE_PATH?.trim() || "data/foodcost.db"), "backups")),
  );
  const db = connect(configFromEnv(env));
  try {
    await upgradeDatabase(db, { backupDir, withoutCopy: env.UPGRADE_WITHOUT_COPY?.trim() === "1", log });
  } catch (e) {
    if (!(e instanceof UpgradeError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
  // Mail (ADR 0025): off until a mail host is set, and off (with a warning) while its settings are wrong.
  const mailer: Mailer | null = mailAtStart(env, (message) => console.warn(message), liveMailExtras(file));
  // Web push (ADR 0033): only on an https address; the key pair is made at the first such start.
  let pusher: Pusher | null = null;
  try {
    const config = pushSetup(env, file, log);
    pusher = config ? createPusher(config) : null;
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  const authConfig: AuthConfig = {
    db,
    secret,
    baseURL,
    breachedPasswordCheck: env.BREACHED_PASSWORD_CHECK === "true",
    ...(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()
      ? { google: { clientId: env.GOOGLE_CLIENT_ID.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET.trim() } }
      : {}),
    sessionIdleHours,
    productName,
    // The mail of an invitation is sent by the team route, which notes how it went (no `sendInvitation` here).
    ...(env.DEFAULT_TIME_ZONE ? { defaultTimeZone: env.DEFAULT_TIME_ZONE } : {}),
  };
  // The sign-in library changes its own tables here, after the app's steps: the same copy is kept first (SQLite), and the same refusal applies.
  try {
    await migrateAuth(authConfig, {
      beforeChange: async (changes) => {
        if (db.kind !== "sqlite") return;
        try {
          const copy = (await writeUpgradeCopy(db, backupDir))!.path;
          log("upgrade copy", { file: copy, library: [...changes.created, ...changes.added] });
        } catch (e) {
          if (env.UPGRADE_WITHOUT_COPY?.trim() === "1")
            return log(
              "warning",
              `No copy of the database could be kept before the sign-in tables change (${(e as Error).message}); going on because UPGRADE_WITHOUT_COPY is set.`,
            );
          throw new UpgradeError(
            `The sign-in tables need an update, and the copy that is kept first could not be written to ${join(backupDir, "server")}: ${(e as Error).message}. ` +
              "Nothing was changed. Free up space there or make the folder writable, and start again. To update without a copy this once, start with UPGRADE_WITHOUT_COPY=1.",
          );
        }
      },
    });
  } catch (e) {
    if (!(e instanceof UpgradeError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
  const warning = await isolationWarning(db);
  if (warning) log("warning", warning);

  if (!hasWeb) log("warning", `No phone app found in ${webRoot}; serving the API only. Run pnpm build first.`);
  // The inventory app, served under /inventory/.
  const inventoryRoot = resolve(env.INVENTORY_ROOT ?? resolve(import.meta.dirname, "../../inventory/dist"));
  const hasInventory = existsSync(resolve(inventoryRoot, "index.html"));
  if (!hasInventory) log("warning", `No inventory app found in ${inventoryRoot}; /inventory/ is not served. Run pnpm build first.`);

  // The shift planning app, served under /shifts/.
  const shiftsRoot = resolve(env.SHIFTS_ROOT ?? resolve(import.meta.dirname, "../../shifts/dist"));
  const hasShifts = existsSync(resolve(shiftsRoot, "index.html"));
  if (!hasShifts) log("warning", `No shift planning app found in ${shiftsRoot}; /shifts/ is not served. Run pnpm build first.`);
  // The rental app (RentOut, ADR 0044), served under /rent/.
  const rentRoot = resolve(env.RENT_ROOT ?? resolve(import.meta.dirname, "../../rentout/dist"));
  const hasRent = existsSync(resolve(rentRoot, "index.html"));
  if (!hasRent) log("warning", `No rental app found in ${rentRoot}; /rent/ is not served. Run pnpm build first.`);
  // The back office, served under /admin/ (ADR 0029).
  const adminRoot = resolve(env.ADMIN_ROOT ?? resolve(import.meta.dirname, "../../admin/dist"));
  const hasAdmin = existsSync(resolve(adminRoot, "index.html"));
  if (!hasAdmin) log("warning", `No back office found in ${adminRoot}; /admin/ is not served. Run pnpm build first.`);
  // The screens app (TVs and tablets that are paired), served under /screen/ (ADR 0029).
  const screenRoot = resolve(env.SCREEN_ROOT ?? resolve(import.meta.dirname, "../../screen/dist"));
  const hasScreen = existsSync(resolve(screenRoot, "index.html"));
  if (!hasScreen) log("warning", `No screens app found in ${screenRoot}; /screen/ is not served. Run pnpm build first.`);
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
    dir: backupDir,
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
  // The public key that checks licence codes of the template editor (ADR 0050, fifth step); empty = no code is asked.
  let templatesLicenceKey;
  try {
    templatesLicenceKey = licencePublicKey(env.TEMPLATES_LICENCE_PUBLIC_KEY);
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
    version: appVersion(env),
    sessionMaxDays,
    historyKeepMonths,
    ...(hasWeb ? { webRoot } : {}),
    ...(hasInventory ? { inventoryRoot } : {}),
    ...(hasShifts ? { shiftsRoot } : {}),
    ...(hasRent ? { rentRoot } : {}),
    ...(hasAdmin ? { adminRoot } : {}),
    ...(hasScreen ? { screenRoot } : {}),
    startApp,
    templatesLicenceKey,
    productName,
    mailer,
    pusher,
    serverSettings: { file, env, source, replaced },
  });
  if (mailer) startMailSender(db, mailer, log);
  if (pusher) startPushSender(db, pusher, log, startApp);
  startPartnerSender(db, sealer, log);
  startTaskRepeats(db, startApp, log);
  startAllergenRefresh(db, log);
  startLoyaltyExpiry(db, startApp, log);
  startReadingPruning(db, startApp, log);
  // The stored Open Food Facts extract sits in the data folder, beside the database (or in data/ with PostgreSQL).
  startOffExtract(env, resolve(env.DATABASE_URL ? "data" : dirname(env.SQLITE_PATH?.trim() || "data/foodcost.db"), "off-extract.db"), log);
  startNightlyBackups({ db, dir: backups.dir, sealer, keep: backups.keep }, backups.time, log);
  // Pictures no recipe uses (a removed photo, an abandoned upload) and unapplied invoice readings go after a day; checked every hour.
  async function sweepAllImages() {
    for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
      // Wages are not kept in the change history (John, 16 Dec): older rows lose them here, once, and the check costs nothing after.
      const scrubbed = await withCompany(db, id, (s) => scrubHistory(s));
      if (scrubbed) log("history", { company: id, scrubbed });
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
    process.once(signal, () => {
      log("stopping", { signal });
      server.close(() => void db.close().then(() => process.exit(0)));
    });
  }
}
