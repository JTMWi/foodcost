import { createHash, randomBytes } from "node:crypto";

/*
 * Signing in to a mail account instead of typing a password (ADR 0025, amendment of 2026-12-22). Only Microsoft
 * (Outlook.com, Hotmail, Microsoft 365; Google follows below, through the Gmail API): the owner makes a small app in their own Microsoft account, this
 * server asks the person to sign in once, keeps the refresh token the answer holds and trades it for a short-lived
 * access token each time mail goes out. The mail host still speaks SMTP; only the sign-in step changes (XOAUTH2).
 * Nothing here talks to the network by itself: the caller hands in `post`, which is the guarded one on the server.
 */
export const MICROSOFT_SMTP_HOST = "smtp-mail.outlook.com";
export const MICROSOFT_SMTP_PORT = 587;
/** What a sign-in may be for: personal accounts only, or personal and work or school accounts. */
export const MICROSOFT_AUTHORITIES = ["consumers", "common", "organizations"] as const;
export type MicrosoftAuthority = (typeof MICROSOFT_AUTHORITIES)[number];

/** Google mail goes through the Gmail API (the send-only permission does not work over SMTP), so there is no mail host to name. */
export const GOOGLE_API_HOST = "gmail.googleapis.com";
export const GOOGLE_API = `https://${GOOGLE_API_HOST}`;

export type OAuthProvider = "microsoft" | "google";
const LOGIN = "https://login.microsoftonline.com";
/** Sending only; `offline_access` is what makes the answer hold a refresh token. */
const SEND_SCOPE = "https://outlook.office.com/SMTP.Send offline_access";
const GOOGLE_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
/** The words and addresses that differ between the two. */
function endpoints(provider: OAuthProvider, authority: MicrosoftAuthority) {
  return provider === "google"
    ? {
        name: "Google",
        token: "https://oauth2.googleapis.com/token",
        authorize: "https://accounts.google.com/o/oauth2/v2/auth",
        sendScope: GOOGLE_SEND_SCOPE,
        signInScope: `${GOOGLE_SEND_SCOPE} openid email`,
      }
    : {
        name: "Microsoft",
        token: `${LOGIN}/${authority}/oauth2/v2.0/token`,
        authorize: `${LOGIN}/${authority}/oauth2/v2.0/authorize`,
        sendScope: SEND_SCOPE,
        signInScope: `${SEND_SCOPE} openid email`,
      };
}

/** What the keeper typed and the server keeps: all of it needed to trade the refresh token for access. */
export interface MailOAuth {
  provider: OAuthProvider;
  clientId: string;
  /** Empty for a Microsoft app made as a public client; Google always has one. */
  clientSecret: string | null;
  /** Microsoft only; Google has none. */
  authority: MicrosoftAuthority;
  refreshToken: string;
}
/** One form post to a token address; the answer is read as JSON. The server's is the guarded one. */
export type TokenPost = (url: string, form: Record<string, string>) => Promise<{ status: number; json: unknown }>;

export const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GOOGLE_CLIENT_ID = /^[0-9]+-[0-9a-z_]+\.apps\.googleusercontent\.com$/i;
/** Whether an app ID is spelled like one of that provider's. */
export const clientIdOk = (provider: OAuthProvider, id: string) => (provider === "google" ? GOOGLE_CLIENT_ID : APP_ID).test(id);

/** The sign-in was refused; `code` is what Microsoft called it (`invalid_grant` when the person has to connect again). */
export class OAuthError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "OAuthError";
    this.code = code;
  }
}
const oneLine = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 200) : "");

function refused(status: number, json: unknown, doing: string, name = "Microsoft"): OAuthError {
  const body = (json && typeof json === "object" ? json : {}) as { error?: unknown; error_description?: unknown };
  const code = typeof body.error === "string" ? body.error : `http_${status}`;
  // The first line of Microsoft's own words (it holds a trace id on the next lines), and never a token.
  const why = oneLine(typeof body.error_description === "string" ? body.error_description.split(/\r?\n/)[0] : "");
  const again = code === "invalid_grant" || code === "interaction_required" ? ` Connect ${name} again.` : "";
  return new OAuthError(
    `${name} refused ${doing === "sending mail" ? "the saved sign-in while sending mail" : "the sign-in"} (${code}${why ? `: ${why}` : ""}).${again}`,
    code,
  );
}

