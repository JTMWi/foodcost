import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { licencePublicKey } from "@foodcost/auth";
import { isAddress, MAIL_SECURITY } from "@foodcost/mail";
import { parseTrustedProxies } from "./client-ip.ts";

/*
 * The server's own settings file (plan: "Set-up wizard"). The set-up wizard and the server settings screen write
 * it, in the format of an .env file, into the data folder; the server reads it at every start. What the
 * environment sets (someone's own .env, through compose) wins, so a server set up by hand never notices this
 * file, with one exception: a setting the owner changed on the settings screen on purpose. The app can't rewrite
 * the environment it was started with, so those names are listed in the file (`SET_ON_SCREEN`) and the file's
 * value is used for them.
 */
export type Env = Record<string, string | undefined>;
export type Source = "env" | "file";

/** Next to the SQLite file (the data volume in Docker), or where SETTINGS_FILE says. */
export function settingsPath(env: Env): string {
  return resolve(env.SETTINGS_FILE?.trim() || resolve(dirname(env.SQLITE_PATH?.trim() || "data/foodcost.db"), "foodcost.env"));
}

const NAME = /^[A-Z][A-Z0-9_]*$/;

/** KEY=value lines; `#` comments and empty lines are skipped; a value may be in quotes. */
export function parseSettings(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf("=");
    if (at < 1 || line.trimStart().startsWith("#")) continue;
    const name = line.slice(0, at).trim();
    if (!NAME.test(name)) continue;
    let value = line.slice(at + 1).trim();
    const quote = value[0];
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) value = value.slice(1, -1);
    out[name] = value;
  }
  return out;
}

export function readSettingsFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return parseSettings(readFileSync(path, "utf8"));
}

