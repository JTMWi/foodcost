import { describe, expect, it } from "vitest";
import {
  checkMail,
  createMailer,
  explainMailError,
  finishSignIn,
  mailConfigOf,
  signInAddress,
  type ApiPost,
  type TokenPost,
} from "../src/index.ts";

/* Sending through a Google account: the Gmail API gets the finished message; no mail host is involved. */
const ID = "1234567890-abcdefg.apps.googleusercontent.com";
const env = {
  MAIL_OAUTH_PROVIDER: "google",
  MAIL_OAUTH_CLIENT_ID: ID,
  MAIL_OAUTH_CLIENT_SECRET: "GOCSPX-secret",
  MAIL_OAUTH_ACCOUNT: "Bistro@Gmail.com",
  MAIL_OAUTH_REFRESH_TOKEN: "refresh-g",
};
const tokens =
  (answer: { status: number; json: unknown }, seen: Record<string, string>[] = []): TokenPost =>
  (_u, form) => {
    seen.push(form);
    return Promise.resolve(answer);
  };

describe("Google account, settings", () => {
  it("reads the connection, and wants the secret and a Google client ID", () => {
    const c = mailConfigOf(env)!;
    expect(c).toMatchObject({ host: "gmail.googleapis.com", port: 443, user: "Bistro@Gmail.com", from: "Bistro@Gmail.com" });
    expect(c.oauth).toMatchObject({ provider: "google", clientId: ID, clientSecret: "GOCSPX-secret", refreshToken: "refresh-g" });
    expect(() => mailConfigOf({ ...env, MAIL_OAUTH_CLIENT_ID: "0ae18060-b5c3-43f8-921e-80a81985b2f5" })).toThrow(
      "client ID of your Google app",
    );
    expect(() => mailConfigOf({ ...env, MAIL_OAUTH_CLIENT_SECRET: "" })).toThrow("needed for a Google app");
    expect(() => mailConfigOf({ ...env, MAIL_OAUTH_PROVIDER: "yahoo" })).toThrow('"microsoft" or "google"');
  });
});

