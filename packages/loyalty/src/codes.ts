import { createHash, randomBytes } from "node:crypto";

/*
 * What a guest's card holds (ADR 0039). The code in the QR is random and means nothing by itself: it is not a link, so a camera that scans
 * someone else's card learns nothing and opens nothing. The page of the guest has a different secret (the key), so seeing a code never
 * opens a page. Only hashes are used to look either up.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // no I, L, O or U: a misread letter can't be another one
const PREFIX = "FC1-";
const BODY = 26; // 26 x 5 bits = 130 bits, so at least 128 bits of randomness

const checkChar = (body: string): string => {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += (ALPHABET.indexOf(body[i]!) + 1) * (i + 1);
  return ALPHABET[sum % 32]!;
};

/** A new card code: `FC1-` + 26 random characters + one check character, which catches a mistyped or misread code. */
export function newCode(): string {
  const bytes = randomBytes(BODY);
  let body = "";
  for (const b of bytes) body += ALPHABET[b % 32]!;
  return PREFIX + body + checkChar(body);
}

/** What was scanned or typed, put right (capitals, no spaces, O as 0, I and L as 1), or null when it is not a code of ours. */
export function cleanCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 80) return null;
  let t = input.toUpperCase().replace(/[\s-]+/g, "");
  if (!t.startsWith("FC1")) return null;
  t = t.slice(3).replace(/O/g, "0").replace(/[IL]/g, "1");
  if (t.length !== BODY + 1 || [...t].some((ch) => !ALPHABET.includes(ch))) return null;
  const body = t.slice(0, BODY);
  return checkChar(body) === t[BODY] ? PREFIX + t : null;
}

/** The secret in the address of a guest's own page. */
export const newKey = (): string => randomBytes(32).toString("base64url");
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
export const codeHash = (code: string): string => sha(`code:${code}`);
export const keyHash = (key: string): string => sha(`key:${key}`);