/** The file as text. Values never hold a line break (callers check), so no quoting is needed to read them back. */
export function formatSettings(values: Record<string, string>): string {
  const lines = [
    "# Written by the set-up wizard and the server settings screen. Same format as .env.",
    "# A value set in your own .env (the environment) wins over the one here, except for the settings named in",
    "# SET_ON_SCREEN: those were changed on the server settings screen, and the value here is used.",
    "# This file holds secrets: keep it as private as the database.",
  ];
  for (const [name, value] of Object.entries(values)) {
    if (!NAME.test(name) || /[\r\n]/.test(value)) throw new Error(`"${name}" can't be written to the settings file.`);
    if (value !== "") lines.push(`${name}=${value}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Written whole, to a file beside it first, so a crash never leaves half a file; readable by the server's user only. */
export function writeSettingsFile(path: string, values: Record<string, string>): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, formatSettings(values), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** The line of the file that names the settings whose value here is used although the environment sets one. */
export const SET_ON_SCREEN = "SET_ON_SCREEN";

/** Those names. Only what the settings screen may change counts: a secret or the database is never taken from here. */
export function setOnScreen(file: Record<string, string>): string[] {
  const names = (file[SET_ON_SCREEN] ?? "").split(",").map((n) => n.trim());
  return CHANGEABLE.map((r) => r.name).filter((name) => names.includes(name) && Boolean(file[name]?.trim()));
}

/**
 * What the server runs with: the environment where it says something, the file for the rest, and the file as well
 * for what the owner changed on the settings screen. `replaced` holds what the environment says for those.
 */
export function mergeSettings(
  env: Env,
  file: Record<string, string>,
): { values: Env; source: Record<string, Source>; replaced: Record<string, string> } {
  const values: Env = { ...env };
  const source: Record<string, Source> = {};
  const replaced: Record<string, string> = {};
  const chosen = setOnScreen(file);
  for (const name of new Set([...Object.keys(env), ...Object.keys(file)])) {
    if (name === SET_ON_SCREEN) continue;
    const fromEnv = env[name]?.trim();
    if (fromEnv && chosen.includes(name)) {
      values[name] = file[name];
      source[name] = "file";
      replaced[name] = fromEnv;
    } else if (fromEnv) source[name] = "env";
    else if (file[name]?.trim()) {
      values[name] = file[name];
      source[name] = "file";
    }
  }
  return { values, source, replaced };
}

/* The settings people choose in the wizard or change on the settings screen, with the check each one gets. */

/** "https://bar.example.com" from what was typed; null when it isn't an http(s) address. Path and query are dropped. */
export function cleanBaseURL(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export interface SettingRule {
  name: string;
  /** Returns the value to store ("" clears it, back to the default), or throws what is wrong with it. */
  clean(raw: string): string;
}
const whole = (name: string, min: number, max: number) => (raw: string) => {
  if (raw === "") return "";
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return String(n);
};

/**
 * What the settings screen may change. Not here on purpose: the secrets (a new sign-in secret signs everyone out,
 * a new seal key makes what is sealed unreadable), the database and the folders (the app would start empty), the
 * port (compose maps it). The proxies are here since 2026-12-15 (John): the value is checked the way the start
 * checks it, so a typing mistake can't stop the server, and a range that names every address is refused, because
 * then anyone could write their own address into X-Forwarded-For.
 */
export const CHANGEABLE: SettingRule[] = [
  {
    name: "BASE_URL",
    clean(raw) {
      const url = cleanBaseURL(raw);
      if (!url) throw new Error("Give the address people open, starting with http:// or https://.");
      return url;
    },
  },
  {
    name: "PRODUCT_NAME",
    clean(raw) {
      if (raw.length > 40) throw new Error("Keep the name to 40 characters.");
      return raw;
    },
  },
  {
    name: "START_APP",
    clean(raw) {
      if (raw !== "" && raw !== "kitchen" && raw !== "shifts") throw new Error('Choose "kitchen" or "shifts".');
      return raw;
    },
  },
  {
    name: "BACKUP_TIME",
    clean(raw) {
      if (raw !== "" && raw.toLowerCase() !== "off" && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(raw))
        throw new Error('Give the time of the nightly backup as HH:MM, or "off".');
      return raw.toLowerCase() === "off" ? "off" : raw;
    },
  },
  { name: "SESSION_IDLE_HOURS", clean: whole("Hours until someone idle is signed out", 1, 720) },
  { name: "SESSION_MAX_DAYS", clean: whole("Stay signed in for at most (days)", 1, 90) },
  {
    name: "BREACHED_PASSWORD_CHECK",
    clean(raw) {
      if (raw !== "" && raw !== "true" && raw !== "false") throw new Error('Choose "true" or "false".');
      return raw;
    },
  },
  {
    // The stored Belgian and French Open Food Facts extract (John, 16 Dec): off until an owner switches it on.
    name: "OFF_EXTRACT",
    clean(raw) {
      const value = raw.toLowerCase();
      if (value !== "" && value !== "on" && value !== "off") throw new Error('Choose "on" or "off".');
      return value;
    },
  },
  {
    // The public key that checks licence codes of the template editor (ADR 0050, fifth step; John, 1 Jan 2027: a server setting, so
    // it is set without a new release). Empty: no code is asked and the part is a switch like the others.
    name: "TEMPLATES_LICENCE_PUBLIC_KEY",
    clean(raw) {
      licencePublicKey(raw);
      return raw.trim();
    },
  },
  {
    name: "SMTP_HOST",
    clean(raw) {
      if (raw !== "" && (/\s/.test(raw) || raw.length > 253)) throw new Error("Give the mail host as a name or address, without spaces.");
      return raw;
    },
  },
  { name: "SMTP_PORT", clean: whole("Mail port", 1, 65535) },
  {
    name: "SMTP_SECURE",
    clean(raw) {
      if (raw !== "" && raw !== "true" && raw !== "false") throw new Error('Choose "true" or "false".');
      return raw;
    },
  },
  {
    // The choice the screen offers; SMTP_SECURE stays for a server that already sets it.
    name: "SMTP_SECURITY",
    clean(raw) {
      const value = raw.toLowerCase();
      if (value !== "" && !(MAIL_SECURITY as readonly string[]).includes(value)) throw new Error('Choose "starttls", "tls" or "none".');
      return value;
    },
  },
  {
    // Off unless an owner switches it on: the connection stays encrypted but the host is not proven to be the one meant.
    name: "SMTP_SELF_SIGNED",
    clean(raw) {
      const value = raw.toLowerCase();
      if (value !== "" && value !== "true" && value !== "false") throw new Error('Choose "true" or "false".');
      return value;
    },
  },
  {
    name: "SMTP_USER",
    clean(raw) {
      if (raw.length > 200) throw new Error("Keep the mail user name to 200 characters.");
      return raw;
    },
  },
  {
    name: "SMTP_FROM",
    clean(raw) {
      if (raw !== "" && (raw.length > 200 || !isAddress(/<([^>]+)>\s*$/.exec(raw)?.[1] ?? raw)))
        throw new Error("Give the sender as an address such as noreply@example.com, or Name <noreply@example.com>.");
      return raw;
    },
  },
  {
    name: "TRUSTED_PROXIES",
    clean(raw) {
      if (raw === "") return "";
      const parts = raw
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 20) throw new Error("Name at most 20 proxies or ranges.");
      try {
        parseTrustedProxies(parts.join(","));
      } catch {
        throw new Error("Give the proxies as IP addresses or ranges with commas between, such as 172.18.0.0/16.");
      }
      // A range of every address (or nearly) would let any visitor claim any address.
      for (const p of parts) {
        const [addr, bits] = p.split("/");
        if (bits !== undefined && Number(bits) < (addr!.includes(":") ? 16 : 8))
          throw new Error(`"${p}" covers too many addresses. Name the proxy's own address or its network, such as 172.18.0.0/16.`);
      }
      return parts.join(",");
    },
  },
  {
    name: "TZ",
    clean(raw) {
      if (raw === "") return "";
      try {
        return new Intl.DateTimeFormat("en", { timeZone: raw }).resolvedOptions().timeZone;
      } catch {
        throw new Error('Give a time zone by its name, such as "Europe/Brussels".');
      }
    },
  },
];
/** Shown as set or not set, never in full. */
export const SECRETS = [
  "SMTP_PASSWORD",
  "GOOGLE_CLIENT_SECRET",
  "VAPID_PRIVATE_KEY",
  "BETTER_AUTH_SECRET",
  "FOODCOST_SEAL_KEY",
  "DATABASE_URL",
  "POSTGRES_APP_PASSWORD",
  "POSTGRES_ADMIN_PASSWORD",
];
/**
 * The one secret the settings screen may write: the mail host's password. It is typed, never shown again, and kept in
 * the settings file like the secrets the wizard wrote. Only where the environment sets none: one set in the server's
 * own .env is changed there. A wrong one stops no start and locks nobody out, which is why this one may be written.
 */
