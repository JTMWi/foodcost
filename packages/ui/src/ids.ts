/**
 * Browsers hand out `crypto.randomUUID`, the camera and offline storage of an
 * app's files only on a secure connection: https, or localhost. A kitchen that
 * opens foodcost at an address like http://192.168.1.10:8081 has none of them.
 */
type RandomSource = { getRandomValues(a: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>; randomUUID?: () => string };

/**
 * A random id (UUID v4) for something the server must recognise when it is sent
 * twice (a count, a delivery). Works on plain http, where `crypto.randomUUID` is missing.
 */
export function newId(source: RandomSource = globalThis.crypto as RandomSource): string {
  if (typeof source.randomUUID === "function") return source.randomUUID();
  const b = source.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40; // version 4
  b[8] = (b[8]! & 0x3f) | 0x80; // variant 1
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** False on plain http at anything but localhost: no camera, and the app's files can't be kept for use without signal. */
export const secureConnection = (): boolean => typeof window === "undefined" || window.isSecureContext !== false;
