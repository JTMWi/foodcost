/*
 * Where a push may be sent (ADR 0033). The address of a subscription comes from a browser, so a signed-in person
 * could hand the server any address: only the push services of the browser makers are taken, over https, on the
 * usual port. A new browser maker is a new line here.
 */
export const PUSH_HOSTS = [
  "fcm.googleapis.com", // Chrome, Edge on Android, most Chromium browsers
  "updates.push.services.mozilla.com", // Firefox
  ".push.apple.com", // Safari, iPhone and iPad
  ".notify.windows.com", // Edge on Windows
] as const;

const MAX_ADDRESS = 2000;
/** The address as it is kept, or null when it is not one of a known push service. */
export function cleanEndpoint(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_ADDRESS) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  const known = PUSH_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) && host.length > h.length : host === h));
  return known ? u.toString() : null;
}