/** The access token for sending, kept until shortly before it ends. A refresh token Microsoft rotates is passed on. */
export function createTokenSource(
  oauth: MailOAuth,
  post: TokenPost,
  onRefreshToken?: (token: string) => void,
  now: () => number = Date.now,
) {
  let refreshToken = oauth.refreshToken;
  const where = endpoints(oauth.provider, oauth.authority);
  let access: { token: string; expires: number } | null = null;
  let flight: Promise<{ token: string; expires: number }> | null = null;
  async function fetchToken() {
    const form: Record<string, string> = {
      client_id: oauth.clientId,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      ...(oauth.provider === "google" ? {} : { scope: where.sendScope }),
      ...(oauth.clientSecret ? { client_secret: oauth.clientSecret } : {}),
    };
    const { status, json } = await post(where.token, form);
    const got = (json && typeof json === "object" ? json : {}) as { access_token?: unknown; expires_in?: unknown; refresh_token?: unknown };
    if (status !== 200 || typeof got.access_token !== "string") throw refused(status, json, "sending mail", where.name);
    const seconds = typeof got.expires_in === "number" && got.expires_in > 0 ? got.expires_in : 3000;
    if (typeof got.refresh_token === "string" && got.refresh_token && got.refresh_token !== refreshToken) {
      refreshToken = got.refresh_token;
      onRefreshToken?.(refreshToken);
    }
    return { token: got.access_token, expires: now() + seconds * 1000 };
  }
  return {
    /** `renew`: the mail host refused the last token, so a new one is wanted whatever the clock says. */
    async get(renew = false): Promise<{ token: string; expires: number }> {
      if (!renew && access && access.expires - 60_000 > now()) return access;
      flight ??= fetchToken().finally(() => (flight = null));
      access = await flight;
      return access;
    },
  };
}

/** A random string for the state and the PKCE verifier. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export interface SignInStart {
  /** Microsoft unless said. */
  provider?: OAuthProvider;
  clientId: string;
  authority: MicrosoftAuthority;
  redirectUri: string;
  state: string;
  verifier: string;
  /** The address the person means to sign in with: Microsoft opens on it. */
  loginHint: string;
}
/** The address of Microsoft's sign-in page. `prompt=select_account` so a person with several accounts picks one. */
export function signInAddress(s: SignInStart): string {
  const where = endpoints(s.provider ?? "microsoft", s.authority);
  const q = new URLSearchParams({
    client_id: s.clientId,
    response_type: "code",
    redirect_uri: s.redirectUri,
    scope: where.signInScope,
    state: s.state,
    code_challenge: challengeOf(s.verifier),
    code_challenge_method: "S256",
    login_hint: s.loginHint,
    // Google hands out a refresh token only when asked for offline access with a consent screen.
    ...(s.provider === "google"
      ? { access_type: "offline", prompt: "consent select_account" }
      : { response_mode: "query", prompt: "select_account" }),
  });
  return `${where.authorize}?${q}`;
}

/** The address an id token names (`email`, else `preferred_username`), read without checking its signature: it came straight from Microsoft over TLS. */
export function addressInIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    const found = [claims.email, claims.preferred_username].find((v) => typeof v === "string" && v.includes("@"));
    return typeof found === "string" ? found.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Trades the code Microsoft sent the person back with for the refresh token (and the address it names, when it names one). */
export async function finishSignIn(
  s: Omit<SignInStart, "state" | "loginHint"> & { code: string; clientSecret: string | null },
  post: TokenPost,
): Promise<{ refreshToken: string; address: string | null }> {
  const where = endpoints(s.provider ?? "microsoft", s.authority);
  const form: Record<string, string> = {
    client_id: s.clientId,
    grant_type: "authorization_code",
    code: s.code,
    redirect_uri: s.redirectUri,
    code_verifier: s.verifier,
    ...(s.provider === "google" ? {} : { scope: where.signInScope }),
    ...(s.clientSecret ? { client_secret: s.clientSecret } : {}),
  };
  const { status, json } = await post(where.token, form);
  const got = (json && typeof json === "object" ? json : {}) as { refresh_token?: unknown; id_token?: unknown };
  if (status !== 200) throw refused(status, json, "signing in", where.name);
  if (typeof got.refresh_token !== "string" || !got.refresh_token)
    throw new OAuthError(
      `${where.name} signed you in but sent nothing to keep the sign-in with. ${
        s.provider === "google"
          ? "Remove this app under your Google account's security settings, Third-party access, and connect again."
          : "Check that the app may ask for offline access, then try again."
      }`,
      "no_refresh_token",
    );
  return { refreshToken: got.refresh_token, address: addressInIdToken(got.id_token) };
}
