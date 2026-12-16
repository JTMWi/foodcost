import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHANGEABLE,
  cleanBaseURL,
  formatSettings,
  mergeSettings,
  READ_ONLY,
  SECRETS,
  setOnScreen,
  parseSettings,
  readSettingsFile,
  settingsPath,
  writeSettingsFile,
} from "../src/settings-file.ts";

/* The server's own settings file: read like an .env, written whole and private, and second to the environment. */
const dir = mkdtempSync(join(tmpdir(), "fc-settings-"));
const rule = (name: string) => CHANGEABLE.find((r) => r.name === name)!;

describe("the settings file", () => {
  it("sits next to the SQLite file unless SETTINGS_FILE says where", () => {
    expect(settingsPath({ SQLITE_PATH: "/data/foodcost.db" })).toBe("/data/foodcost.env");
    expect(settingsPath({ SQLITE_PATH: "/data/foodcost.db", SETTINGS_FILE: "/etc/fc/settings.env" })).toBe("/etc/fc/settings.env");
    expect(settingsPath({})).toMatch(/\/data\/foodcost\.env$/);
  });

  it("reads KEY=value lines, with comments, quotes and = signs in a value", () => {
    expect(
      parseSettings(
        [
          "# a comment",
          "",
          "BASE_URL=https://bar.example.com",
          'PRODUCT_NAME="Corner Bar"',
          "FOODCOST_SEAL_KEY=abc+/=",
          "not a setting",
          "lower=no",
          " START_APP = shifts ",
        ].join("\r\n"),
      ),
    ).toEqual({ BASE_URL: "https://bar.example.com", PRODUCT_NAME: "Corner Bar", FOODCOST_SEAL_KEY: "abc+/=", START_APP: "shifts" });
  });

  it("is written whole, for the server's user only, and reads back the same", () => {
    const path = join(dir, "nested", "foodcost.env");
    const values = {
      BASE_URL: "http://192.168.1.10:8081",
      BETTER_AUTH_SECRET: "s".repeat(64),
      PRODUCT_NAME: "Corner Bar",
      BACKUP_TIME: "",
    };
    writeSettingsFile(path, values);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    // An empty value is left out: back to the default.
    expect(readSettingsFile(path)).toEqual({
      BASE_URL: values.BASE_URL,
      BETTER_AUTH_SECRET: values.BETTER_AUTH_SECRET,
      PRODUCT_NAME: "Corner Bar",
    });
    expect(readFileSync(path, "utf8")).toMatch(/^# Written by the set-up wizard/);
    writeSettingsFile(path, { BASE_URL: "https://bar.example.com" });
    expect(readSettingsFile(path)).toEqual({ BASE_URL: "https://bar.example.com" });
  });

  it("refuses a value that would break out of its line", () => {
    expect(() => formatSettings({ PRODUCT_NAME: "Bar\nBETTER_AUTH_SECRET=mine" })).toThrow(/PRODUCT_NAME/);
    expect(() => formatSettings({ "bad name": "x" })).toThrow();
  });

  it("is nothing at all when the file isn't there", () => {
    expect(readSettingsFile(join(dir, "missing.env"))).toEqual({});
  });

  it("comes second: what the environment sets wins, and an empty environment value counts as not set", () => {
    const file = join(dir, "merge.env");
    writeFileSync(file, "BASE_URL=http://from-file\nPRODUCT_NAME=From file\nSTART_APP=shifts\n");
    const { values, source } = mergeSettings({ BASE_URL: "http://from-env", PRODUCT_NAME: "", PORT: "3000" }, readSettingsFile(file));
    expect(values).toMatchObject({ BASE_URL: "http://from-env", PRODUCT_NAME: "From file", START_APP: "shifts", PORT: "3000" });
    expect(source).toEqual({ BASE_URL: "env", PRODUCT_NAME: "file", START_APP: "file", PORT: "env" });
  });

  it("comes first for a setting changed on the settings screen, and says what the environment had", () => {
    const env = { BASE_URL: "http://from-env", PRODUCT_NAME: "From env", BACKUP_TIME: "03:15", BETTER_AUTH_SECRET: "from-env" };
    const file = {
      BASE_URL: "http://from-file",
      PRODUCT_NAME: "From file",
      BETTER_AUTH_SECRET: "from-file",
      SET_ON_SCREEN: "PRODUCT_NAME, BETTER_AUTH_SECRET,BACKUP_TIME,NOT_A_SETTING",
    };
    const { values, source, replaced } = mergeSettings(env, file);
    // Named and in the file: the file's value. Not named: the environment's, as before.
    expect(values.PRODUCT_NAME).toBe("From file");
    expect(values.BASE_URL).toBe("http://from-env");
    // Named without a value in the file: nothing to use instead.
    expect(values.BACKUP_TIME).toBe("03:15");
    // A secret is never taken from the file over the environment, whatever the file says.
    expect(values.BETTER_AUTH_SECRET).toBe("from-env");
    expect(source).toEqual({ BASE_URL: "env", PRODUCT_NAME: "file", BACKUP_TIME: "env", BETTER_AUTH_SECRET: "env" });
    expect(replaced).toEqual({ PRODUCT_NAME: "From env" });
    expect(values.SET_ON_SCREEN).toBeUndefined();
    expect(setOnScreen(file)).toEqual(["PRODUCT_NAME"]);
    expect(mergeSettings(env, {}).replaced).toEqual({});
  });
});

describe("what may be typed for a setting", () => {
  it("keeps the origin of an address and refuses what isn't one", () => {
    expect(cleanBaseURL(" https://bar.example.com/some/page?x=1 ")).toBe("https://bar.example.com");
    expect(cleanBaseURL("http://192.168.1.10:8081")).toBe("http://192.168.1.10:8081");
    for (const bad of ["bar.example.com", "ftp://bar.example.com", "javascript:alert(1)", "https://user:pw@bar.example.com", "", 5, null])
      expect(cleanBaseURL(bad), String(bad)).toBeNull();
  });

  it("checks each setting the screen can change", () => {
    expect(rule("BACKUP_TIME").clean("02:30")).toBe("02:30");
    expect(rule("BACKUP_TIME").clean("OFF")).toBe("off");
    expect(() => rule("BACKUP_TIME").clean("25:00")).toThrow(/HH:MM/);
    expect(rule("SESSION_IDLE_HOURS").clean("48")).toBe("48");
    expect(() => rule("SESSION_IDLE_HOURS").clean("0")).toThrow(/1 to 720/);
    expect(() => rule("SESSION_MAX_DAYS").clean("1.5")).toThrow(/1 to 90/);
    expect(() => rule("START_APP").clean("till")).toThrow();
    expect(() => rule("PRODUCT_NAME").clean("x".repeat(41))).toThrow(/40/);
    expect(() => rule("BREACHED_PASSWORD_CHECK").clean("yes")).toThrow();
    expect(rule("OFF_EXTRACT").clean("ON")).toBe("on");
    expect(() => rule("OFF_EXTRACT").clean("yes")).toThrow(/on/);
    // Empty clears a setting, back to its default.
    for (const name of ["PRODUCT_NAME", "START_APP", "BACKUP_TIME", "SESSION_IDLE_HOURS", "BREACHED_PASSWORD_CHECK"])
      expect(rule(name).clean("")).toBe("");
    expect(() => rule("BASE_URL").clean("")).toThrow();
    expect(rule("TZ").clean("Europe/Brussels")).toBe("Europe/Brussels");
    expect(rule("TZ").clean("")).toBe("");
    expect(() => rule("TZ").clean("Brussels time")).toThrow(/Europe\/Brussels/);
  });

  it("never offers secrets, the database or the port for change", () => {
    const names = CHANGEABLE.map((r) => r.name);
    for (const name of [...SECRETS, ...READ_ONLY, "BETTER_AUTH_SECRET", "FOODCOST_SEAL_KEY", "DATABASE_URL", "SQLITE_PATH", "PORT"])
      expect(names).not.toContain(name);
  });

  it("takes proxies as addresses and ranges, tidied, and refuses what is not one or covers everything", () => {
    const proxies = rule("TRUSTED_PROXIES");
    expect(proxies.clean("")).toBe("");
    expect(proxies.clean(" 172.18.0.0/16 , 10.0.0.5,fd00::/64 ")).toBe("172.18.0.0/16,10.0.0.5,fd00::/64");
    expect(proxies.clean("10.0.0.0/8")).toBe("10.0.0.0/8");
    for (const bad of ["0.0.0.0/0", "::/0", "10.0.0.0/7", "2000::/3", "proxy", "172.18.0.0/40", "1.2.3"])
      expect(() => proxies.clean(bad), bad).toThrow();
    expect(() => proxies.clean(Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`).join(","))).toThrow(/at most 20/);
  });
});
