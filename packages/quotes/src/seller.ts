import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Who makes the offer (ADR 0038, phase Q2): typed once and kept as the company setting `quotes.seller`, apart from the books' own seller
 * details so a business can use quotes without accounting. A version keeps a copy of what was typed when it was sent.
 */
export const SELLER_KEY = "quotes.seller";
export interface Seller {
  name: string;
  address: string;
  vatNumber: string;
  email: string;
  phone: string;
  /** A line under the offer, like how to pay. */
  footer: string;
}
const EMPTY: Seller = { name: "", address: "", vatNumber: "", email: "", phone: "", footer: "" };
const LIMITS: Record<keyof Seller, number> = { name: 120, address: 300, vatNumber: 20, email: 120, phone: 40, footer: 400 };

export async function getSeller(scope: CompanyScope): Promise<Seller> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", SELLER_KEY).executeTakeFirst();
  try {
    const parsed = JSON.parse(row?.value ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      (Object.keys(EMPTY) as (keyof Seller)[]).map((k) => [k, typeof parsed[k] === "string" ? (parsed[k] as string) : ""]),
    ) as unknown as Seller;
  } catch {
    return { ...EMPTY };
  }
}

export async function setSeller(scope: CompanyScope, input: Partial<Record<keyof Seller, unknown>>, now = Date.now()): Promise<Seller> {
  const out = { ...EMPTY };
  for (const k of Object.keys(EMPTY) as (keyof Seller)[]) {
    const v = input[k];
    if (v == null || v === "") continue;
    if (typeof v !== "string") throw new InputError("Type text.", k);
    const text = v.trim();
    if (text.length > LIMITS[k]) throw new InputError(`Keep this under ${LIMITS[k]} characters.`, k);
    out[k] = text;
  }
  if (!out.name) throw new InputError("Type the name of your business.", "name");
  out.vatNumber = out.vatNumber.replace(/[\s.]+/g, "").toUpperCase();
  if (out.vatNumber && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(out.vatNumber))
    throw new InputError("Write the VAT number with its country letters, like BE0123456789.", "vatNumber");
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new InputError("That email address is not right.", "email");
  await scope
    .insertInto("company_settings", { key: SELLER_KEY, value: JSON.stringify(out), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: JSON.stringify(out), updated_at: now }))
    .execute();
  return out;
}
