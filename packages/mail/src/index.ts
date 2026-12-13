import { createTransport } from "nodemailer";

/*
 * Sending mail (ADR 0025). One transport, one library, no company data: callers hand over finished text. The
 * server decides when to send; this file only turns settings into a connection and refuses what could be abused.
 */
export interface MailConfig {
  host: string;
  port: number;
  /** true: TLS from the first byte (port 465). false: plain, upgraded with STARTTLS when the server offers it. */
  secure: boolean;
  user: string | null;
  password: string | null;
  /** The sender address, "Name <address>" or just the address. */
  from: string;
}
export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

const ADDRESS = /^[^\s@<>,;"()[\]\\]+@[^\s@<>,;"()[\]\\]+\.[^\s@<>,;"()[\]\\]+$/;
export function isAddress(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length <= 254 && ADDRESS.test(raw);
}
const nameOf = (from: string) => (/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from) ?? [])[2] ?? from.trim();

/** Reads SMTP_* from the environment; null when no mail host is set. Throws what is wrong with a value. */
export function mailConfigOf(env: Record<string, string | undefined>): MailConfig | null {
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;
  const secure = env.SMTP_SECURE?.trim().toLowerCase() === "true";
  const portText = env.SMTP_PORT?.trim();
  const port = portText ? Number(portText) : secure ? 465 : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a whole number from 1 to 65535.");
  if (/\s/.test(host)) throw new Error("SMTP_HOST must be a host name, without spaces.");
  const from = env.SMTP_FROM?.trim() ?? "";
  if (!isAddress(nameOf(from))) throw new Error("SMTP_FROM must be an address such as noreply@example.com, or Name <noreply@example.com>.");
  if (/[\r\n]/.test(from)) throw new Error("SMTP_FROM must be on one line.");
  const user = env.SMTP_USER?.trim() || null;
  return { host, port, secure, user, password: user ? (env.SMTP_PASSWORD ?? "") : null, from };
}

/** One line only: a line break in a subject or address is how a mail gets extra headers. */
export const oneLine = (s: string) =>
  s
    .replace(/[\r\n\u2028\u2029]+/g, " ")
    .trim()
    .slice(0, 200);

/** What a mail host may be: the configured one only, so a private address is fine here (like the Mealie host). */
export function createMailer(config: MailConfig): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: false,
    ...(config.user ? { auth: { user: config.user, pass: config.password ?? "" } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send(mail) {
      if (!isAddress(mail.to)) throw new Error("That is not an email address.");
      await transport.sendMail({ from: config.from, to: mail.to, subject: oneLine(mail.subject), text: mail.text });
    },
  };
}
