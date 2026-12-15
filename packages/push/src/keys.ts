import { generateVAPIDKeys } from "./lib.ts";

/*
 * The server's own key pair for web push (VAPID, ADR 0033). Nothing is registered anywhere: the pair is made here,
 * the public half goes to browsers, the private half signs every request and never leaves the server.
 */
export const PUSH_PUBLIC_KEY = "VAPID_PUBLIC_KEY";
export const PUSH_PRIVATE_KEY = "VAPID_PRIVATE_KEY";

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  /** Who a push service may contact about this sender: the install's own https address. */
  subject: string;
}
export const makePushKeys = (): { publicKey: string; privateKey: string } => generateVAPIDKeys();

const bytes = (text: string) => (/^[A-Za-z0-9_-]+$/.test(text) ? Buffer.from(text, "base64url").length : 0);
/** Push needs https: browsers give it nowhere else, and the push services refuse a sender without a real address. */
export function pushAddress(baseURL: string | undefined): string | null {
  try {
    const u = new URL(baseURL?.trim() ?? "");
    if (u.protocol !== "https:" || u.hostname === "localhost" || u.hostname.endsWith(".localhost")) return null;
    return u.origin;
  } catch {
    return null;
  }
}
/** Reads the key pair and the address; null when push can't work here (no https address, or no keys yet). Throws what is wrong with a key. */
export function pushConfigOf(env: Record<string, string | undefined>): PushConfig | null {
  const subject = pushAddress(env.BASE_URL);
  const publicKey = env[PUSH_PUBLIC_KEY]?.trim() ?? "";
  const privateKey = env[PUSH_PRIVATE_KEY]?.trim() ?? "";
  if (!subject || (!publicKey && !privateKey)) return null;
  if (bytes(publicKey) !== 65 || bytes(privateKey) !== 32)
    throw new Error(
      `${PUSH_PUBLIC_KEY} and ${PUSH_PRIVATE_KEY} don't look like a key pair for web push. Take both lines out of the settings file and start again: the server makes a new pair (people then switch notifications on again).`,
    );
  return { publicKey, privateKey, subject };
}
