import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest } from "@foodcost/db";
import type { ApiPost, TokenPost } from "@foodcost/mail";
import { fakeSmtp, testCertificate } from "../../../packages/mail/test/fake-smtp.ts";
import { createApp } from "../src/app.ts";
import { mergeSettings, readSettingsFile, writeSettingsFile } from "../src/settings-file.ts";

/*
 * Server settings, mail: the "Connect Microsoft" sign-in window. Microsoft's own pages are not here: the token
 * address is a stand-in that answers what Microsoft would, and the mail host is a small one that wants XOAUTH2.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const APP = "0ae18060-b5c3-43f8-921e-80a81985b2f5";
const file = join(mkdtempSync(join(tmpdir(), "fc-mail-oauth-")), "foodcost.env");
const SECRET = "y".repeat(40);
const CALLBACK = "/server-settings/mail-oauth/callback";

let call: (path: string, method?: string, body?: unknown, cookie?: string) => Promise<Response>;
let owner = "";
let db: ReturnType<typeof connect>;
let host: Awaited<ReturnType<typeof fakeSmtp>>;
const forms: Record<string, string>[] = [];
let tokenAnswer: { status: number; json: unknown } = { status: 200, json: {} };

const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const tokenPost: TokenPost = (_url, form) => {
  forms.push(form);
  return Promise.resolve(tokenAnswer);
};
const apiCalls: { url: string; auth: string | undefined; raw: string }[] = [];
const apiPost: ApiPost = (url, headers, body) => {
  apiCalls.push({ url, auth: headers.authorization, raw: (body as { raw: string }).raw });
  return Promise.resolve({ status: 200, json: {} });
};
const start = (extra: Record<string, unknown> = {}) =>
  call("/server-settings/mail-oauth/start", "POST", { clientId: APP, account: "Bistro@Hotmail.com", ...extra });
const stateOf = async (res: Response) => new URL(((await res.json()) as { url: string }).url).searchParams.get("state")!;
const view = async () =>
  ((await (await call("/server-settings")).json()) as { mailOauth: Record<string, unknown>; restartNeeded: boolean }).mailOauth;

beforeAll(async () => {
  host = await fakeSmtp({ starttls: true, encryptedOnly: true, oauth: { user: "bistro@hotmail.com", tokens: ["access-1"] } });
  writeSettingsFile(file, { BASE_URL: BASE, BETTER_AUTH_SECRET: SECRET, FOODCOST_SEAL_KEY: "k".repeat(44) });
  const { values: env, source, replaced } = mergeSettings({ SMTP_HOST: "" }, readSettingsFile(file));
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: SECRET, baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  const app = createApp({
    db,
    auth,
    baseURL: BASE,
    serverSettings: {
      file,
      env,
      source,
      replaced,
      mailExtras: { ca: testCertificate(), tokenPost, apiPost, connect: { host: "127.0.0.1", port: host.port } },
    },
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
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
}, 60_000);
afterAll(async () => {
  await host.close();
  await db.close();
});

describe("Connect Microsoft", () => {
  it("asks for the password again, and refuses an app id that is not one", async () => {
    const res = await start();
    expect(res.status).toBe(403);
    expect(((await res.json()) as { reauth?: boolean }).reauth).toBe(true);
    expect((await call("/confirm-password", "POST", { password: PASSWORD })).status).toBe(200);
    const bad = await start({ clientId: "not-an-id" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { field: string }).field).toBe("clientId");
    expect((await start({ account: "nobody" })).status).toBe(400);
    expect((await start({ authority: "elsewhere" })).status).toBe(400);
  });

  it("starts, takes the answer once, and keeps the refresh token in the settings file only", async () => {
    const res = await start();
    expect(res.status).toBe(200);
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe(`${BASE}/api/kitchen${CALLBACK}`);
    const state = url.searchParams.get("state")!;
    expect((await view()).waiting).toBe(true);

    // Not the state it made, and nobody signed in: nothing is saved.
    const wrong = await call(`${CALLBACK}?state=other&code=c`);
    expect(wrong.status).toBe(400);
    expect(readSettingsFile(file).MAIL_OAUTH_REFRESH_TOKEN).toBeUndefined();

    // The wrong state used the attempt up, so the right one needs a new start.
    const second = await stateOf(await start());
    expect((await call(`${CALLBACK}?state=${second}&code=c`, "GET", undefined, "")).status).toBe(401);
    const third = await stateOf(await start());
    tokenAnswer = {
      status: 200,
      json: { refresh_token: "refresh-1", access_token: "x", id_token: idToken({ email: "bistro@hotmail.com" }) },
    };
    const done = await call(`${CALLBACK}?state=${third}&code=the-code`);
    expect(done.status).toBe(200);
    expect(done.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await done.text()).not.toContain("refresh-1");
    expect(forms.at(-1)).toMatchObject({ grant_type: "authorization_code", code: "the-code", client_id: APP });
    expect(state).not.toBe(third);
    expect(readSettingsFile(file)).toMatchObject({
      MAIL_OAUTH_CLIENT_ID: APP,
      MAIL_OAUTH_ACCOUNT: "bistro@hotmail.com",
      MAIL_OAUTH_REFRESH_TOKEN: "refresh-1",
      MAIL_OAUTH_AUTHORITY: "consumers",
    });
    // A second try with the same state finds nothing waiting.
    expect((await call(`${CALLBACK}?state=${third}&code=the-code`)).status).toBe(400);
  });

  it("shows the connection without any token, and tests the mail through the account", async () => {
    const shown = await call("/server-settings");
    const text = await shown.text();
    expect(text).not.toContain("refresh-1");
    const json = JSON.parse(text) as { mailOauth: Record<string, unknown>; mail: { saved: { passwordSet: boolean; user: string } } };
    expect(json.mailOauth).toMatchObject({ account: "bistro@hotmail.com", clientId: APP, authority: "consumers", secretSet: false });
    expect(json.mail.saved).toMatchObject({ user: "bistro@hotmail.com", passwordSet: true });
    tokenAnswer = { status: 200, json: { access_token: "access-1", expires_in: 3600, refresh_token: "refresh-2" } };
    const sent = await call("/server-settings/mail-test", "POST", { send: true });
    expect(sent.status).toBe(200);
    expect(host.mails).toHaveLength(1);
    expect(host.mails[0]!.encrypted).toBe(true);
    expect(forms.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    // The newer token Microsoft handed back is kept, and is no reason to ask for a restart.
    expect(readSettingsFile(file).MAIL_OAUTH_REFRESH_TOKEN).toBe("refresh-2");
  });

  it("takes the connection away again", async () => {
    expect((await call("/server-settings/mail-oauth", "DELETE")).status).toBe(200);
    const left = readSettingsFile(file);
    expect(Object.keys(left).filter((k) => k.startsWith("MAIL_OAUTH_"))).toEqual([]);
    expect((await view()).account).toBeNull();
  });
});

describe("Connect Google", () => {
  const GID = "1234567890-abcdefg.apps.googleusercontent.com";
  it("asks for the client secret, signs in at Google and sends a test mail through the Gmail API", async () => {
    const noSecret = await start({ provider: "google", clientId: GID, account: "bistro@gmail.com" });
    expect(noSecret.status).toBe(400);
    expect(((await noSecret.json()) as { field: string }).field).toBe("clientSecret");
    expect((await start({ provider: "google", clientId: APP, clientSecret: "s", account: "bistro@gmail.com" })).status).toBe(400);

    const res = await start({ provider: "google", clientId: GID, clientSecret: "GOCSPX-s", account: "bistro@gmail.com" });
    expect(res.status).toBe(200);
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("access_type")).toBe("offline");
    tokenAnswer = { status: 200, json: { refresh_token: "refresh-g", id_token: idToken({ email: "bistro@gmail.com" }) } };
    const done = await call(`${CALLBACK}?state=${url.searchParams.get("state")}&code=gc`);
    expect(done.status).toBe(200);
    expect(forms.at(-1)).toMatchObject({ client_secret: "GOCSPX-s", client_id: GID });
    expect(readSettingsFile(file)).toMatchObject({
      MAIL_OAUTH_PROVIDER: "google",
      MAIL_OAUTH_ACCOUNT: "bistro@gmail.com",
      MAIL_OAUTH_REFRESH_TOKEN: "refresh-g",
    });
    const text = await (await call("/server-settings")).text();
    expect(text).not.toContain("refresh-g");
    expect(text).not.toContain("GOCSPX-s");
    expect(JSON.parse(text).mailOauth).toMatchObject({ provider: "google", account: "bistro@gmail.com", secretSet: true });

    tokenAnswer = { status: 200, json: { access_token: "g-access", expires_in: 3600 } };
    const sent = await call("/server-settings/mail-test", "POST", { send: true });
    expect(sent.status).toBe(200);
    expect(apiCalls).toHaveLength(1);
    expect(apiCalls[0]).toMatchObject({ url: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", auth: "Bearer g-access" });
    expect(Buffer.from(apiCalls[0]!.raw, "base64url").toString("utf8")).toMatch(/^To: owner@example\.com/im);
    expect((await call("/server-settings/mail-oauth", "DELETE")).status).toBe(200);
  });
});
