import { createMailer, mailConfigOf, type MailExtras, type Mailer } from "@foodcost/mail";
import { guardedApiPost, guardedTokenPost } from "./token-post.ts";
import { rememberRefreshToken } from "./settings-file.ts";

/**
 * What a connected Microsoft account needs besides the settings (ADR 0025, amendment of 2026-12-22): the guarded way
 * to ask Microsoft for a token, and a place to keep the newer refresh token Microsoft sometimes sends back.
 */
export const liveMailExtras = (settingsFile: string): MailExtras => ({
  tokenPost: guardedTokenPost,
  apiPost: guardedApiPost,
  onRefreshToken: (token) => {
    try {
      rememberRefreshToken(settingsFile, token);
    } catch {
      // The old token still works for a while; the next refresh tries again.
    }
  },
});

/**
 * The mailer for this start (ADR 0025): none while no mail host is set. Mail settings that are wrong or don't fit
 * together (a host without a sender address, say) never stop the start: mail stays off, the log says why, and
 * Server settings in the back office shows the same reason, where it can be put right.
 */
export function mailAtStart(
  env: Record<string, string | undefined>,
  warn: (message: string) => void,
  extras: MailExtras = {},
): Mailer | null {
  try {
    const config = mailConfigOf(env);
    return config ? createMailer(config, extras) : null;
  } catch (e) {
    warn(
      `Mail is off: ${(e as Error).message} The server starts without mail. Put it right in the back office under Server settings, or in .env, and restart.`,
    );
    return null;
  }
}
