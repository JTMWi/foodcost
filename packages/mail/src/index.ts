import { createTransport } from "nodemailer";
import { createGmail, type ApiPost } from "./gmail.ts";
import {
  clientIdOk,
  createTokenSource,
  GOOGLE_API_HOST,
  MICROSOFT_AUTHORITIES,
  MICROSOFT_SMTP_HOST,
  MICROSOFT_SMTP_PORT,
  type MailOAuth,
  type MicrosoftAuthority,
  type OAuthProvider,
  type TokenPost,
} from "./oauth.ts";

export * from "./oauth.ts";
export * from "./gmail.ts";

/*
 * Sending mail (ADR 0025). One transport, one library, no company data: callers hand over finished text. The
 * server decides when to send; this file only turns settings into a connection and refuses what could be abused.
 */
export interface MailConfig {
  host: string;
  port: number;
  /** How the connection is protected, see `MAIL_SECURITY`. */
  security: MailSecurity;
  user: string | null;
  password: string | null;
  /** The sender address, "Name <address>" or just the address. */
  from: string;
  /**
   * Accept a certificate the host signed itself (or one from an authority this server does not know). The connection
   * stays encrypted but the host is no longer proven to be the one meant. Off unless an owner switches it on.
   */
  selfSigned?: boolean;
  /** Signed in to the account (Microsoft or Google) instead of a password: `user` is the account, `password` is null. */
  oauth?: MailOAuth;
}
export interface Mail {
  to: string;
  subject: string;
  text: string;
}
/** How the last mail this server tried to send went; nothing since the start is null. */
export interface LastMail {
  at: number;
  ok: boolean;
  /** Why it failed, in a sentence (`explainMailError`). */
  reason: string | null;
}
export interface Mailer {
  send(mail: Mail): Promise<void>;
  /** Missing on a stand-in that keeps no record. */
  last?(): LastMail | null;
}

/**
 * The choices for `SMTP_SECURITY`. "starttls": connect plain and switch to an encrypted connection before anything
 * else, refusing a host that can't (usual on port 587). "tls": encrypted from the first byte (usual on port 465).
 * "none": never encrypted, also when the host offers it. Not chosen is "auto": STARTTLS when the host offers it,
 * plain when it doesn't; with a user name and password it is "starttls", so a password never travels readable
 * unless "none" was chosen on purpose.
 */
export const MAIL_SECURITY = ["starttls", "tls", "none"] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number] | "auto";

const ADDRESS = /^[^\s@<>,;"()[\]\\]+@[^\s@<>,;"()[\]\\]+\.[^\s@<>,;"()[\]\\]+$/;
export function isAddress(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length <= 254 && ADDRESS.test(raw);
}
const nameOf = (from: string) => (/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from) ?? [])[2] ?? from.trim();

/** MAIL_OAUTH_*: a refresh token with the app and the account it belongs to (`MAIL_OAUTH_PROVIDER`: microsoft, or google). Nothing, or a message on what is half there. */
function oauthOf(env: Record<string, string | undefined>): { account: string; oauth: MailOAuth } | null {
  const refreshToken = env.MAIL_OAUTH_REFRESH_TOKEN?.trim();
  if (!refreshToken) return null;
  const providerText = env.MAIL_OAUTH_PROVIDER?.trim().toLowerCase() || "microsoft";
  if (providerText !== "microsoft" && providerText !== "google") throw new Error('MAIL_OAUTH_PROVIDER must be "microsoft" or "google".');
  const provider: OAuthProvider = providerText;
  const name = provider === "google" ? "Google" : "Microsoft";
  const clientId = env.MAIL_OAUTH_CLIENT_ID?.trim() ?? "";
  if (!clientIdOk(provider, clientId)) throw new Error(`MAIL_OAUTH_CLIENT_ID must be the client ID of your ${name} app.`);
  const account = env.MAIL_OAUTH_ACCOUNT?.trim() ?? "";
  if (!isAddress(account)) throw new Error(`MAIL_OAUTH_ACCOUNT must be the address of the connected ${name} account.`);
  const secret = env.MAIL_OAUTH_CLIENT_SECRET?.trim() || null;
  if (provider === "google" && !secret) throw new Error("MAIL_OAUTH_CLIENT_SECRET is needed for a Google app.");
  const authority = (env.MAIL_OAUTH_AUTHORITY?.trim().toLowerCase() || "consumers") as MicrosoftAuthority;
  if (!MICROSOFT_AUTHORITIES.includes(authority)) throw new Error('MAIL_OAUTH_AUTHORITY must be "consumers", "common" or "organizations".');
  return {
    account,
    oauth: { provider, clientId, clientSecret: secret, authority, refreshToken },
  };
}

