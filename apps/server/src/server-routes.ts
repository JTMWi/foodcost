import type { Context, Hono } from "hono";
import { InputError } from "@foodcost/db";
import type { Env, Kit } from "./route-kit.ts";
import {
  CHANGEABLE,
  formatSettings,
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
  // The settings the server is running with don't change until a restart; the file may.
  const startedWith = JSON.stringify(readSettingsFile(server.file));

  async function keeper(c: Context<Env>): Promise<boolean> {
    const m = c.get("member");
    if (m.role !== "owner" || c.get("apiToken")) return false;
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
  function view() {
    const inFile = readSettingsFile(server!.file);
    // What the next start will use: that environment, and the file as it is now.
    const next = mergeSettings(fromEnv, inFile);
    const row = (name: string, secret: boolean, changeable: boolean): Row => {
      const value = next.values[name]?.trim() || null;
      const source = next.source[name] ?? "default";
      const envValue = changeable ? fromEnv[name]?.trim() || null : null;
      return { name, value: secret ? null : value, set: value != null, source, secret, changeable, envValue };
    };
    return {
      file: server!.file,
      settings: [
        ...CHANGEABLE.map((r) => row(r.name, false, true)),
        ...READ_ONLY.map((name) => row(name, false, false)),
        ...SECRETS.map((name) => row(name, true, false)),
      ],
      restartNeeded: JSON.stringify(inFile) !== startedWith,
    };
  }

  // Whether to show the way to the screen at all; asking is not a refusal worth logging.
  app.get("/server-settings/mine", async (c) => c.json({ keeper: await keeper(c) }));
  app.get("/server-settings", async (c) => ((await keeper(c)) ? c.json(view()) : refuse(c)));

  app.put("/server-settings", async (c) => {
    if (!(await keeper(c))) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<{ values?: Record<string, unknown> | null }>(c);
    const values = input.values ?? {};
    const inFile = readSettingsFile(server.file);
    const chosen = new Set(setOnScreen(inFile));
    const changed: string[] = [];
    for (const [name, raw] of Object.entries(values)) {
      const rule = CHANGEABLE.find((r) => r.name === name);
      if (!rule) throw new InputError(`${name} can't be changed here.`, name);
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
    if (changed.length > 0) {
      writeSettingsFile(server.file, inFile);
      // Names only: the values of settings are not for the log.
      await log(c, "server_settings.changed", { settings: changed.join(", ") });
    }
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
