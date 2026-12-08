import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb, type ScryptOptions } from "node:crypto";

/**
 * Backup encryption with a passphrase, the same file format as the old app
 * (legacy/backup.js): "FCBENC1\n", 16-byte salt, 12-byte IV, 16-byte GCM tag,
 * then the zip encrypted with AES-256-GCM under a scrypt key (N 2^15, r 8, p 1).
 */
const MAGIC = Buffer.from("FCBENC1\n");
const HEAD = MAGIC.length + 16 + 12 + 16;
const OPTS: ScryptOptions = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

const keyFor = (pass: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(pass, salt, 32, OPTS, (err, key) => (err ? reject(err) : resolve(key))));

export const isEncrypted = (buf: Uint8Array) => buf.length > HEAD && Buffer.from(buf.subarray(0, MAGIC.length)).equals(MAGIC);

export async function encryptBackup(plain: Buffer, pass: string): Promise<Buffer> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", await keyFor(pass, salt), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

/** Throws when the passphrase is wrong or the file was changed. */
export async function decryptBackup(input: Uint8Array, pass: string): Promise<Buffer> {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const salt = buf.subarray(8, 24);
  const d = createDecipheriv("aes-256-gcm", await keyFor(pass, salt), buf.subarray(24, 36));
  d.setAuthTag(buf.subarray(36, 52));
  return Buffer.concat([d.update(buf.subarray(HEAD)), d.final()]);
}
