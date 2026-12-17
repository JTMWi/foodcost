import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, listSecurityEvents, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest } from "@foodcost/db";
import { fakeSmtp, testCertificate } from "../../../packages/mail/test/fake-smtp.ts";
import { createApp } from "../src/app.ts";
import { mergeSettings, readSettingsFile, writeSettingsFile } from "../src/settings-file.ts";

/*
 * Server settings, mail: the security choice, the test of the saved settings (before the restart that would use
 * them) with the reason a failure gets, and the status the screen shows. The mail host is a small one in this
 * test; its password is set in the server's own .env, as on a real server.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const MAIL_PASSWORD = "mail-host-password-7";
const file = join(mkdtempSync(join(tmpdir(), "fc-server-mail-")), "foodcost.env");
const SECRET = "y".repeat(40);
const login = { user: "bistro", password: MAIL_PASSWORD };

let call: (path: string, method?: string, body?: unknown, cookie?: string) => Promise<Response>;
let owner = "";
let companyId = "";
let db: ReturnType<typeof connect>;
let strict: Awaited<ReturnType<typeof fakeSmtp>>;
let plain: Awaited<ReturnType<typeof fakeSmtp>>;

type Shown = { host: string; port: number; security: string; user: string | null; from: string; passwordSet: boolean };
type Mail = {
  now: Shown | null;
  saved: Shown | null;
  problem: string | null;
  lastCheck: {
    ok: boolean;
    reason: string | null;
    detail: string | null;
    sentTo: string | null;
    host: string;
    port: number;
    security: string;
    at: number;
  } | null;
  lastMail: unknown;
};
const mailOf = async (res: Response) => ((await res.json()) as { mail: Mail; restartNeeded: boolean }).mail;
const save = (values: Record<string, string>) => call("/server-settings", "PUT", { values });

beforeAll(async () => {
  // A host that takes mail only after STARTTLS and a sign-in, and one that offers no encryption at all.
  strict = await fakeSmtp({ starttls: true, encryptedOnly: true, login });
  plain = await fakeSmtp({ login });
  writeSettingsFile(file, { BASE_URL: BASE, BETTER_AUTH_SECRET: SECRET, FOODCOST_SEAL_KEY: "k".repeat(44) });
  const { values: env, source, replaced } = mergeSettings({ SMTP_PASSWORD: MAIL_PASSWORD, SMTP_HOST: "" }, readSettingsFile(file));
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: SECRET, baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  const app = createApp({
    db,
    auth,
    baseURL: BASE,
    serverSettings: { file, env, source, replaced, mailExtras: { ca: testCertificate() } },
  });
  call = async (path, method = "GET", body, cookie = owner) =>
    app.request(`${BASE}/api/kitchen${path}`, {
      method,
      headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = o.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = company!.id;
}, 60_000);
afterAll(async () => {
  await strict.close();
  await plain.close();
  await db.close();
});

describe("server settings, mail", () => {
  it("shows that no mail is sent, and asks for the password again before a test", async () => {
    expect(await mailOf(await call("/server-settings"))).toEqual({
      now: null,
      saved: null,
      problem: null,
      lastCheck: null,
      lastMail: null,
    });
    const res = await call("/server-settings/mail-test", "POST", {});
    expect(res.status).toBe(403);
    expect(((await res.json()) as { reauth?: boolean }).reauth).toBe(true);
    expect((await call("/confirm-password", "POST", { password: PASSWORD })).status).toBe(200);
    // Nothing saved yet: there is nothing to test.
    const none = await call("/server-settings/mail-test", "POST", {});
    expect(none.status).toBe(400);
    expect(((await none.json()) as { error: string }).error).toMatch(/No mail host is saved yet/);
  });

  it("refuses mail settings the next start would stop on, and a security it does not know", async () => {
    const refused = async (values: Record<string, string>, field: string, message: RegExp) => {
      const res = await save(values);
      expect(res.status, JSON.stringify(values)).toBe(400);
      const answer = (await res.json()) as { field: string; error: string };
      expect(answer.field).toBe(field);
      expect(answer.error).toMatch(message);
    };
    await refused({ SMTP_HOST: "127.0.0.1" }, "SMTP_FROM", /A mail host needs a sender address/);
    await refused(
      { SMTP_HOST: "127.0.0.1", SMTP_FROM: "noreply@example.com", SMTP_SECURITY: "ssl" },
      "SMTP_SECURITY",
      /"starttls", "tls" or "none"/,
    );
    expect(readSettingsFile(file).SMTP_HOST).toBeUndefined();
  });

  it("tests the saved settings before any restart: STARTTLS, the sign-in with the .env's password, then a test mail", async () => {
    const saved = await save({
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(strict.port),
      SMTP_SECURITY: "STARTTLS",
      SMTP_USER: "bistro",
      SMTP_FROM: "Bistro <noreply@example.com>",
    });
    expect(saved.status).toBe(200);
    expect(readSettingsFile(file).SMTP_SECURITY).toBe("starttls");
    const after = await mailOf(saved);
    // The running server still sends nothing; the saved settings are what a restart would use.
    expect(after.now).toBeNull();
    expect(after.saved).toEqual({
      host: "127.0.0.1",
      port: strict.port,
      security: "starttls",
      user: "bistro",
      from: "Bistro <noreply@example.com>",
      passwordSet: true,
    });

    const checked = await call("/server-settings/mail-test", "POST", {});
    expect(checked.status).toBe(200);
    const text = await checked.clone().text();
    expect(text).not.toContain(MAIL_PASSWORD);
    expect((await mailOf(checked)).lastCheck).toMatchObject({
      ok: true,
      reason: null,
      sentTo: null,
      host: "127.0.0.1",
      port: strict.port,
      security: "starttls",
    });
    expect(strict.seen).toEqual({ logins: 1, encrypted: 1 });
    expect(strict.mails).toHaveLength(0);

    const sent = await mailOf(await call("/server-settings/mail-test", "POST", { send: true }));
    expect(sent.lastCheck).toMatchObject({ ok: true, sentTo: "owner@example.com" });
    expect(strict.mails).toHaveLength(1);
    expect(strict.mails[0]).toMatchObject({ to: ["owner@example.com"], from: "noreply@example.com", encrypted: true });
    // The status is kept for the next look at the screen.
    expect((await mailOf(await call("/server-settings"))).lastCheck).toMatchObject({ ok: true, sentTo: "owner@example.com" });
    const logged = (await listSecurityEvents(db, companyId, {})).filter((e) => e.kind === "mail.test");
    expect(logged).toHaveLength(2);
    expect(logged[0]!.detail).toEqual({ host: "127.0.0.1" });
  });

  it("says why a test failed, as an answer that stays on the screen, and sends no password in the clear", async () => {
    // STARTTLS chosen, but this host does not offer it.
    await save({ SMTP_PORT: String(plain.port) });
    let check = (await mailOf(await call("/server-settings/mail-test", "POST", { send: true }))).lastCheck!;
    expect(check).toMatchObject({
      ok: false,
      sentTo: null,
      reason: `The mail host at 127.0.0.1, port ${plain.port} does not offer STARTTLS. Check the port (usually 587); on port 465 choose TLS.`,
    });
    expect(check.detail).toContain("502");
    expect(plain.seen.logins).toBe(0);
    expect(plain.mails).toHaveLength(0);

    // TLS from the start on a port that starts plain.
    await save({ SMTP_PORT: String(strict.port), SMTP_SECURITY: "tls" });
    check = (await mailOf(await call("/server-settings/mail-test", "POST", {}))).lastCheck!;
    expect(check.reason).toMatch(/does not start with an encrypted connection\. Choose STARTTLS/);

    // A wrong user name.
    await save({ SMTP_SECURITY: "starttls", SMTP_USER: "someone-else" });
    check = (await mailOf(await call("/server-settings/mail-test", "POST", {}))).lastCheck!;
    expect(check.reason).toMatch(/refused the user name or the password/);
    expect(JSON.stringify(check)).not.toContain(MAIL_PASSWORD);

    // No encryption, on a host that insists on it.
    await save({ SMTP_SECURITY: "none", SMTP_USER: "bistro" });
    check = (await mailOf(await call("/server-settings/mail-test", "POST", {}))).lastCheck!;
    expect(check.reason).toBe("The mail host wants an encrypted connection first. Choose STARTTLS instead of no encryption.");
    expect((await listSecurityEvents(db, companyId, {})).filter((e) => e.kind === "mail.test_failed")).toHaveLength(4);
  });

  it("tries what is typed before it is saved, saves nothing, and takes no setting outside the mail ones", async () => {
    // Saved: no encryption, which this host refuses. Typed: STARTTLS, which it takes.
    expect(readSettingsFile(file).SMTP_SECURITY).toBe("none");
    const before = JSON.stringify(readSettingsFile(file));
    const typed = await call("/server-settings/mail-test", "POST", { values: { SMTP_SECURITY: "starttls" } });
    expect(typed.status).toBe(200);
    expect((await mailOf(typed)).lastCheck).toMatchObject({ ok: true, security: "starttls", port: strict.port });
    expect(JSON.stringify(readSettingsFile(file))).toBe(before);
    // The saved settings are still tried when nothing is typed.
    expect((await mailOf(await call("/server-settings/mail-test", "POST", {}))).lastCheck).toMatchObject({ ok: false });
    // A typed mail password goes only into the try: a wrong one fails, and is not kept.
    // (This server's .env sets the password, so a typed one is refused like a save.)
    const pw = await call("/server-settings/mail-test", "POST", { mailPassword: "typed" });
    expect(pw.status).toBe(400);
    expect(((await pw.json()) as { field: string }).field).toBe("SMTP_PASSWORD");
    // A value that would be refused on save is refused here, with its field; another setting is not for this test.
    const bad = await call("/server-settings/mail-test", "POST", { values: { SMTP_SECURITY: "ssl" } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { field: string }).field).toBe("SMTP_SECURITY");
    const other = await call("/server-settings/mail-test", "POST", { values: { BACKUP_TIME: "03:00" } });
    expect(other.status).toBe(400);
    expect(((await other.json()) as { field: string }).field).toBe("BACKUP_TIME");
  });

  it("takes the choice to accept a self-signed certificate, and only true or false", async () => {
    expect((await save({ SMTP_SELF_SIGNED: "maybe" })).status).toBe(400);
    const res = await save({ SMTP_SELF_SIGNED: "true" });
    expect(res.status).toBe(200);
    expect(readSettingsFile(file).SMTP_SELF_SIGNED).toBe("true");
    expect(mergeSettings({}, readSettingsFile(file)).values.SMTP_SELF_SIGNED).toBe("true");
    await save({ SMTP_SELF_SIGNED: "" });
    expect(readSettingsFile(file).SMTP_SELF_SIGNED).toBeUndefined();
  });

  it("leaves a mail password the server's own .env sets to that .env", async () => {
    const res = await call("/server-settings", "PUT", { mailPassword: "another" });
    expect(res.status).toBe(400);
    expect((await res.json()) as { field: string; error: string }).toMatchObject({
      field: "SMTP_PASSWORD",
      error: expect.stringMatching(/Change it there/),
    });
    expect(readSettingsFile(file).SMTP_PASSWORD).toBeUndefined();
    const all = (await (await call("/server-settings")).json()) as { settings: { name: string; writable?: boolean; source: string }[] };
    expect(all.settings.find((s) => s.name === "SMTP_PASSWORD")).toMatchObject({ source: "env" });
    expect(all.settings.find((s) => s.name === "SMTP_PASSWORD")?.writable).toBeUndefined();
  });

  it("keeps the older SMTP_SECURE working until a security is chosen", async () => {
    await save({ SMTP_SECURITY: "", SMTP_SECURE: "true", SMTP_PORT: "" });
    expect((await mailOf(await call("/server-settings"))).saved).toMatchObject({ security: "tls", port: 465 });
    const chosen = await mailOf(await save({ SMTP_SECURITY: "starttls" }));
    expect(chosen.saved).toMatchObject({ security: "starttls", port: 587 });
    expect(readSettingsFile(file).SMTP_SECURE).toBe("true");
  });
});