export const MAIL_PASSWORD = "SMTP_PASSWORD";
/**
 * Mail that signs in to a Microsoft account (ADR 0025, amendment of 2026-12-22): written by the Connect button and
 * the Disconnect button only, read like any other name in the file. The secret and the refresh token are never
 * sent to a screen. A newer refresh token Microsoft sends is kept by `rememberRefreshToken`.
 */
export const MAIL_OAUTH_NAMES = [
  "MAIL_OAUTH_PROVIDER",
  "MAIL_OAUTH_CLIENT_ID",
  "MAIL_OAUTH_CLIENT_SECRET",
  "MAIL_OAUTH_AUTHORITY",
  "MAIL_OAUTH_ACCOUNT",
  "MAIL_OAUTH_REFRESH_TOKEN",
] as const;
export const MAIL_OAUTH_TOKEN = "MAIL_OAUTH_REFRESH_TOKEN";
/** The file with a newer refresh token in it. A token that rotates is not a change the owner made, so it asks for no restart. */
export function rememberRefreshToken(path: string, token: string): void {
  const inFile = readSettingsFile(path);
  if (!inFile[MAIL_OAUTH_TOKEN] || inFile[MAIL_OAUTH_TOKEN] === token) return;
  inFile[MAIL_OAUTH_TOKEN] = token;
  writeSettingsFile(path, inFile);
}

/** The password as the file can hold it (one line, read back as typed), or what is wrong with it. */
export function cleanMailPassword(raw: string): string {
  if (/[\r\n]/.test(raw)) throw new Error("A password is one line.");
  if (raw.length > 500) throw new Error("Keep the mail password to 500 characters.");
  if (raw !== raw.trim())
    throw new Error("The mail password can't start or end with a space here. Set one like that in the server's own .env.");
  const quote = raw[0];
  if (raw.length >= 2 && (quote === '"' || quote === "'") && raw.endsWith(quote))
    throw new Error("The mail password can't start and end with a quote mark here. Set one like that in the server's own .env.");
  return raw;
}

/**
 * The port on the machine that people's browsers reach, which Docker maps to the server's own `PORT`. The server
 * never uses it: the compose file passes it in so the settings screen can show the port its owner knows.
 */
export const HOST_PORT = "FOODCOST_PORT";
/** Shown, with where they come from, but only changed in .env or the compose file. */
export const READ_ONLY = [HOST_PORT, "PORT", "SQLITE_PATH", "BACKUP_DIR"];
