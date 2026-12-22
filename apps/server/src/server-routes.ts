import type { Context, Hono } from "hono";
import { InputError } from "@foodcost/db";
import { extractStatus } from "@foodcost/importer";
import { checkMail, createMailer, explainMailError, isAddress, mailConfigOf, type MailConfig, type MailExtras } from "@foodcost/mail";
import { liveMailExtras } from "./mail-start.ts";
import { mailOauthRoutes } from "./mail-oauth-routes.ts";
import type { Env, Kit } from "./route-kit.ts";
import {
  CHANGEABLE,
  cleanMailPassword,
  formatSettings,
  MAIL_OAUTH_TOKEN,
  MAIL_PASSWORD,
  mergeSettings,
  READ_ONLY,
  readSettingsFile,
  SECRETS,
  SET_ON_SCREEN,
  setOnScreen,
  writeSettingsFile,
  type Env as Settings,
  type Source,
} from "./settings-file.ts";

/** What the server was started with, and where its own settings file is. */
export interface ServerSettings {
  file: string;
  env: Settings;
  source: Record<string, Source>;
  /** What the environment says for the settings whose value the server took from the file instead. */
  replaced?: Record<string, string>;
  /** For tests: what the mail test trusts besides the usual certificates. */
  mailExtras?: MailExtras;
}
/** A mail host as the screen shows it: never the password, only whether there is one. */
interface MailShown {
  host: string;
  port: number;
  security: MailConfig["security"];
  user: string | null;
  from: string;
  passwordSet: boolean;
}
/** How the last "Test connection" went. Kept while the server runs. */
interface MailCheck extends Pick<MailShown, "host" | "port" | "security"> {
  at: number;
  ok: boolean;
  /** Why it failed, and what the mail host said. */
  reason: string | null;
  detail: string | null;
  /** Where the test mail went, when one was asked for and sent. */
  sentTo: string | null;
}
const shown = (c: MailConfig): MailShown => ({
  host: c.host,
  port: c.port,
  security: c.security,
  user: c.user,
  from: c.from,
  // A connected account signs in without a password.
  passwordSet: Boolean(c.password) || Boolean(c.oauth),
});
function mailOf(values: Settings): { config: MailConfig | null; problem: string | null } {
  try {
    return { config: mailConfigOf(values), problem: null };
  } catch (e) {
    return { config: null, problem: (e as Error).message };
  }
}
interface Row {
  name: string;
  /** Never given for a secret. */
  value: string | null;
  set: boolean;
  /** "env": someone's own .env; "file": the settings file; "default": nobody set it. */
  source: Source | "default";
  secret: boolean;
  changeable: boolean;
  /** What the server's own .env says, for a setting that can be changed here; with source "file" this value is not used. */
  envValue: string | null;
  /** A secret this screen may set (typed, never shown): the mail password, where the server's .env sets none. */
  writable?: boolean;
}

/**
 * The server's settings on a screen (plan: "Set-up wizard"): what is set and where, changes to what the settings
 * file holds, and a download of that file. They hold for every business on the server, so they are for the
 * owner of the first business made on it only, and changing or downloading needs the password typed again.
 * A change is written to the file and used from the next restart. A setting the server's own .env sets can be
 * changed too: the app can't rewrite that .env, so the file then names the setting as set on the screen and its
 * value there is used (ADR 0018). Typing the .env's value again, or nothing, goes back to the .env.
 */
