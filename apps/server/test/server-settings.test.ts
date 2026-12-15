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
 * password typed again for a change or a download. What the server's own .env sets can be changed too: the
 * file then holds the value and names the setting as set on the screen. A secret is never sent or changed.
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
  const {
    values: env,
    source,
    replaced,
  } = mergeSettings({ BACKUP_TIME: "03:15", PORT: "3000", TZ: "Europe/Brussels" }, readSettingsFile(file));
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
  const app = createApp({ db, auth, baseURL: BASE, serverSettings: { file, env, source, replaced } });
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
  // (Only an owner can make a business now, so the first owner makes it and hands it over.)
  const second = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Second", slug: "second", country: "BE", currency: "EUR" },
  });
  const otherId = (
    (await db.kysely
      .selectFrom("users" as never)
      .select("id" as never)
      .where("email" as never, "=", "other@example.com" as never)
      .executeTakeFirstOrThrow()) as unknown as { id: string }
  ).id;
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: owner }), body: { organizationId: companyId } });
  await auth.api.addMember({ body: { userId: otherId, role: "owner", organizationId: second!.id } });
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: other }), body: { organizationId: second!.id } });
});

type Row = {
  name: string;
  value: string | null;
  set: boolean;
  source: string;
  secret: boolean;
  changeable: boolean;
  envValue: string | null;
};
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
      envValue: null,
    });
    // From the server's own .env: shown with what it says there, and changeable here.
    expect(s.of("BACKUP_TIME")).toMatchObject({ value: "03:15", source: "env", changeable: true, envValue: "03:15" });
    expect(s.of("TZ")).toMatchObject({ value: "Europe/Brussels", source: "env", changeable: true });
    expect(s.of("START_APP")).toMatchObject({ value: null, set: false, source: "default", changeable: true, envValue: null });
    expect(s.of("BETTER_AUTH_SECRET")).toEqual({
      name: "BETTER_AUTH_SECRET",
      value: null,
      set: true,
      source: "file",
      secret: true,
      changeable: false,
      envValue: null,
    });
    expect(s.of("DATABASE_URL")).toMatchObject({ value: null, set: false, secret: true });
    expect(s.of("TRUSTED_PROXIES")).toMatchObject({ changeable: true });
    expect(s.of("PORT")).toMatchObject({ changeable: false });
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
    // The proxies in front of the server are written tidied, and empty takes them out again.
    expect((await call("/server-settings", owner, "PUT", { values: { TRUSTED_PROXIES: " 172.18.0.0/16, 10.0.0.5 " } })).status).toBe(200);
    expect(readSettingsFile(file).TRUSTED_PROXIES).toBe("172.18.0.0/16,10.0.0.5");
    await call("/server-settings", owner, "PUT", { values: { TRUSTED_PROXIES: "" } });
    expect(readSettingsFile(file).TRUSTED_PROXIES).toBeUndefined();
  });

  it("take a change to what the .env sets: the file holds it and names it, and the way back takes both out", async () => {
    const before = readSettingsFile(file);
    let s = await rows(await call("/server-settings", owner, "PUT", { values: { BACKUP_TIME: "04:00", TZ: "Europe/Amsterdam" } }));
    expect(s.of("BACKUP_TIME")).toMatchObject({ value: "04:00", source: "file", changeable: true, envValue: "03:15" });
    expect(readSettingsFile(file)).toEqual({ ...before, BACKUP_TIME: "04:00", TZ: "Europe/Amsterdam", SET_ON_SCREEN: "BACKUP_TIME,TZ" });
    // The next start uses the file's value for these, and still the environment's for the rest.
    const next = mergeSettings({ BACKUP_TIME: "03:15", PORT: "3000", TZ: "Europe/Brussels" }, readSettingsFile(file));
    expect(next.values).toMatchObject({ BACKUP_TIME: "04:00", TZ: "Europe/Amsterdam", PORT: "3000" });
    expect(next.replaced).toEqual({ BACKUP_TIME: "03:15", TZ: "Europe/Brussels" });
    // The same value again changes nothing.
    await call("/server-settings", owner, "PUT", { values: { BACKUP_TIME: "04:00" } });
    expect(readSettingsFile(file).SET_ON_SCREEN).toBe("BACKUP_TIME,TZ");
    // Back to the .env: its own value typed again, or nothing at all.
    s = await rows(await call("/server-settings", owner, "PUT", { values: { BACKUP_TIME: "03:15" } }));
    expect(s.of("BACKUP_TIME")).toMatchObject({ value: "03:15", source: "env", envValue: "03:15" });
    expect(readSettingsFile(file).SET_ON_SCREEN).toBe("TZ");
    s = await rows(await call("/server-settings", owner, "PUT", { values: { TZ: "" } }));
    expect(s.of("TZ")).toMatchObject({ value: "Europe/Brussels", source: "env" });
    expect(readSettingsFile(file)).toEqual(before);
    // A wrong value for what the .env sets is refused like any other.
    expect((await call("/server-settings", owner, "PUT", { values: { BACKUP_TIME: "25:00" } })).status).toBe(400);
    expect(readSettingsFile(file)).toEqual(before);
  });

  it("refuse what isn't changeable and a wrong value, and write nothing then", async () => {
    const before = readFileSync(file, "utf8");
    const refused = async (values: Record<string, unknown>, field: string) => {
      const res = await call("/server-settings", owner, "PUT", { values });
      expect(res.status, JSON.stringify(values)).toBe(400);
      expect(((await res.json()) as { field: string }).field).toBe(field);
    };
    await refused({ FOODCOST_SEAL_KEY: "s".repeat(44) }, "FOODCOST_SEAL_KEY");
    await refused({ SET_ON_SCREEN: "BETTER_AUTH_SECRET" }, "SET_ON_SCREEN");
    await refused({ PORT: "80" }, "PORT");
    await refused({ BETTER_AUTH_SECRET: "x".repeat(40) }, "BETTER_AUTH_SECRET");
    await refused({ DATABASE_URL: "postgres://elsewhere" }, "DATABASE_URL");
    // Proxies: a range of every address, a typing mistake and a name are refused; nothing would start with them or be safe.
    await refused({ TRUSTED_PROXIES: "0.0.0.0/0" }, "TRUSTED_PROXIES");
    await refused({ TRUSTED_PROXIES: "::/0" }, "TRUSTED_PROXIES");
    await refused({ TRUSTED_PROXIES: "172.18.0.0/33" }, "TRUSTED_PROXIES");
    await refused({ TRUSTED_PROXIES: "proxy.local" }, "TRUSTED_PROXIES");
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

  it("take a mail password that is never sent back, keep it out of the log, and drop it when the mail host changes", async () => {
    const before = readSettingsFile(file);
    const put = (body: Record<string, unknown>) => call("/server-settings", owner, "PUT", body);
    const refused = async (mailPassword: unknown) => {
      const res = await put({ mailPassword });
      expect(res.status, JSON.stringify(mailPassword)).toBe(400);
      expect(readSettingsFile(file)).toEqual(before);
      return (await res.json()) as { field?: string };
    };
    // What the file could not give back as typed is refused, and so is anything but text.
    for (const bad of ["two\nlines", " starts with a space", '"quoted"', "x".repeat(501)])
      expect((await refused(bad)).field).toBe("SMTP_PASSWORD");
    await refused(5);

    const res = await put({
      values: { SMTP_HOST: "smtp.example.com", SMTP_USER: "bistro", SMTP_FROM: "noreply@example.com" },
      mailPassword: "p4ss word=#1",
    });
    expect(res.status).toBe(200);
    expect(await res.clone().text()).not.toContain("p4ss word=#1");
    let s = await rows(res);
    expect(s.of("SMTP_PASSWORD")).toEqual({
      name: "SMTP_PASSWORD",
      value: null,
      set: true,
      source: "file",
      secret: true,
      changeable: false,
      envValue: null,
      writable: true,
    });
    // Read back exactly as typed, which is what the next start and the mail test use.
    expect(readSettingsFile(file).SMTP_PASSWORD).toBe("p4ss word=#1");
    const events = await listSecurityEvents(db, companyId, {});
    expect(JSON.stringify(events)).not.toContain("p4ss word");
    expect(events.some((e) => e.kind === "server_settings.changed" && JSON.stringify(e.detail).includes("SMTP_PASSWORD"))).toBe(true);
    // Other mail settings leave it; another mail host does not get it.
    await put({ values: { SMTP_PORT: "2525" } });
    expect(readSettingsFile(file).SMTP_PASSWORD).toBe("p4ss word=#1");
    s = await rows(await put({ values: { SMTP_HOST: "mail.elsewhere.example" } }));
    expect(readSettingsFile(file).SMTP_PASSWORD).toBeUndefined();
    expect(s.of("SMTP_PASSWORD")).toMatchObject({ set: false, writable: true });
    // Typed together with the new host, it is kept; an empty one takes it away.
    await put({ values: { SMTP_HOST: "smtp.example.com" }, mailPassword: "again" });
    expect(readSettingsFile(file).SMTP_PASSWORD).toBe("again");
    await put({ mailPassword: "" });
    expect(readSettingsFile(file).SMTP_PASSWORD).toBeUndefined();
    // Still no secret through the list of values.
    expect((await put({ values: { SMTP_PASSWORD: "x" } })).status).toBe(400);
    await put({ values: { SMTP_HOST: "", SMTP_USER: "", SMTP_FROM: "", SMTP_PORT: "" } });
    expect(readSettingsFile(file)).toEqual(before);
  });
});
