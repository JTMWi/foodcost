import { createTransport } from "nodemailer";
import { createTokenSource, GOOGLE_API, OAuthError, type MailOAuth, type TokenPost } from "./oauth.ts";

/*
 * Sending through a Google account (ADR 0025, amendment of 2026-12-23). Google's send-only permission (`gmail.send`)
 * does not work over SMTP, so the message is written out by the mail library and handed to the Gmail API in one
 * request. The caller hands in `apiPost`, which on the server is the guarded one.
 */
export interface ApiResult {
  status: number;
  json: unknown;
}
/** One JSON post with a bearer token; the answer is read as JSON. */
export type ApiPost = (url: string, headers: Record<string, string>, body: unknown) => Promise<ApiResult>;

const oneLine = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 200) : "");

export function createGmail(
  from: string,
  oauth: MailOAuth,
  extras: { tokenPost?: TokenPost; apiPost?: ApiPost; onRefreshToken?: (token: string) => void },
) {
  const { tokenPost, apiPost } = extras;
  if (!tokenPost || !apiPost) throw new Error("This server has no way to ask Google for access, so the connected account can't send.");
  const source = createTokenSource(oauth, tokenPost, extras.onRefreshToken);
  // Only writes the message out: it is never sent anywhere by this transport.
  const writer = createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  async function post(raw: string, renew: boolean): Promise<ApiResult> {
    const { token } = await source.get(renew);
    return apiPost!(`${GOOGLE_API}/gmail/v1/users/me/messages/send`, { authorization: `Bearer ${token}` }, { raw });
  }
  return {
    /** Gets an access token and nothing else: proves the saved sign-in still works without sending a mail. */
    async check(): Promise<void> {
      await source.get(true);
    },
    async send(mail: { to: string; subject: string; text: string }): Promise<void> {
      const info = (await writer.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text })) as unknown as { message: Buffer };
      const raw = info.message.toString("base64url");
      let res = await post(raw, false);
      // An access token that ran out early: one new one, once.
      if (res.status === 401) res = await post(raw, true);
      if (res.status >= 200 && res.status < 300) return;
      const error = (res.json && typeof res.json === "object" ? (res.json as { error?: unknown }).error : null) as
        { message?: unknown; status?: unknown } | string | null;
      const why = oneLine(typeof error === "string" ? error : error?.message);
      const again = res.status === 401 ? " Connect Google again." : "";
      throw new OAuthError(`Google refused the mail (${res.status}${why ? `: ${why}` : ""}).${again}`, `http_${res.status}`);
    },
  };
}
