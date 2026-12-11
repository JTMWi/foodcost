import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/*
 * The server's own settings file (plan: "Set-up wizard"). The set-up wizard and the server settings screen write
 * it, in the format of an .env file, into the data folder; the server reads it at every start. What the
 * environment sets (someone's own .env, through compose) always wins, so a server set up by hand never notices
 * this file.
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
    "# A value set in your own .env (the environment) wins over the one here.",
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

/** What the server runs with: the environment where it says something, the file for the rest. */
export function mergeSettings(env: Env, file: Record<string, string>): { values: Env; source: Record<string, Source> } {
  const values: Env = { ...env };
  const source: Record<string, Source> = {};
  for (const name of new Set([...Object.keys(env), ...Object.keys(file)])) {
    if (env[name]?.trim()) source[name] = "env";
    else if (file[name]?.trim()) {
      values[name] = file[name];
      source[name] = "file";
    }
  }
  return { values, source };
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

/** What the settings screen may change. Secrets, the database and proxies are not here on purpose. */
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
  { name: "SESSION_MAX_DAYS", clean: whole("Days until everyone signs in again", 1, 90) },
  {
    name: "BREACHED_PASSWORD_CHECK",
    clean(raw) {
      if (raw !== "" && raw !== "true" && raw !== "false") throw new Error('Choose "true" or "false".');
      return raw;
    },
  },
];
/** Shown as set or not set, never in full. */
export const SECRETS = ["BETTER_AUTH_SECRET", "FOODCOST_SEAL_KEY", "DATABASE_URL", "POSTGRES_APP_PASSWORD", "POSTGRES_ADMIN_PASSWORD"];
/** Shown, with where they come from, but only changed in .env or the compose file. */
export const READ_ONLY = ["TRUSTED_PROXIES", "PORT", "SQLITE_PATH", "BACKUP_DIR", "TZ"];
