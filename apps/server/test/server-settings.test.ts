import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createAuth, listSecurityEvents, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { mergeSettings, readSettingsFile, writeSettingsFile } from "../src/settings-file.ts";

/*
 * The server settings screen's routes: for the owner of the first business on the server only, with the
 * password typed again for a change or a download. What the server's own .env sets can't be changed here,
 * and a secret is never sent as a setting.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const file = join(mkdtempSync(join(tmpdir(), "fc-server-settings-")), "foodcost.env");
const SECRET = "y".repeat(40);

let call: (path: string, cookie: string, method?: string, body?: unknown) => Promise<Response>;
let owner = "";
let manager = "";
let other = "";
let companyId = "";
let db: ReturnType<typeof connect>;

beforeAll(async () => {
  // Set up by the wizard (the file) on a server whose own .env sets the nightly backup time.
  writeSettingsFile(file, { BASE_URL: BASE, BETTER_AUTH_SECRET: SECRET, FOODCOST_SEAL_KEY: "k".repeat(44), PRODUCT_NAME: "Corner Bar" });
  const { values: env, source } = mergeSettings({ BACKUP_TIME: "03:15", PORT: "3000" }, readSettingsFile(file));
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const sent: string[] = [];
  const cfg: AuthConfig = {
    db,
    secret: SECRET,
    baseURL: BASE,
    sendInvitation: async (i) => {
      sent.push(i.url);
    },
  };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  const app = createApp({ db, auth, baseURL: BASE, serverSettings: { file, env, source } });
  call = async (path, cookie, method = "GET", body) =>
    app.request(`${BASE}/api/kitchen${path}`, {
      method,
      headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = company!.id;
  const invited = async (email: string, role: "manager" | "owner") => {
    await auth.api.createInvitation({ headers: new Headers({ cookie: owner }), body: { email, role, organizationId: companyId } });
    const invite = sent.at(-1)!.split("/").at(-1)!;
    const u = await auth.api.signUpEmail({
      headers: new Headers({ "x-invitation-id": invite }),
      body: { email, password: PASSWORD, name: email },
      returnHeaders: true,
    });
    const cookie = cookies(u.headers);
    await auth.api.acceptInvitation({ headers: new Headers({ cookie }), body: { invitationId: invite } });
    return cookie;
  };
  manager = await invited("manager@example.com", "manager");
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: manager }), body: { organizationId: companyId } });
  // Someone who came in through the first business and then made a business of their own: owner there, not here.
  other = await invited("other@example.com", "manager");
  await new Promise((r) => setTimeout(r, 5));
  const second = await auth.api.createOrganization({
    headers: new Headers({ cookie: other }),
    body: { name: "Second", slug: "second", country: "BE", currency: "EUR" },
  });
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: other }), body: { organizationId: second!.id } });
});

type Row = { name: string; value: string | null; set: boolean; source: string; secret: boolean; changeable: boolean };
const rows = async (res: Response) => {
  const body = (await res.json()) as { settings: Row[]; restartNeeded: boolean; file: string };
  return { ...body, of: (name: string) => body.settings.find((s) => s.name === name)! };
};

describe("server settings", () => {
  it("are for the owner of the first business only", async () => {
    expect(await (await call("/server-settings/mine", owner)).json()).toEqual({ keeper: true });
    for (const cookie of [manager, other]) {
      expect(await (await call("/server-settings/mine", cookie)).json()).toEqual({ keeper: false });
      expect((await call("/server-settings", cookie)).status).toBe(403);
      expect((await call("/server-settings", cookie, "PUT", { values: { PRODUCT_NAME: "Mine" } })).status).toBe(403);
      expect((await call("/server-settings/file", cookie)).status).toBe(403);
    }
  });

  it("show what is set and where, and never a secret", async () => {
    const res = await call("/server-settings", owner);
    expect(res.status).toBe(200);
    const text = await res.clone().text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("k".repeat(44));
    const s = await rows(res);
    expect(s.file).toBe(file);
    expect(s.restartNeeded).toBe(false);
    expect(s.of("PRODUCT_NAME")).toEqual({
      name: "PRODUCT_NAME",
      value: "Corner Bar",
      set: true,
      source: "file",
      secret: false,
      changeable: true,
    });
    // From the server's own .env: shown, not changeable here.
    expect(s.of("BACKUP_TIME")).toMatchObject({ value: "03:15", source: "env", changeable: false });
    expect(s.of("START_APP")).toMatchObject({ value: null, set: false, source: "default", changeable: true });
    expect(s.of("BETTER_AUTH_SECRET")).toEqual({
      name: "BETTER_AUTH_SECRET",
      value: null,
      set: true,
      source: "file",
      secret: true,
      changeable: false,
    });
    expect(s.of("DATABASE_URL")).toMatchObject({ value: null, set: false, secret: true });
    expect(s.of("TRUSTED_PROXIES")).toMatchObject({ changeable: false });
  });

  it("need the password typed again for a change or a download", async () => {
    for (const res of [
      await call("/server-settings", owner, "PUT", { values: { PRODUCT_NAME: "Mine" } }),
      await call("/server-settings/file", owner),
    ]) {
      expect(res.status).toBe(403);
      expect(((await res.json()) as { reauth?: boolean }).reauth).toBe(true);
    }
    expect(readSettingsFile(file).PRODUCT_NAME).toBe("Corner Bar");
  });

  it("write a change to the file, say a restart is needed, and log which settings changed but not their values", async () => {
    expect((await call("/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    const s = await rows(
      await call("/server-settings", owner, "PUT", { values: { PRODUCT_NAME: " Shifty Bar ", SESSION_IDLE_HOURS: "48", START_APP: "" } }),
    );
    expect(s.of("PRODUCT_NAME").value).toBe("Shifty Bar");
    expect(s.of("SESSION_IDLE_HOURS")).toMatchObject({ value: "48", source: "file" });
    expect(s.restartNeeded).toBe(true);
    expect(readSettingsFile(file)).toEqual({
      BASE_URL: BASE,
      BETTER_AUTH_SECRET: SECRET,
      FOODCOST_SEAL_KEY: "k".repeat(44),
      PRODUCT_NAME: "Shifty Bar",
      SESSION_IDLE_HOURS: "48",
    });
    const logged = (await listSecurityEvents(db, companyId, {})).find((e) => e.kind === "server_settings.changed");
    expect(logged?.detail).toEqual({ settings: "PRODUCT_NAME, SESSION_IDLE_HOURS" });
    // Clearing a setting takes it out of the file.
    await call("/server-settings", owner, "PUT", { values: { SESSION_IDLE_HOURS: "" } });
    expect(readSettingsFile(file).SESSION_IDLE_HOURS).toBeUndefined();
  });

  it("refuse what is set in .env, what isn't changeable, and a wrong value, and write nothing then", async () => {
    const before = readFileSync(file, "utf8");
    const refused = async (values: Record<string, unknown>, field: string) => {
      const res = await call("/server-settings", owner, "PUT", { values });
      expect(res.status, JSON.stringify(values)).toBe(400);
      expect(((await res.json()) as { field: string }).field).toBe(field);
    };
    await refused({ BACKUP_TIME: "04:00" }, "BACKUP_TIME");
    await refused({ BETTER_AUTH_SECRET: "x".repeat(40) }, "BETTER_AUTH_SECRET");
    await refused({ DATABASE_URL: "postgres://elsewhere" }, "DATABASE_URL");
    await refused({ TRUSTED_PROXIES: "0.0.0.0/0" }, "TRUSTED_PROXIES");
    await refused({ SESSION_MAX_DAYS: "0" }, "SESSION_MAX_DAYS");
    await refused({ BASE_URL: "not an address" }, "BASE_URL");
    await refused({ PRODUCT_NAME: "Bar\nBETTER_AUTH_SECRET=mine" }, "PRODUCT_NAME");
    await refused({ PRODUCT_NAME: 5 }, "PRODUCT_NAME");
    // One good value next to a bad one: nothing is written.
    await refused({ PRODUCT_NAME: "Fine", SESSION_MAX_DAYS: "999" }, "SESSION_MAX_DAYS");
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("hand the file itself to that owner, as a download nobody caches", async () => {
    const res = await call("/server-settings/file", owner);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="foodcost.env"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe(readFileSync(file, "utf8"));
    expect((await listSecurityEvents(db, companyId, {})).some((e) => e.kind === "server_settings.downloaded")).toBe(true);
  });
});