export function serverRoutes(app: Hono<Env>, k: Kit, server: ServerSettings | undefined) {
  if (!server) return;
  const { db, refuse, passwordAgain, body, log } = k;
  // What the mail library needs to sign in to a Microsoft account: the guarded token post and the place a newer token is kept.
  const mailExtras: MailExtras = { ...liveMailExtras(server.file), ...server.mailExtras };
  // The settings the server is running with don't change until a restart; the file may. A refresh token Microsoft
  // replaces by itself is no change the owner made, so it is left out of the comparison.
  const comparable = (f: Record<string, string>) => JSON.stringify({ ...f, [MAIL_OAUTH_TOKEN]: undefined });
  const startedWith = comparable(readSettingsFile(server.file));

  async function keeper(c: Context<Env>): Promise<boolean> {
    const m = c.get("member");
    if (!m.access.isOwner || c.get("apiToken")) return false;
    const first = (await db.kysely
      .selectFrom("companies")
      .select("id")
      .orderBy("createdAt" as never)
      .orderBy("id")
      .limit(1)
      .executeTakeFirst()) as { id: string } | undefined;
    return first?.id === m.companyId;
  }
  // The environment as it was at this start, whatever the file made of it.
  const fromEnv: Record<string, string | undefined> = {
    ...Object.fromEntries(Object.entries(server.env).filter(([name]) => server.source[name] === "env")),
    ...server.replaced,
  };
  // The mail host this start took, when it took one.
  const mailNow = k.mailer ? mailOf(server.env).config : null;
  const oauth = mailOauthRoutes(app, k, {
    file: server.file,
    keeper,
    fromEnv,
    extras: mailExtras,
    runningAs: mailNow?.oauth ? mailNow.user : null,
  });
  let lastCheck: MailCheck | null = null;
  function view() {
    const inFile = readSettingsFile(server!.file);
    // What the next start will use: that environment, and the file as it is now.
    const next = mergeSettings(fromEnv, inFile);
    const mailNext = mailOf(next.values);
    const row = (name: string, secret: boolean, changeable: boolean): Row => {
      const value = next.values[name]?.trim() || null;
      const source = next.source[name] ?? "default";
      const envValue = changeable ? fromEnv[name]?.trim() || null : null;
      const writable = name === MAIL_PASSWORD && !fromEnv[MAIL_PASSWORD]?.trim();
      return {
        name,
        value: secret ? null : value,
        set: value != null,
        source,
        secret,
        changeable,
        envValue,
        ...(writable ? { writable } : {}),
      };
    };
    return {
      file: server!.file,
      settings: [
        ...CHANGEABLE.map((r) => row(r.name, false, true)),
        ...READ_ONLY.map((name) => row(name, false, false)),
        ...SECRETS.map((name) => row(name, true, false)),
      ],
      restartNeeded: comparable(inFile) !== startedWith,
      /*
       * Mail: what the running server sends through (null: it sends nothing), what the saved settings give at the
       * next start (`problem`: why that start would send no mail), the last test and the last mail really sent.
       */
      // The stored Open Food Facts extract: whether this start reads it, how many products, when it was built, the last failure.
      offExtract: extractStatus(),
      mailOauth: oauth.view(next.values),
      mail: {
        now: mailNow ? shown(mailNow) : null,
        saved: mailNext.config ? shown(mailNext.config) : null,
        problem: mailNext.problem,
        lastCheck,
        lastMail: k.mailer?.last?.() ?? null,
      },
    };
  }

  // Whether to show the way to the screen at all; asking is not a refusal worth logging.
  app.get("/server-settings/mine", async (c) => c.json({ keeper: await keeper(c) }));
  app.get("/server-settings", async (c) => ((await keeper(c)) ? c.json(view()) : refuse(c)));

  /**
   * Puts typed values (and a typed mail password) into a copy of the settings file, the way saving does; returns the
   * names that changed. Saving writes the result, the mail test only reads it.
   */
  function applyTyped(inFile: Record<string, string>, values: Record<string, unknown>, typedPassword: string | null | undefined): string[] {
    // A new mail password ("" takes the saved one away). Only where the server's own .env sets none.
    let mailPassword: string | null = null;
    if (typeof typedPassword === "string") {
      if (fromEnv[MAIL_PASSWORD]?.trim())
        throw new InputError("The mail password is set in the server's own .env (SMTP_PASSWORD). Change it there.", MAIL_PASSWORD);
      try {
        mailPassword = cleanMailPassword(typedPassword);
      } catch (e) {
        throw new InputError((e as Error).message, MAIL_PASSWORD);
      }
    }
    const chosen = new Set(setOnScreen(inFile));
    const changed: string[] = [];
    for (const [name, raw] of Object.entries(values)) {
      const rule = CHANGEABLE.find((r) => r.name === name);
      if (!rule) throw new InputError(`${name} can't be changed here.`, name, { key: "{{name}} can't be changed here.", values: { name } });
      if (typeof raw !== "string" || /[\r\n]/.test(raw)) throw new InputError("Give the value as one line of text.", name);
      const envValue = fromEnv[name]?.trim() ?? "";
      let value: string;
      try {
        // Nothing typed for what the .env sets means "what the .env says", so it is not checked as a value.
        value = envValue && raw.trim() === "" ? "" : rule.clean(raw.trim());
      } catch (e) {
        throw new InputError((e as Error).message, name);
      }
      // What the .env says needs no line here: without one, the .env's value is used.
      const keep = value !== "" && value !== envValue;
      const instead = keep && envValue !== "";
      if ((inFile[name] ?? "") === (keep ? value : "") && chosen.has(name) === instead) continue;
      if (keep) inFile[name] = value;
      else delete inFile[name];
      if (instead) chosen.add(name);
      else chosen.delete(name);
      changed.push(name);
    }
    delete inFile[SET_ON_SCREEN];
    if (chosen.size > 0) inFile[SET_ON_SCREEN] = [...chosen].join(",");
    // A saved password never follows a changed address: another mail host gets it only when it is typed again.
    if (changed.includes("SMTP_HOST") && mailPassword == null && inFile[MAIL_PASSWORD]) mailPassword = "";
    if (mailPassword != null && (inFile[MAIL_PASSWORD] ?? "") !== mailPassword) {
      if (mailPassword) inFile[MAIL_PASSWORD] = mailPassword;
      else delete inFile[MAIL_PASSWORD];
      changed.push(MAIL_PASSWORD);
    }
    return changed;
  }

  app.put("/server-settings", async (c) => {
    if (!(await keeper(c))) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<{ values?: Record<string, unknown> | null; mailPassword?: string | null }>(c);
    const inFile = readSettingsFile(server.file);
    const changed = applyTyped(inFile, input.values ?? {}, input.mailPassword);
    // Mail settings that don't fit together would leave mail off at the next start, so they are refused here instead.
    if (changed.some((name) => name.startsWith("SMTP_"))) {
      const after = mergeSettings(fromEnv, inFile).values;
      const { problem } = mailOf(after);
      if (problem) {
        const field = /SMTP_[A-Z]+/.exec(problem)?.[0] ?? "SMTP_HOST";
        throw new InputError(
          field === "SMTP_FROM" && !after.SMTP_FROM?.trim()
            ? "A mail host needs a sender address. Fill in the mail sender address too, such as noreply@example.com."
            : problem,
          field,
        );
      }
    }
    if (changed.length > 0) {
      writeSettingsFile(server.file, inFile);
      // Names only: the values of settings are not for the log.
      await log(c, "server_settings.changed", { settings: changed.join(", ") });
    }
    return c.json(view());
  });

  /*
   * Tries the mail settings the next start will use, plus whatever was typed on the screen and not saved yet, so a
   * change can be tried before it is saved: connects, protects the connection the chosen way and signs in. With `send`, a test mail to the person asking
   * follows. A failure is an answer, not an error: it comes back as the reason and stays on the screen.
   */
  app.post("/server-settings/mail-test", async (c) => {
    if (!(await keeper(c))) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<{ send?: unknown; values?: Record<string, unknown> | null; mailPassword?: string | null }>(c);
    // What was typed on the screen and not saved yet is tried as if it were saved; nothing is written.
    const typed = input.values ?? {};
    for (const name of Object.keys(typed))
      if (!name.startsWith("SMTP_"))
        throw new InputError(`${name} can't be changed here.`, name, { key: "{{name}} can't be changed here.", values: { name } });
    const tried = readSettingsFile(server.file);
    applyTyped(tried, typed, input.mailPassword);
    const { config, problem } = mailOf(mergeSettings(fromEnv, tried).values);
    if (problem) throw new InputError(problem, /SMTP_[A-Z_]+/.exec(problem)?.[0] ?? "SMTP_HOST");
    if (!config)
      throw new InputError("No mail host is saved yet. Fill in the mail host and the sender address, save, then test.", "SMTP_HOST");
    const to = c.get("session")?.email;
    if (input.send === true && !isAddress(to)) throw new InputError("Your login has no email address to send the test to.");
    const check: MailCheck = {
      host: config.host,
      port: config.port,
      security: config.security,
      at: Date.now(),
      ok: true,
      reason: null,
      detail: null,
      sentTo: null,
    };
    try {
      await checkMail(config, mailExtras);
      if (input.send === true) {
        await createMailer(config, mailExtras).send({
          to: to as string,
          subject: `${k.productName}: test mail`,
          text: "This is a test. If you can read it, mail from this server works.",
        });
        check.sentTo = to as string;
      }
    } catch (e) {
      Object.assign(check, { ok: false, ...explainMailError(e, config) });
    }
    check.at = Date.now();
    lastCheck = check;
    // The host, never what it answered: an answer can name an account.
    await log(c, check.ok ? "mail.test" : "mail.test_failed", { host: config.host });
    return c.json(view());
  });

  // The file itself, to keep apart from the server or to move to another one. It holds the secrets.
  app.get("/server-settings/file", async (c) => {
    if (!(await keeper(c))) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    await log(c, "server_settings.downloaded");
    c.header("Content-Type", "text/plain; charset=utf-8");
    c.header("Content-Disposition", 'attachment; filename="foodcost.env"');
    c.header("Cache-Control", "no-store");
    return c.body(formatSettings(readSettingsFile(server.file)));
  });
}
