import { afterEach, describe, expect, it } from "vitest";
import {
  addressInIdToken,
  challengeOf,
  checkMail,
  createMailer,
  finishSignIn,
  mailConfigOf,
  signInAddress,
  type MailConfig,
  type TokenPost,
} from "../src/index.ts";
import { fakeSmtp, testCertificate } from "./fake-smtp.ts";

let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.map((c) => c()));
  closers = [];
});

const APP = "0ae18060-b5c3-43f8-921e-80a81985b2f5";
const connected = {
  MAIL_OAUTH_CLIENT_ID: APP,
  MAIL_OAUTH_ACCOUNT: "Bistro@Hotmail.com",
  MAIL_OAUTH_REFRESH_TOKEN: "refresh-1",
};
/** The connected account's settings, pointed at the fake host instead of Microsoft's (the host the screen shows stays Microsoft's). */
const toFake = (config: MailConfig, port: number): MailConfig => ({ ...config, host: "127.0.0.1", port });
const answer =
  (json: unknown, status = 200) =>
  () =>
    Promise.resolve({ status, json });

describe("a connected Microsoft account", () => {
  it("sends through Microsoft's host as the account itself, whatever SMTP_* says", () => {
    const config = mailConfigOf({ ...connected, SMTP_HOST: "other", SMTP_FROM: "x@y.co", SMTP_USER: "u", SMTP_PASSWORD: "p" });
    expect(config).toEqual({
      host: "smtp-mail.outlook.com",
      port: 587,
      security: "starttls",
      user: "Bistro@Hotmail.com",
      password: null,
      from: "Bistro@Hotmail.com",
      oauth: { provider: "microsoft", clientId: APP, clientSecret: null, authority: "consumers", refreshToken: "refresh-1" },
    });
  });
  it("is plain SMTP again without a refresh token, and says what is wrong with a half-set connection", () => {
    expect(mailConfigOf({ ...connected, MAIL_OAUTH_REFRESH_TOKEN: "" })).toBeNull();
    expect(() => mailConfigOf({ ...connected, MAIL_OAUTH_CLIENT_ID: "nope" })).toThrow("MAIL_OAUTH_CLIENT_ID");
    expect(() => mailConfigOf({ ...connected, MAIL_OAUTH_ACCOUNT: "nobody" })).toThrow("MAIL_OAUTH_ACCOUNT");
    expect(() => mailConfigOf({ ...connected, MAIL_OAUTH_AUTHORITY: "evil.example" })).toThrow("MAIL_OAUTH_AUTHORITY");
    expect(mailConfigOf({ ...connected, MAIL_OAUTH_AUTHORITY: "Common", MAIL_OAUTH_CLIENT_SECRET: " s " })?.oauth).toMatchObject({
      authority: "common",
      clientSecret: "s",
    });
  });

  it("trades the refresh token for an access token once, signs in with it and keeps a newer refresh token", async () => {
    const host = await fakeSmtp({ starttls: true, encryptedOnly: true, oauth: { user: "Bistro@Hotmail.com", tokens: ["access-1"] } });
    closers.push(host.close);
    const calls: { url: string; form: Record<string, string> }[] = [];
    const tokenPost: TokenPost = (url, form) => {
      calls.push({ url, form });
      return Promise.resolve({ status: 200, json: { access_token: "access-1", expires_in: 3600, refresh_token: "refresh-2" } });
    };
    const kept: string[] = [];
    const mailer = createMailer(toFake(mailConfigOf(connected)!, host.port), {
      ca: testCertificate(),
      tokenPost,
      onRefreshToken: (t) => kept.push(t),
    });
    await mailer.send({ to: "cook@example.com", subject: "Roster", text: "Hello" });
    await mailer.send({ to: "cook@example.com", subject: "Roster 2", text: "Hello again" });
    expect(host.mails).toHaveLength(2);
    expect(host.mails[0]).toMatchObject({ from: "Bistro@hotmail.com", to: ["cook@example.com"], encrypted: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/token");
    expect(calls[0]!.form).toMatchObject({
      client_id: APP,
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      scope: "https://outlook.office.com/SMTP.Send offline_access",
    });
    expect(calls[0]!.form).not.toHaveProperty("client_secret");
    expect(kept).toEqual(["refresh-2"]);
  });

  it("sends the app's secret when it has one", async () => {
    const host = await fakeSmtp({ starttls: true, oauth: { user: "Bistro@Hotmail.com", tokens: ["a"] } });
    closers.push(host.close);
    let form: Record<string, string> = {};
    const config = toFake(mailConfigOf({ ...connected, MAIL_OAUTH_CLIENT_SECRET: "shh" })!, host.port);
    await checkMail(config, {
      ca: testCertificate(),
      tokenPost: (_u, f) => ((form = f), Promise.resolve({ status: 200, json: { access_token: "a", expires_in: 3600 } })),
    });
    expect(form.client_secret).toBe("shh");
  });

  it("asks for a new token when the host refuses the old one", async () => {
    const host = await fakeSmtp({ starttls: true, oauth: { user: "Bistro@Hotmail.com", tokens: ["fresh"] } });
    closers.push(host.close);
    let n = 0;
    const mailer = createMailer(toFake(mailConfigOf(connected)!, host.port), {
      ca: testCertificate(),
      tokenPost: () => Promise.resolve({ status: 200, json: { access_token: ++n === 1 ? "stale" : "fresh", expires_in: 3600 } }),
    });
    await mailer.send({ to: "cook@example.com", subject: "s", text: "t" });
    expect(n).toBe(2);
    expect(host.mails).toHaveLength(1);
  });

  it("says to connect again when Microsoft refuses the saved sign-in, without a token or a trace id in the words", async () => {
    const host = await fakeSmtp({ starttls: true, oauth: { user: "Bistro@Hotmail.com", tokens: ["x"] } });
    closers.push(host.close);
    const mailer = createMailer(toFake(mailConfigOf(connected)!, host.port), {
      ca: testCertificate(),
      tokenPost: answer(
        {
          error: "invalid_grant",
          error_description: "AADSTS70000: The refresh token has expired.\r\nTrace ID: abc\r\nCorrelation ID: def",
          refresh_token: "must-not-appear",
        },
        400,
      ),
    });
    await expect(mailer.send({ to: "cook@example.com", subject: "s", text: "t" })).rejects.toThrow();
    const last = mailer.last!()!;
    expect(last.ok).toBe(false);
    expect(last.reason).toContain("Connect Microsoft");
    expect(last.reason).not.toMatch(/Trace ID|must-not-appear/);
  });

  it("will not send without a way to ask Microsoft", () => {
    expect(() => createMailer(mailConfigOf(connected)!)).toThrow("no way to ask Microsoft");
  });
});

describe("the sign-in", () => {
  it("builds Microsoft's page with PKCE, the state and the right scope", () => {
    const url = new URL(
      signInAddress({
        clientId: APP,
        authority: "consumers",
        redirectUri: "https://food.example.com/api/kitchen/server-settings/mail-oauth/callback",
        state: "st",
        verifier: "verifier-value",
        loginHint: "bistro@hotmail.com",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: APP,
      response_type: "code",
      state: "st",
      code_challenge: challengeOf("verifier-value"),
      code_challenge_method: "S256",
      login_hint: "bistro@hotmail.com",
      scope: "https://outlook.office.com/SMTP.Send offline_access openid email",
    });
    // The PKCE example from RFC 7636.
    expect(challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it("trades the code for a refresh token and reads the address from the id token", async () => {
    const idToken = `h.${Buffer.from(JSON.stringify({ email: "Bistro@Hotmail.com" })).toString("base64url")}.s`;
    let form: Record<string, string> = {};
    const got = await finishSignIn(
      { clientId: APP, authority: "consumers", redirectUri: "https://x/cb", verifier: "v", code: "the-code", clientSecret: null },
      (_u, f) => ((form = f), Promise.resolve({ status: 200, json: { refresh_token: "r", id_token: idToken } })),
    );
    expect(got).toEqual({ refreshToken: "r", address: "bistro@hotmail.com" });
    expect(form).toMatchObject({ grant_type: "authorization_code", code: "the-code", code_verifier: "v", redirect_uri: "https://x/cb" });
    expect(addressInIdToken("garbage")).toBeNull();
    expect(addressInIdToken(`h.${Buffer.from(JSON.stringify({ preferred_username: "a@b.co" })).toString("base64url")}.s`)).toBe("a@b.co");
  });
  it("refuses an answer with no refresh token, and a refused code", async () => {
    const base = {
      clientId: APP,
      authority: "consumers" as const,
      redirectUri: "https://x/cb",
      verifier: "v",
      code: "c",
      clientSecret: null,
    };
    await expect(finishSignIn(base, answer({ access_token: "a" }))).rejects.toThrow("nothing to keep");
    await expect(finishSignIn(base, answer({ error: "invalid_grant", error_description: "AADSTS54005: used" }, 400))).rejects.toThrow(
      /invalid_grant/,
    );
  });
});
