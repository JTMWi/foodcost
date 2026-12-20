import { InputError, type CompanyScope } from "@foodcost/db";

export const LANGUAGES = ["nl", "fr", "en"] as const;
export type QuoteLanguage = (typeof LANGUAGES)[number];

export interface Contact {
  id: string;
  name: string;
  business: string | null;
  vatNumber: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  language: QuoteLanguage;
  archived: boolean;
}
export interface ContactInput {
  name?: unknown;
  business?: unknown;
  vatNumber?: unknown;
  email?: unknown;
  phone?: unknown;
  address?: unknown;
  language?: unknown;
}
type Row = {
  id: string;
  name: string;
  business: string | null;
  vat_number: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  language: string;
  archived_at: number | null;
};
const view = (r: Row): Contact => ({
  id: r.id,
  name: r.name,
  business: r.business,
  vatNumber: r.vat_number,
  email: r.email,
  phone: r.phone,
  address: r.address,
  language: (LANGUAGES as readonly string[]).includes(r.language) ? (r.language as QuoteLanguage) : "nl",
  archived: r.archived_at !== null,
});

export function text(raw: unknown, max: number, field: string, what: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new InputError(`Type the ${what} as text.`, field);
  const t = raw.trim().replace(/[ \t]+/g, " ");
  if (!t) return null;
  if (t.length > max) throw new InputError(`Keep the ${what} under ${max} characters.`, field);
  return t;
}
export function languageOf(raw: unknown, fallback: QuoteLanguage = "nl"): QuoteLanguage {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (typeof raw === "string" && (LANGUAGES as readonly string[]).includes(raw)) return raw as QuoteLanguage;
  throw new InputError("Choose Dutch, French or English.", "language");
}

function clean(input: ContactInput) {
  const name = text(input.name, 120, "name", "name");
  if (!name) throw new InputError("Type the name of the person to make the quote for.", "name");
  const email = text(input.email, 120, "email", "email address");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError("That email address is not right.", "email");
  let vat = text(input.vatNumber, 20, "vatNumber", "VAT number");
  if (vat) {
    vat = vat.replace(/[\s.]+/g, "").toUpperCase();
    if (!/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(vat))
      throw new InputError("Write the VAT number with its country letters, like BE0123456789.", "vatNumber");
  }
  return {
    name,
    business: text(input.business, 120, "business", "company name"),
    vat_number: vat,
    email,
    phone: text(input.phone, 40, "phone", "phone number"),
    address: text(input.address, 300, "address", "address"),
    language: languageOf(input.language),
  };
}

export async function addContact(scope: CompanyScope, input: ContactInput, now = Date.now()): Promise<Contact> {
  const row = { id: crypto.randomUUID(), ...clean(input), archived_at: null, created_at: now };
  await scope.insertInto("quote_contacts", row).execute();
  return view(row);
}
export async function updateContact(scope: CompanyScope, id: string, input: ContactInput): Promise<Contact> {
  await getContact(scope, id);
  await scope.updateTable("quote_contacts").set(clean(input)).where("id", "=", id).execute();
  return getContact(scope, id);
}
export async function archiveContact(scope: CompanyScope, id: string, archived: boolean, now = Date.now()): Promise<void> {
  await getContact(scope, id);
  await scope
    .updateTable("quote_contacts")
    .set({ archived_at: archived ? now : null })
    .where("id", "=", id)
    .execute();
}
export async function getContact(scope: CompanyScope, id: string): Promise<Contact> {
  const r = await scope.selectFrom("quote_contacts").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That contact is gone.", "contactId");
  return view(r);
}
export async function listContacts(scope: CompanyScope): Promise<Contact[]> {
  return (await scope.selectFrom("quote_contacts").selectAll().orderBy("name").execute()).map(view);
}
