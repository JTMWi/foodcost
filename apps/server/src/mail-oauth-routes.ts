import type { Context, Hono } from "hono";
import { InputError } from "@foodcost/db";
import {
  clientIdOk,
  finishSignIn,
  isAddress,
  MICROSOFT_AUTHORITIES,
  randomToken,
  signInAddress,
  type MailExtras,
  type MicrosoftAuthority,
  type OAuthProvider,
} from "@foodcost/mail";
import type { Env, Kit } from "./route-kit.ts";
import { MAIL_OAUTH_NAMES, readSettingsFile, writeSettingsFile, type Env as Settings } from "./settings-file.ts";

/*
 * Connecting the mail to a Microsoft account with a sign-in window (ADR 0025, amendment of 2026-12-22). The owner of
 * the first business makes a small app in their own Microsoft account, types its ID here and presses Connect; a
 * window opens on Microsoft's sign-in page, and Microsoft sends the person back to `callback` with a one-time code.
 * The code is traded for a refresh token that is written to the settings file (never sent to a screen again).
 * Everything that can change the mail goes through the same keeper check and password step as Server settings.
 */
const PATH = "/server-settings/mail-oauth";
const CALLBACK = "/api/kitchen/server-settings/mail-oauth/callback";
const WAIT_MS = 10 * 60_000;

interface Pending {
  provider: OAuthProvider;
  state: string;
  verifier: string;
  clientId: string;
  clientSecret: string | null;
  authority: MicrosoftAuthority;
  account: string;
  redirectUri: string;
  expires: number;
}
interface Result {
  at: number;
  ok: boolean;
  /** Why it failed, for the screen. */
  reason: string | null;
  /** The account that signed in, when it did. */
  account: string | null;
}
/** What the screen needs to draw the Connect button, with nothing secret in it. */
export interface MailOauthView {
  /** Whose account is connected, or was typed last: microsoft or google. */
  provider: OAuthProvider | null;
  /** Where Microsoft sends the person back to: what the owner types into the app's redirect list. */
  redirectUri: string;
  /** Why that address would be refused by Microsoft (not https, say), or null. */
  redirectProblem: string | null;
  /** What the next start sends mail as, or null. */
  account: string | null;
  clientId: string | null;
  authority: MicrosoftAuthority | null;
  secretSet: boolean;
  /** What the running server sends mail as, or null (a connection made since the start needs a restart). */
  runningAs: string | null;
  /** The server's own .env sets the connection, so the buttons here can't change it. */
  inEnv: boolean;
  /** A window was opened and has not come back yet. */
  waiting: boolean;
  /** How the last try ended; kept while the server runs. */
  result: Result | null;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);
const html = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** http only for the machine itself: Microsoft refuses any other address that isn't https. */
export function redirectProblem(uri: string): string | null {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:") return null;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return null;
  } catch {
    /* falls through */
  }
  return "Microsoft and Google only send people back to an https address (or localhost). Open this server over https first, then connect.";
}