/** Reads SMTP_* from the environment; null when no mail host is set. Throws what is wrong with a value. */
export function mailConfigOf(env: Record<string, string | undefined>): MailConfig | null {
  const oauth = oauthOf(env);
  if (oauth?.oauth.provider === "google")
    // Connected to a Google account: mail goes through the Gmail API, so the host is only a name for the status line.
    return {
      host: GOOGLE_API_HOST,
      port: 443,
      security: "tls",
      user: oauth.account,
      password: null,
      from: oauth.account,
      oauth: oauth.oauth,
    };
  if (oauth) {
    // Connected to a Microsoft account: the host, the port and the encryption are Microsoft's, and the sender is the account itself.
    return {
      host: MICROSOFT_SMTP_HOST,
      port: MICROSOFT_SMTP_PORT,
      security: "starttls",
      user: oauth.account,
      password: null,
      from: oauth.account,
      oauth: oauth.oauth,
    };
  }
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;
  // SMTP_SECURITY is the choice; the older SMTP_SECURE=true still means "tls" where nothing was chosen.
  const chosen = env.SMTP_SECURITY?.trim().toLowerCase() ?? "";
  if (chosen && !(MAIL_SECURITY as readonly string[]).includes(chosen))
    throw new Error('SMTP_SECURITY must be "starttls", "tls" or "none" (or empty).');
  const security: MailSecurity = chosen ? (chosen as MailSecurity) : env.SMTP_SECURE?.trim().toLowerCase() === "true" ? "tls" : "auto";
  const portText = env.SMTP_PORT?.trim();
  const port = portText ? Number(portText) : security === "tls" ? 465 : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a whole number from 1 to 65535.");
  if (/\s/.test(host)) throw new Error("SMTP_HOST must be a host name, without spaces.");
  const from = env.SMTP_FROM?.trim() ?? "";
  if (!isAddress(nameOf(from))) throw new Error("SMTP_FROM must be an address such as noreply@example.com, or Name <noreply@example.com>.");
  if (/[\r\n]/.test(from)) throw new Error("SMTP_FROM must be on one line.");
  const user = env.SMTP_USER?.trim() || null;
  const selfSignedText = env.SMTP_SELF_SIGNED?.trim().toLowerCase() ?? "";
  if (selfSignedText && selfSignedText !== "true" && selfSignedText !== "false")
    throw new Error('SMTP_SELF_SIGNED must be "true" or "false" (or empty).');
  return {
    host,
    port,
    security,
    user,
    password: user ? (env.SMTP_PASSWORD ?? "") : null,
    from,
    ...(selfSignedText === "true" ? { selfSigned: true } : {}),
  };
}

/** One line only: a line break in a subject or address is how a mail gets extra headers. */
export const oneLine = (s: string) =>
  s
    .replace(/[\r\n\u2028\u2029]+/g, " ")
    .trim()
    .slice(0, 200);

/** For tests: a certificate to trust besides the usual ones. */
export interface MailExtras {
  ca?: string;
  /** Where a Microsoft sign-in is traded for access: the server's guarded post. Without one, a connected account can't send. */
  tokenPost?: TokenPost;
  /** Told when Microsoft sends a newer refresh token, so the server can keep it. */
  onRefreshToken?: (token: string) => void;
  /** Where a Google account's mail is handed to the Gmail API: the server's guarded post. */
  apiPost?: ApiPost;
  /** For tests: where a connected account's mail goes instead of Microsoft's host. */
  connect?: { host: string; port: number };
}

