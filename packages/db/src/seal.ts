import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts personal data that must never be readable from a database copy
 * alone: national numbers, bank accounts, addresses. AES-256-GCM with a key
 * kept outside the database (FOODCOST_SEAL_KEY, 32 random bytes, base64).
 *
 * `context` names where the value belongs, e.g. "staff.national_number:<id>".
 * It is bound into the ciphertext, so a sealed value copied into another
 * row or column will not open.
 */
const VERSION = "v1";

export interface Sealer {
  seal(plain: string, context: string): string;
  open(sealed: string, context: string): string;
  /** The same for a file: version byte, iv, tag, then the encrypted bytes. */
  sealBytes(plain: Uint8Array, context: string): Uint8Array;
  openBytes(sealed: Uint8Array, context: string): Uint8Array;
}

export function sealerFromKey(base64Key: string): Sealer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) throw new Error("FOODCOST_SEAL_KEY must be 32 random bytes in base64 (openssl rand -base64 32).");
  return {
    seal(plain, context) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      c.setAAD(Buffer.from(context));
      const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return `${VERSION}:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url")}`;
    },
    open(sealed, context) {
      const [version, data] = sealed.split(":");
      if (version !== VERSION || !data) throw new Error("Unknown sealed value format.");
      const raw = Buffer.from(data, "base64url");
      if (raw.length < 28) throw new Error("Sealed value is too short.");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAAD(Buffer.from(context));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
    sealBytes(plain, context) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      c.setAAD(Buffer.from(context));
      const body = Buffer.concat([c.update(plain), c.final()]);
      return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
    },
    openBytes(sealed, context) {
      const raw = Buffer.from(sealed);
      if (raw.length < 29 || raw[0] !== 1) throw new Error("Unknown sealed file format.");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(1, 13));
      d.setAAD(Buffer.from(context));
      d.setAuthTag(raw.subarray(13, 29));
      return Buffer.concat([d.update(raw.subarray(29)), d.final()]);
    },
  };
}
