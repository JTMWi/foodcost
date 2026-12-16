import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";

/*
 * A person's bank account and home address (ADR 0017, amendment of 2026-12-15). Both are kept only sealed, like the
 * national number, and only for a role with `hr`. They appear in no list and no answer except the one that opens them,
 * and every look is written to the security log by the route.
 */

/** An IBAN as the bank prints it: country, two check digits, up to 30 letters or digits. Checked with the mod-97 rule. */
export function cleanIban(raw: unknown): string {
  const text = typeof raw === "string" ? raw.replace(/\s+/g, "").toUpperCase() : "";
  const wrong = () => new InputError("That is not an IBAN. It starts with two letters and two digits, like BE68 5390 0754 7034.", "iban");
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(text)) throw wrong();
  if (text.startsWith("BE") && text.length !== 16) throw wrong();
  const moved = text.slice(4) + text.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const value = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of value) rest = (rest * 10 + Number(d)) % 97;
  }
  if (rest !== 1) throw new InputError("These digits are not a valid IBAN: the check digits do not match. Check each character.", "iban");
  return text;
}

export interface Address {
  street: string;
  postalCode: string;
  city: string;
  country: string;
}

const FIELDS: { key: keyof Address; label: string; max: number }[] = [
  { key: "street", label: "street and number", max: 120 },
  { key: "postalCode", label: "postal code", max: 12 },
  { key: "city", label: "city", max: 80 },
  { key: "country", label: "country", max: 60 },
];

/** An address from a form: street, postal code and city are needed, the country may be left out (Belgium). */
export function cleanAddress(raw: unknown): Address {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = {} as Address;
  for (const f of FIELDS) {
    const value = input[f.key];
    const text = typeof value === "string" ? value.trim() : "";
    if (!text && f.key !== "country")
      throw new InputError(`Enter the ${f.label}.`, f.key, { key: "Enter the {{label}}.", values: { label: f.label } });
    if (text.length > f.max)
      throw new InputError(`The ${f.label} can have at most ${f.max} characters.`, f.key, {
        key: "The {{label}} can have at most {{max}} characters.",
        values: { label: f.label, max: f.max },
      });
    out[f.key] = text || "Belgium";
  }
  return out;
}

const ibanContext = (staffId: string) => `staff.iban_sealed:${staffId}`;
const addressContext = (staffId: string) => `staff.address_sealed:${staffId}`;
const isEmpty = (raw: unknown) => raw == null || (typeof raw === "string" && raw.trim() === "");

async function mustExist(scope: CompanyScope, staffId: string): Promise<void> {
  const person = await scope.selectFrom("staff").select("id").where("id", "=", staffId).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more.", "staffId");
}

/** Keeps a person's bank account, sealed; empty takes it away. */
export async function setBankAccount(scope: CompanyScope, sealer: Sealer, staffId: string, raw: unknown): Promise<void> {
  await mustExist(scope, staffId);
  const sealed = isEmpty(raw) ? null : sealer.seal(cleanIban(raw), ibanContext(staffId));
  await scope.updateTable("staff").set({ iban_sealed: sealed }).where("id", "=", staffId).execute();
}

/** Keeps a person's home address, sealed; an empty one (every field empty) takes it away. */
export async function setHomeAddress(scope: CompanyScope, sealer: Sealer, staffId: string, raw: unknown): Promise<void> {
  await mustExist(scope, staffId);
  const empty = raw == null || (typeof raw === "object" && FIELDS.every((f) => isEmpty((raw as Record<string, unknown>)[f.key])));
  const sealed = empty ? null : sealer.seal(JSON.stringify(cleanAddress(raw)), addressContext(staffId));
  await scope.updateTable("staff").set({ address_sealed: sealed }).where("id", "=", staffId).execute();
}

/** One person's bank account and address, opened. Only for a role with `hr`; the caller writes it to the security log. */
export async function privateDetails(
  scope: CompanyScope,
  sealer: Sealer,
  staffId: string,
): Promise<{ iban: string | null; address: Address | null }> {
  const row = await scope.selectFrom("staff").select(["iban_sealed", "address_sealed"]).where("id", "=", staffId).executeTakeFirst();
  if (!row) throw new InputError("That person isn't in the list any more.", "staffId");
  const open = <T>(sealed: string | null, context: string, read: (text: string) => T): T | null => {
    if (!sealed) return null;
    try {
      return read(sealer.open(sealed, context));
    } catch {
      // Sealed with another key: shown as missing, never as something wrong.
      return null;
    }
  };
  return {
    iban: open(row.iban_sealed, ibanContext(staffId), (t) => t),
    address: open(row.address_sealed, addressContext(staffId), (t) => JSON.parse(t) as Address),
  };
}

/** Whether a person has a bank account and an address on file, without opening either. */
export async function hasPrivateDetails(scope: CompanyScope, staffId: string): Promise<{ iban: boolean; address: boolean }> {
  const row = await scope.selectFrom("staff").select(["iban_sealed", "address_sealed"]).where("id", "=", staffId).executeTakeFirst();
  return { iban: row?.iban_sealed != null, address: row?.address_sealed != null };
}
