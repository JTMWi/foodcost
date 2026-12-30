// Checking a message from Foodcost (Node 18 or later, no packages). Give it the RAW body text, not a parsed copy.
import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_AGE_MS = 5 * 60 * 1000;

/**
 * secrets: your current secret, and the old one for a day after the owner made a new one.
 * header:  the value of x-foodcost-signature (several signatures may be joined with commas).
 * timestamp: the value of x-foodcost-timestamp (milliseconds since 1970).
 */
export function verify(secrets, header, timestamp, rawBody, now = Date.now()) {
  const t = Number(timestamp);
  if (!Number.isFinite(t) || Math.abs(now - t) > MAX_AGE_MS) return false;
  const given = String(header)
    .split(",")
    .map((h) => Buffer.from(h.trim()));
  return secrets.some((secret) => {
    const want = Buffer.from("v1=" + createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex"));
    return given.some((g) => g.length === want.length && timingSafeEqual(g, want));
  });
}