export function mailOauthRoutes(
  app: Hono<Env>,
  k: Kit,
  opts: {
    file: string;
    keeper: (c: Context<Env>) => Promise<boolean>;
    /** The environment as this start saw it, to tell whether someone's own .env sets the connection. */
    fromEnv: Settings;
    extras: MailExtras;
    /** The address of the mail the running server sends as, if connected. */
    runningAs: string | null;
  },
) {
  const { refuse, passwordAgain, body, log } = k;
  const redirectUri = `${k.baseURL.replace(/\/+$/, "")}${CALLBACK}`;
  const inEnv = Boolean(opts.fromEnv.MAIL_OAUTH_REFRESH_TOKEN?.trim());
  let pending: Pending | null = null;
  let result: Result | null = null;
  const live = () => (pending && pending.expires > Date.now() ? pending : null);

  function view(next: Settings): MailOauthView {
    const connected = Boolean(next.MAIL_OAUTH_REFRESH_TOKEN?.trim());
    const authority = next.MAIL_OAUTH_AUTHORITY?.trim().toLowerCase() as MicrosoftAuthority | undefined;
    const provider = next.MAIL_OAUTH_PROVIDER?.trim().toLowerCase();
    return {
      provider: provider === "google" ? "google" : next.MAIL_OAUTH_CLIENT_ID?.trim() ? "microsoft" : null,
      redirectUri,
      redirectProblem: redirectProblem(redirectUri),
      account: connected ? next.MAIL_OAUTH_ACCOUNT?.trim() || null : null,
      clientId: next.MAIL_OAUTH_CLIENT_ID?.trim() || null,
      authority: authority && MICROSOFT_AUTHORITIES.includes(authority) ? authority : null,
      secretSet: Boolean(next.MAIL_OAUTH_CLIENT_SECRET?.trim()),
      runningAs: opts.runningAs,
      inEnv,
      waiting: live() != null,
      result,
    };
  }

  const text = (v: unknown, field: string, max: number) => {
    if (v == null || v === "") return "";
    if (typeof v !== "string" || /[\r\n]/.test(v)) throw new InputError("Give this as one line of text.", field);
    if (v.length > max) throw new InputError(`Keep this to ${max} characters.`, field);
    return v.trim();
  };

  // Starts a sign-in: checks what was typed, remembers it for ten minutes and answers the address of Microsoft's page.
  app.post(`${PATH}/start`, async (c) => {
    if (!(await opts.keeper(c))) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    if (inEnv) throw new InputError("The connection is set in the server's own .env (MAIL_OAUTH_*). Change it there.");
    const input = await body<{ provider?: unknown; clientId?: unknown; clientSecret?: unknown; authority?: unknown; account?: unknown }>(c);
    const providerText = text(input.provider, "provider", 20).toLowerCase() || "microsoft";
    if (providerText !== "microsoft" && providerText !== "google") throw new InputError('Choose "microsoft" or "google".', "provider");
    const provider: OAuthProvider = providerText;
    const clientId = text(input.clientId, "clientId", 100);
    if (!clientIdOk(provider, clientId))
      throw new InputError(
        provider === "google"
          ? "Give the client ID of your Google app: digits, a dash and letters, ending in .apps.googleusercontent.com."
          : "Give the application (client) ID of your Microsoft app: five groups of letters and digits, like 0ae18060-b5c3-43f8-921e-80a81985b2f5.",
        "clientId",
      );
    const account = text(input.account, "account", 254).toLowerCase();
    if (!isAddress(account)) throw new InputError("Give the address of the account the mail should go out from.", "account");
    const authorityText = (
      provider === "google" ? "consumers" : text(input.authority, "authority", 20).toLowerCase() || "consumers"
    ) as MicrosoftAuthority;
    if (!MICROSOFT_AUTHORITIES.includes(authorityText))
      throw new InputError('Choose "consumers", "common" or "organizations".', "authority");
    const saved = readSettingsFile(opts.file);
    let clientSecret: string | null = text(input.clientSecret, "clientSecret", 500) || null;
    // Nothing typed keeps the secret already saved, but only for the same app.
    if (!clientSecret && saved.MAIL_OAUTH_CLIENT_ID === clientId) clientSecret = saved.MAIL_OAUTH_CLIENT_SECRET?.trim() || null;
    if (provider === "google" && !clientSecret)
      throw new InputError("A Google app needs its client secret: copy it from the Google Cloud console, Credentials.", "clientSecret");
    const problem = redirectProblem(redirectUri);
    if (problem) throw new InputError(problem);
    const state = randomToken(24);
    const verifier = randomToken(48);
    pending = {
      provider,
      state,
      verifier,
      clientId,
      clientSecret,
      authority: authorityText,
      account,
      redirectUri,
      expires: Date.now() + WAIT_MS,
    };
    result = null;
    return c.json({
      url: signInAddress({ provider, clientId, authority: authorityText, redirectUri, state, verifier, loginHint: account }),
    });
  });

  function page(c: Context<Env>, status: 200 | 400 | 403, ok: boolean, message: string) {
    c.header("Cache-Control", "no-store");
    // The address carries the one-time code; nothing on this page may repeat it to another site.
    c.header("Referrer-Policy", "no-referrer");
    // No script and no style: the page's own CSP allows neither.
    return c.html(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
        `<title>${ok ? "Connected" : "Not connected"}</title></head><body>` +
        `<h1>${ok ? "Connected" : "Not connected"}</h1><p>${html(message)}</p>` +
        `<p>${ok ? "Go back to Server settings to test it." : "Go back to Server settings and try again."}</p>` +
        `<p><a href="/admin/#server">Back to Server settings</a></p></body></html>`,
      status,
    );
  }

  // Where Microsoft sends the person back to. Only the person who started it, in the same browser, with the state it made.
  app.get(`${PATH}/callback`, async (c) => {
    if (!(await opts.keeper(c))) return page(c, 403, false, "Sign in as the owner of the first business, then connect again.");
    const mine = live();
    pending = null;
    const fail = async (why: string) => {
      result = { at: Date.now(), ok: false, reason: why, account: null };
      await log(c, "mail.oauth_failed");
      return page(c, 400, false, why);
    };
    if (!mine || c.req.query("state") !== mine.state)
      return fail("That sign-in was not started here, or it took longer than ten minutes. Press Connect again.");
    const denied = c.req.query("error");
    if (denied)
      return fail(
        denied === "access_denied"
          ? "You did not approve the sign-in. Press Connect and approve it to go on."
          : `${mine.provider === "google" ? "Google" : "Microsoft"} stopped the sign-in (${oneLine(denied)}${c.req.query("error_description") ? `: ${oneLine((c.req.query("error_description") ?? "").split("\n")[0] ?? "")}` : ""}).`,
      );
    const code = c.req.query("code");
    if (!code) return fail("Nothing came back to sign in with. Press Connect again.");
    try {
      const got = await finishSignIn(
        {
          clientId: mine.clientId,
          authority: mine.authority,
          redirectUri: mine.redirectUri,
          verifier: mine.verifier,
          code,
          clientSecret: mine.clientSecret,
        },
        opts.extras.tokenPost ??
          (() => {
            throw new Error("This server has no way to ask for a sign-in.");
          }),
      );
      const account = got.address && isAddress(got.address) ? got.address : mine.account;
      const inFile = readSettingsFile(opts.file);
      inFile.MAIL_OAUTH_PROVIDER = mine.provider;
      inFile.MAIL_OAUTH_CLIENT_ID = mine.clientId;
      inFile.MAIL_OAUTH_AUTHORITY = mine.authority;
      inFile.MAIL_OAUTH_ACCOUNT = account;
      inFile.MAIL_OAUTH_REFRESH_TOKEN = got.refreshToken;
      if (mine.clientSecret) inFile.MAIL_OAUTH_CLIENT_SECRET = mine.clientSecret;
      else delete inFile.MAIL_OAUTH_CLIENT_SECRET;
      writeSettingsFile(opts.file, inFile);
      result = { at: Date.now(), ok: true, reason: null, account };
      // Only that it happened; never the account, the app or a token.
      await log(c, "mail.oauth_connected");
      return page(c, 200, true, `Signed in as ${account}. The server will send mail through this account after the next restart.`);
    } catch (e) {
      return fail(oneLine((e as Error).message));
    }
  });

  // Takes the connection away: mail is off again, or goes back to SMTP_* where those are set, at the next start.
  app.delete(PATH, async (c) => {
    if (!(await opts.keeper(c))) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    if (inEnv) throw new InputError("The connection is set in the server's own .env (MAIL_OAUTH_*). Change it there.");
    const inFile = readSettingsFile(opts.file);
    let removed = false;
    for (const name of MAIL_OAUTH_NAMES)
      if (name in inFile) {
        delete inFile[name];
        removed = true;
      }
    if (removed) {
      writeSettingsFile(opts.file, inFile);
      await log(c, "mail.oauth_disconnected");
    }
    pending = null;
    result = null;
    return c.json({ ok: true });
  });

  return { view };
}