/** What a mail host may be: the configured one only, so a private address is fine here (like the Mealie host). */
function transportOf(config: MailConfig, extras: MailExtras) {
  let provisionCallback:
    ((user: string, renew: boolean, cb: (err: Error | null, token?: string, expires?: number) => void) => void) | undefined;
  if (config.oauth) {
    const post = extras.tokenPost;
    if (!post) throw new Error("This server has no way to ask Microsoft for access, so the connected account can't send.");
    const source = createTokenSource(config.oauth, post, extras.onRefreshToken);
    provisionCallback = (_user, renew, cb) => {
      source.get(renew).then(
        (t) => cb(null, t.token, t.expires),
        (e: Error) => cb(e),
      );
    };
  }
  const where = config.oauth && extras.connect ? extras.connect : config;
  return createTransport({
    host: where.host,
    port: where.port,
    secure: config.security === "tls",
    // Not chosen ("auto") takes a host that offers no encryption, but never with a password: that would send it readable.
    requireTLS: config.security === "starttls" || (config.security === "auto" && Boolean(config.user)),
    ignoreTLS: config.security === "none",
    ...(extras.ca || config.selfSigned
      ? { tls: { ...(extras.ca ? { ca: extras.ca } : {}), ...(config.selfSigned ? { rejectUnauthorized: false } : {}) } }
      : {}),
    ...(config.oauth && provisionCallback
      ? { auth: { type: "OAuth2" as const, user: config.user ?? "", provisionCallback } }
      : config.user
        ? { auth: { user: config.user, pass: config.password ?? "" } }
        : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

/** Google mail does not go over SMTP: a sender with the same two jobs, sending and checking the sign-in. */
const gmailOf = (config: MailConfig, extras: MailExtras) =>
  config.oauth?.provider === "google" ? createGmail(config.from, config.oauth, extras) : null;

export function createMailer(config: MailConfig, extras: MailExtras = {}): Mailer {
  const gmail = gmailOf(config, extras);
  const transport = gmail ? null : transportOf(config, extras);
  let last: LastMail | null = null;
  return {
    async send(mail) {
      if (!isAddress(mail.to)) throw new Error("That is not an email address.");
      try {
        if (gmail) await gmail.send({ to: mail.to, subject: oneLine(mail.subject), text: mail.text });
        else await transport!.sendMail({ from: config.from, to: mail.to, subject: oneLine(mail.subject), text: mail.text });
        last = { at: Date.now(), ok: true, reason: null };
      } catch (e) {
        last = { at: Date.now(), ok: false, reason: explainMailError(e, config).reason };
        throw e;
      }
    },
    last: () => last,
  };
}

/**
 * Connects, protects the connection the chosen way and signs in, then hangs up: no mail is sent. Throws what the
 * mail library threw (`explainMailError` turns it into a sentence).
 */
export async function checkMail(config: MailConfig, extras: MailExtras = {}): Promise<void> {
  const gmail = gmailOf(config, extras);
  if (gmail) return gmail.check();
  const transport = transportOf(config, extras);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

export interface MailProblem {
  /** What went wrong and what to change, for the person who set the mail host. */
  reason: string;
  /** What the mail host or the connection said, on one line. Never a password: the library does not repeat one. */
  detail: string;
}

/* The mail library keeps Node's sentence and drops its code, so both are looked for. */
const CERTIFICATE: [RegExp, string, boolean?][] = [
  [/DEPTH_ZERO_SELF_SIGNED_CERT|self[- ]signed certificate(?! in)/i, "it signed its certificate itself", true],
  [
    /SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|self[- ]signed certificate in|unable to verify the first|unable to get (local )?issuer/i,
    "its certificate comes from an authority this server does not know",
    true,
  ],
  [/CERT_HAS_EXPIRED|certificate has expired/i, "its certificate has expired"],
  [/CERT_NOT_YET_VALID|certificate is not yet valid/i, "its certificate is not valid yet (check this server's clock)"],
  [/ERR_TLS_CERT_ALTNAME_INVALID|altnames/i, "its certificate is for another name than the one given as mail host"],
];

/** Why a connection, a sign-in or a mail failed, as a sentence that says what to change. */
export function explainMailError(error: unknown, config: Pick<MailConfig, "host" | "port" | "security" | "user">): MailProblem {
  const e = (error ?? {}) as {
    message?: unknown;
    code?: unknown;
    command?: unknown;
    response?: unknown;
    responseCode?: unknown;
    cause?: unknown;
  };
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const detail = oneLine(text(e.response) || text(e.message) || "No reason given.");
  const all = `${text(e.code)} ${text(e.message)} ${text(e.response)} ${text((e.cause as { code?: unknown } | undefined)?.code)}`;
  const at = `${config.host}, port ${config.port}`;
  const code = text(e.code);
  const reply = typeof e.responseCode === "number" ? e.responseCode : 0;
  const is = (r: RegExp) => r.test(all);
  let reason: string;

  const certificate = CERTIFICATE.find(([sign]) => sign.test(all));
  if (certificate || is(/certificate/i))
    reason = `The mail host's certificate was not accepted: ${certificate ? certificate[1] : "it could not be checked"}. Mail is only sent to a host whose certificate checks out.${certificate && certificate[2] ? ` If this is your own mail server and you trust it, switch on "Accept a self-signed certificate" under Server settings, Mail.` : ""}`;
  else if (is(/wrong version number|packet length too long|unknown protocol|ERR_SSL/i))
    reason =
      config.security === "tls"
        ? `${at} does not start with an encrypted connection. Choose STARTTLS (usual on port 587), or use the port your mail host gives for TLS (usually 465).`
        : `The encrypted connection to ${at} could not be set up. Check the port and the connection security your mail host asks for.`;
  else if (is(/STARTTLS/i) && (code === "ETLS" || code === "ECONNECTION" || text(e.command) === "STARTTLS" || reply === 530))
    reason =
      config.security === "none"
        ? `The mail host wants an encrypted connection first. Choose STARTTLS instead of no encryption.`
        : `The mail host at ${at} does not offer STARTTLS. Check the port (usually 587); on port 465 choose TLS.`;
  else if (code === "EDNS" || is(/ENOTFOUND|EAI_AGAIN/))
    reason = `The mail host "${config.host}" was not found. Check the name for typing mistakes.`;
  else if (is(/ECONNREFUSED/)) reason = `Nothing answers at ${at}. Check the host and the port (usually 587 for STARTTLS, 465 for TLS).`;
  else if (is(/EHOSTUNREACH|ENETUNREACH/)) reason = `This server can't reach ${config.host}. Check the address and the server's network.`;
  else if (code === "ETIMEDOUT" || is(/timeout|timed out|never received/i))
    reason =
      config.security !== "tls" && config.port === 465
        ? `${at} did not answer in time. Port 465 usually wants TLS from the start: choose TLS, or use port 587 with STARTTLS.`
        : config.security === "tls" && config.port !== 465
          ? `${at} did not answer in time. This port may not start with TLS: choose STARTTLS, or use port 465.`
          : `${at} did not answer in time. Check the host and the port, and that a firewall lets this server send mail there.`;
  else if (
    is(
      /5\.7\.139|5\.7\.30\b|5\.7\.57|basic authentication is disabled|SmtpClientAuthentication is disabled|basic auth(entication)? .*(disabled|not allowed)/i,
    )
  )
    reason = `The mail host has turned off sign-in with a password for this account. This is common with Outlook.com, Hotmail and Microsoft 365: Microsoft no longer accepts a normal password over SMTP. Your options: (1) if the account offers it, make an app password in your Microsoft account's security settings (it needs two-step verification) and use that as the mail password; (2) use another mail provider that accepts a password or an app password; (3) send through a mail relay or SMTP service that accepts a user name and password. A Microsoft 365 administrator can also switch "Authenticated SMTP" back on for one mailbox.`;
  else if (is(/Google refused|Google signed you in/i))
    reason = `Google would not take this. Check that the Gmail API is switched on for your Google project, and press "Connect Google" under Server settings, Mail, to sign in again if the sign-in has run out.`;
  else if (is(/Microsoft refused the (saved )?sign-in|sign-in was refused|Microsoft signed you in/i))
    reason = `The saved Microsoft sign-in no longer works. Press "Connect Microsoft" under Server settings, Mail, and sign in again.`;
  else if (code === "EAUTH")
    reason = config.user
      ? `The mail host refused the user name or the password. Check the mail user name and the mail password.`
      : `The mail host refused the sign-in.`;
  else if (reply === 530 || is(/authentication (is )?required|must authenticate/i))
    reason = config.user
      ? `The mail host wants a sign-in it did not get. Check the user name and the password.`
      : `The mail host wants a user name and a password. Give the mail user name and the mail password.`;
  else if (text(e.command) === "MAIL FROM") reason = `The mail host refused the sender address. Check the mail sender address.`;
  else if (text(e.command) === "RCPT TO") reason = `The mail host refused the address the mail was for.`;
  else if (is(/ECONNRESET|closed unexpectedly|closed the connection/i))
    reason = `The mail host at ${at} hung up. Check the port and the connection security your mail host asks for.`;
  else reason = `The mail host did not accept this.`;
  return { reason, detail };
}