describe("Google account, sending", () => {
  it("writes the message out and posts it to the Gmail API with a bearer token, renewing once on a 401", async () => {
    const forms: Record<string, string>[] = [];
    const calls: { url: string; headers: Record<string, string>; body: { raw: string } }[] = [];
    const answers = [401, 200];
    const apiPost: ApiPost = (url, headers, body) => {
      calls.push({ url, headers, body: body as { raw: string } });
      return Promise.resolve({ status: answers.shift() ?? 200, json: {} });
    };
    let n = 0;
    const tokenPost: TokenPost = (_u, form) => {
      forms.push(form);
      return Promise.resolve({ status: 200, json: { access_token: `access-${++n}`, expires_in: 3600 } });
    };
    const mailer = createMailer(mailConfigOf(env)!, { tokenPost, apiPost });
    await mailer.send({ to: "cook@example.com", subject: "Roster\r\nBcc: x@y.z", text: "Hello" });
    expect(forms[0]).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "refresh-g",
      client_id: ID,
      client_secret: "GOCSPX-secret",
    });
    expect(forms[0]).not.toHaveProperty("scope");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(calls[0]!.headers.authorization).toBe("Bearer access-1");
    expect(calls[1]!.headers.authorization).toBe("Bearer access-2");
    const message = Buffer.from(calls[1]!.body.raw, "base64url").toString("utf8");
    expect(message).toMatch(/^From: Bistro@Gmail\.com/im);
    expect(message).toMatch(/^To: cook@example\.com/im);
    expect(message).toContain("Hello");
    // A line break in the subject never makes a header of its own.
    expect(message).not.toMatch(/^Bcc:/im);
    expect(mailer.last!()).toMatchObject({ ok: true });
  });

  it("says what Google said, without a token, and to connect again when it is a 401", async () => {
    const tokenPost = tokens({ status: 200, json: { access_token: "a", expires_in: 3600 } });
    const apiPost: ApiPost = () =>
      Promise.resolve({
        status: 403,
        json: {
          error: { message: "Gmail API has not been used in project 123 before or it is disabled.\nMore", status: "PERMISSION_DENIED" },
        },
      });
    const mailer = createMailer(mailConfigOf(env)!, { tokenPost, apiPost });
    await expect(mailer.send({ to: "cook@example.com", subject: "x", text: "y" })).rejects.toThrow(
      /Google refused the mail \(403: Gmail API has not been used/,
    );
    const reason = mailer.last!()!.reason!;
    expect(reason).toContain("Gmail API is switched on");
    expect(reason).not.toContain("access");
    const gone = createMailer(mailConfigOf(env)!, {
      tokenPost: tokens({ status: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked.\nTrace" } }),
      apiPost,
    });
    await expect(gone.send({ to: "cook@example.com", subject: "x", text: "y" })).rejects.toThrow(
      "Google refused the saved sign-in while sending mail (invalid_grant: Token has been expired or revoked.). Connect Google again.",
    );
    expect(explainMailError(new Error("Google refused the mail (401)."), mailConfigOf(env)!).reason).toContain("Connect Google");
  });

  it("checks the sign-in without sending, and will not send without a way to ask Google", async () => {
    const seen: Record<string, string>[] = [];
    let posted = 0;
    const apiPost: ApiPost = () => ((posted += 1), Promise.resolve({ status: 200, json: {} }));
    await checkMail(mailConfigOf(env)!, { tokenPost: tokens({ status: 200, json: { access_token: "a", expires_in: 60 } }, seen), apiPost });
    expect(seen).toHaveLength(1);
    expect(posted).toBe(0);
    await expect(
      checkMail(mailConfigOf(env)!, { tokenPost: tokens({ status: 400, json: { error: "invalid_client" } }), apiPost }),
    ).rejects.toThrow("Google refused the saved sign-in");
    expect(() => createMailer(mailConfigOf(env)!, { tokenPost: tokens({ status: 200, json: {} }) })).toThrow("no way to ask Google");
  });
});

describe("Google account, the sign-in", () => {
  it("builds Google's page with offline access and the send-only scope", () => {
    const url = new URL(
      signInAddress({
        provider: "google",
        clientId: ID,
        authority: "consumers",
        redirectUri: "https://food.example.com/api/kitchen/server-settings/mail-oauth/callback",
        state: "st",
        verifier: "v",
        loginHint: "bistro@gmail.com",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: ID,
      access_type: "offline",
      prompt: "consent select_account",
      scope: "https://www.googleapis.com/auth/gmail.send openid email",
      code_challenge_method: "S256",
    });
  });
  it("trades the code at Google's token address and reads the address from the id token", async () => {
    const idToken = `h.${Buffer.from(JSON.stringify({ email: "Bistro@Gmail.com" })).toString("base64url")}.s`;
    const calls: { url: string; form: Record<string, string> }[] = [];
    const got = await finishSignIn(
      {
        provider: "google",
        clientId: ID,
        authority: "consumers",
        redirectUri: "https://x/cb",
        verifier: "v",
        code: "c",
        clientSecret: "s",
      },
      (url, form) => (calls.push({ url, form }), Promise.resolve({ status: 200, json: { refresh_token: "r", id_token: idToken } })),
    );
    expect(got).toEqual({ refreshToken: "r", address: "bistro@gmail.com" });
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0]!.form).toMatchObject({ grant_type: "authorization_code", client_secret: "s" });
    await expect(
      finishSignIn(
        {
          provider: "google",
          clientId: ID,
          authority: "consumers",
          redirectUri: "https://x/cb",
          verifier: "v",
          code: "c",
          clientSecret: "s",
        },
        () => Promise.resolve({ status: 200, json: { access_token: "a" } }),
      ),
    ).rejects.toThrow(/Third-party access/);
  });
});
