import { createMailer, mailConfigOf, type Mailer } from "@foodcost/mail";

/**
 * The mailer for this start (ADR 0025): none while no mail host is set. Mail settings that are wrong or don't fit
 * together (a host without a sender address, say) never stop the start: mail stays off, the log says why, and
 * Server settings in the back office shows the same reason, where it can be put right.
 */
export function mailAtStart(env: Record<string, string | undefined>, warn: (message: string) => void): Mailer | null {
  try {
    const config = mailConfigOf(env);
    return config ? createMailer(config) : null;
  } catch (e) {
    warn(
      `Mail is off: ${(e as Error).message} The server starts without mail. Put it right in the back office under Server settings, or in .env, and restart.`,
    );
    return null;
  }
}
