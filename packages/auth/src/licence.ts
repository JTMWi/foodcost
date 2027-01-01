import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * The licence code of the template editor (ADR 0050, fifth step; ADR 0034 amendment of 1 Jan 2027). John's decision of 31 Dec:
 * the editor is inactive in a customer's install until it is bought, and it is switched on by a licence code, like the registered
 * till (till ADR 0015). One short text, `FCTP1.<payload>.<signature>`: the payload names the customer, the business's VAT number
 * (so a code can't be passed on), the day it was made and, optionally, the last day it holds (left out = bought once). The signature
 * is Ed25519 over the first two parts, checked here with the public key the server was given (`TEMPLATES_LICENCE_PUBLIC_KEY`);
 * nothing is sent anywhere. The private key never enters the repository: `scripts/licence.mjs` makes the pair and signs.
 *
 * Without a public key the server asks for no code and the part is a switch like the others, so nothing changes for anyone until
 * the owner of the product sends the public half.
 */
export const LICENCE_PREFIX = "FCTP1";
export const LICENCE_PRODUCT = "templates";
/** The company setting that keeps the code; in the backup's base part, because it is not a secret and can't be forged. */
export const LICENCE_SETTING = "templates.licence";
/** From how many days before the end the Apps page and the editor say so. */
export const LICENCE_WARN_DAYS = 30;
/** The clock the end day is read on: a code holds through that whole day in Belgium. */
export const LICENCE_TIME_ZONE = "Europe/Brussels";
const CUSTOMER_MAX = 80;

export interface LicencePayload {
  product: typeof LICENCE_PRODUCT;
  /** Who bought it, as the seller wrote it. */
  customer: string;
  /** The VAT number of the business it is for ("BE0123456789"), or null for a code that holds for any business. */
  vat: string | null;
  /** The day it was signed, YYYY-MM-DD. */
  made: string;
  /** The last day it holds, YYYY-MM-DD; null = no end. */
  until: string | null;
}
/** The payload as the Apps page shows it. */
export interface LicenceState extends LicencePayload {
  /** True once the end day has passed. */
  ended: boolean;
  /** Whole days until the end, 0 on the last day; null without an end. */
  daysLeft: number | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Ed25519 public keys travel as 32 raw bytes; node:crypto reads them wrapped in this SPKI header. */
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const base64url = (b: Buffer): string => b.toString("base64url");
const fromBase64url = (s: string): Buffer => Buffer.from(s, "base64url");

/**
 * The public key as the setting holds it (32 bytes, base64) as a key object; null for nothing set. Throws a sentence for the
 * settings screen and the start when the text is not such a key.
 */
export function licencePublicKey(raw: string | undefined | null): KeyObject | null {
  const text = raw?.trim() ?? "";
  if (!text) return null;
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== 32 || bytes.toString("base64").replace(/=+$/, "") !== text.replace(/=+$/, ""))
    throw new Error("TEMPLATES_LICENCE_PUBLIC_KEY must be the public key as scripts/licence.mjs keygen printed it (32 bytes, base64).");
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, bytes]), format: "der", type: "spki" });
}
/** The public key's 32 bytes as base64: the text for the setting. */
export function licencePublicKeyText(key: KeyObject): string {
  const der = key.export({ format: "der", type: "spki" });
  return der.subarray(der.length - 32).toString("base64");
}
/** A new pair: the private key as PEM (PKCS8) for the seller's own folder, the public key as the setting's text. */
export function makeLicenceKeys(): { privatePem: string; publicText: string } {
  const pair = generateKeyPairSync("ed25519");
  return {
    privatePem: pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicText: licencePublicKeyText(pair.publicKey),
  };
}
/** Today's date in Belgium, YYYY-MM-DD. */
export function licenceDay(now: number = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: LICENCE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(now),
  );
}

/** The VAT number as a code carries it and as it is compared: capitals, no spaces or dots. */
export const licenceVat = (raw: string | null | undefined): string | null => {
  const v = (raw ?? "").replace(/[\s.]/g, "").toUpperCase();
  return v ? v : null;
};

function cleanPayload(input: unknown): LicencePayload | null {
  if (!input || typeof input !== "object") return null;
  const p = input as Record<string, unknown>;
  if (p.product !== LICENCE_PRODUCT) return null;
  if (typeof p.customer !== "string" || !p.customer.trim() || p.customer.length > CUSTOMER_MAX) return null;
  if (!(p.vat === null || (typeof p.vat === "string" && p.vat === licenceVat(p.vat)))) return null;
  if (typeof p.made !== "string" || !DAY.test(p.made)) return null;
  if (!(p.until === null || (typeof p.until === "string" && DAY.test(p.until)))) return null;
  return { product: LICENCE_PRODUCT, customer: p.customer.trim(), vat: p.vat, made: p.made, until: p.until };
}

/** Signs a payload into a code with the seller's private key (PEM). */
export function signLicence(payload: LicencePayload, privatePem: string): string {
  const clean = cleanPayload(payload);
  if (!clean) throw new Error("The licence payload is not complete.");
  const body = `${LICENCE_PREFIX}.${base64url(Buffer.from(JSON.stringify(clean)))}`;
  const signature = sign(null, Buffer.from(body), createPrivateKey(privatePem));
  return `${body}.${base64url(signature)}`;
}

/** The payload of a code without checking its signature: what a saved code says, for the end day and the Apps page. */
export function licencePayloadOf(code: string | null | undefined): LicencePayload | null {
  const parts = (code ?? "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== LICENCE_PREFIX) return null;
  try {
    return cleanPayload(JSON.parse(fromBase64url(parts[1]!).toString()));
  } catch {
    return null;
  }
}

/** The payload of a code whose signature checks out under the key; throws what the person should hear otherwise. */
export function readLicence(code: unknown, publicKey: KeyObject | null): LicencePayload {
  if (!publicKey) throw new InputError("This server has no public key for licence codes, so the template editor needs none here.", "code");
  if (typeof code !== "string" || !code.trim()) throw new InputError("Type the licence code.", "code");
  const parts = code.trim().split(".");
  const payload = licencePayloadOf(code);
  let ok = false;
  if (parts.length === 3 && payload) {
    try {
      ok = verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, fromBase64url(parts[2]!));
    } catch {
      ok = false;
    }
  }
  if (!ok || !payload) throw new InputError("That is not a licence code for the template editor. Check it and type it again.", "code");
  return payload;
}

/** What a payload means today. */
export function licenceState(payload: LicencePayload, now: number = Date.now()): LicenceState {
  if (!payload.until) return { ...payload, ended: false, daysLeft: null };
  const today = licenceDay(now);
  const days = Math.round((Date.parse(`${payload.until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { ...payload, ended: days < 0, daysLeft: Math.max(0, days) };
}

/** The code the business entered, or null. */
export async function getLicence(scope: CompanyScope): Promise<string | null> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", LICENCE_SETTING).executeTakeFirst();
  return row?.value ?? null;
}
/** Keeps the code (already read with `readLicence`); null takes it away. */
export async function setLicence(scope: CompanyScope, code: string | null, now = Date.now()): Promise<void> {
  if (!code) {
    await scope.deleteFrom("company_settings").where("key", "=", LICENCE_SETTING).execute();
    return;
  }
  await scope
    .insertInto("company_settings", { key: LICENCE_SETTING, value: code, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: code, updated_at: now }))
    .execute();
}
