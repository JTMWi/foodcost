import { createSign } from "node:crypto";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";

/**
 * Wallet cards for guests (ADR 0040, phase 3): "Add to Google Wallet". The business owner holds the Google accounts (an issuer and a
 * service account); this server holds only what is needed to sign a save link, and the key is sealed and never sent back. The server makes
 * no call to Google: it signs a link, and the guest's own browser takes the card there. The card carries the opaque card code as its QR
 * code and the business's words, never a name, a balance or an address, so a lost phone shows nothing.
 */
const KEY = "loyalty.wallet";
const sealContext = (companyId: string) => `company_settings.value:${companyId}:${KEY}`;

export interface WalletSettings {
  issuerId: string;
  serviceEmail: string;
  programName: string;
  logoUrl: string;
  colour: string;
}
export interface WalletView extends WalletSettings {
  /** True when a key is saved; the key itself is never answered. */
  hasKey: boolean;
  keyHint: string;
  ready: boolean;
}
interface Raw extends WalletSettings {
  key: string;
  hint: string;
}

const EMPTY: Raw = { issuerId: "", serviceEmail: "", programName: "", logoUrl: "", colour: "#1f6f4a", key: "", hint: "" };
const ISSUER = /^\d{6,24}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COLOUR = /^#[0-9a-fA-F]{6}$/;

async function readRaw(scope: CompanyScope): Promise<Raw> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  if (!row) return { ...EMPTY };
  try {
    return { ...EMPTY, ...(JSON.parse(String(row.value)) as Partial<Raw>) };
  } catch {
    return { ...EMPTY };
  }
}

const viewOf = (r: Raw): WalletView => ({
  issuerId: r.issuerId,
  serviceEmail: r.serviceEmail,
  programName: r.programName,
  logoUrl: r.logoUrl,
  colour: r.colour,
  hasKey: !!r.key,
  keyHint: r.hint,
  ready: !!(r.issuerId && r.serviceEmail && r.key && r.programName && r.logoUrl),
});

export async function getWalletSettings(scope: CompanyScope): Promise<WalletView> {
  return viewOf(await readRaw(scope));
}

/** `privateKey`: undefined keeps the saved one, "" removes it. */
export async function saveWalletSettings(scope: CompanyScope, sealer: Sealer | null, input: Record<string, unknown>): Promise<WalletView> {
  const s = await readRaw(scope);
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  if (input.issuerId !== undefined) {
    const v = str(input.issuerId, 40);
    if (v && !ISSUER.test(v))
      throw new InputError("The issuer ID is a number of 6 to 24 digits, from the Google Wallet console.", "issuerId");
    s.issuerId = v;
  }
  if (input.serviceEmail !== undefined) {
    const v = str(input.serviceEmail, 200);
    if (v && !EMAIL.test(v)) throw new InputError("That doesn't look like the service account's email address.", "serviceEmail");
    s.serviceEmail = v;
  }
  if (input.programName !== undefined) s.programName = str(input.programName, 60);
  if (input.logoUrl !== undefined) {
    const v = str(input.logoUrl, 500);
    if (v && !/^https:\/\/[^\s]+$/.test(v))
      throw new InputError("The logo must be a picture at an https address that anyone can open.", "logoUrl");
    s.logoUrl = v;
  }
  if (input.colour !== undefined) {
    const v = str(input.colour, 7);
    if (v && !COLOUR.test(v)) throw new InputError("Write the colour like #1f6f4a.", "colour");
    s.colour = v || EMPTY.colour;
  }
  if (input.privateKey !== undefined) {
    const k = typeof input.privateKey === "string" ? input.privateKey.trim() : "";
    if (k) {
      if (!sealer)
        throw new InputError(
          "The server has no FOODCOST_SEAL_KEY, so it can't store the key safely. Ask whoever runs the server to set it.",
          "privateKey",
        );
      if (k.length > 5000 || !/^-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----$/.test(k))
        throw new InputError("Paste the whole private key from the service account's key file, from BEGIN to END.", "privateKey");
      try {
        createSign("RSA-SHA256").update("x").sign(k);
      } catch {
        throw new InputError("That key can't be used to sign. Paste the RSA private key of the service account.", "privateKey");
      }
      s.key = sealer.seal(k, sealContext(scope.companyId));
      s.hint = `…${k.replace(/-----[A-Z ]+-----|\s/g, "").slice(-6)}`;
    } else {
      s.key = "";
      s.hint = "";
    }
  }
  const v = JSON.stringify(s);
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key: KEY, value: v, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: v, updated_at: now }))
    .execute();
  return viewOf(s);
}

/** What the guest page needs to sign a link; null while the business has not finished setting up. */
export async function walletSigner(scope: CompanyScope, sealer: Sealer | null): Promise<(WalletSettings & { privateKey: string }) | null> {
  const s = await readRaw(scope);
  if (!sealer || !viewOf(s).ready) return null;
  try {
    return { ...s, privateKey: sealer.open(s.key, sealContext(scope.companyId)) };
  } catch {
    return null;
  }
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const safeId = (v: string) => v.replace(/[^A-Za-z0-9._-]/g, "_");

/**
 * The "Save to Google Wallet" link for one card: a JWT signed RS256 with the service account's key, holding a loyalty class and a loyalty
 * object. The class and object ids are made from the issuer id, the company and the card code, so the same card gives the same pass.
 */
export function googleSaveLink(w: WalletSettings & { privateKey: string }, companyId: string, code: string, now = Date.now()): string {
  const classId = `${w.issuerId}.fc_${safeId(companyId)}`;
  const objectId = `${w.issuerId}.fc_${safeId(code)}`;
  const payload = {
    iss: w.serviceEmail,
    aud: "google",
    typ: "savetowallet",
    origins: [],
    iat: Math.floor(now / 1000),
    payload: {
      loyaltyClasses: [
        {
          id: classId,
          issuerName: w.programName,
          programName: w.programName,
          programLogo: { sourceUri: { uri: w.logoUrl } },
          hexBackgroundColor: w.colour,
          reviewStatus: "UNDER_REVIEW",
        },
      ],
      loyaltyObjects: [
        {
          id: objectId,
          classId,
          state: "ACTIVE",
          accountId: code,
          barcode: { type: "QR_CODE", value: code, alternateText: code },
        },
      ],
    },
  };
  const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const input = `${head}.${b64(JSON.stringify(payload))}`;
  const sig = createSign("RSA-SHA256").update(input).sign(w.privateKey);
  return `https://pay.google.com/gp/v/save/${input}.${b64(sig)}`;
}
