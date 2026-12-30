import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * How a message to a partner is signed (ADR 0049). The partner gets the time, the event's id and a signature over
 * `<time>.<body>` made with the secret it was given when the owner added it. A message older than `MAX_AGE_MS` is to be refused
 * by the partner, so a copy that someone saved cannot be sent again later. Pure, so the same code is the example partners get.
 */
export const SIGNATURE_VERSION = "v1";
export const MAX_AGE_MS = 5 * 60_000;

export const signatureOf = (secret: string, timestamp: number, body: string): string =>
  `${SIGNATURE_VERSION}=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;

/** What a partner does with a message it received: true only if the time is fresh and the signature fits one of its secrets. */
export function verifySignature(secrets: string[], header: string, timestamp: number, body: string, now = Date.now()): boolean {
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > MAX_AGE_MS) return false;
  // The header may hold several signatures, separated by commas, while a secret is being changed over.
  const given = header.split(",").map((h) => Buffer.from(h.trim()));
  return secrets.some((secret) => {
    const want = Buffer.from(signatureOf(secret, timestamp, body));
    return given.some((got) => want.length === got.length && timingSafeEqual(want, got));
  });
}
