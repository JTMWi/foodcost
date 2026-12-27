import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";

/*
 * Who rents (ADR 0044, phase 2). The name, the kind and a business's VAT number are plain: lists and invoices need them. The email,
 * the phone number, the address and the note are personal data and are stored sealed (context `rental_customers.<column>:<id>`,
 * ADR 0001). No copy of an ID card or licence is kept; the note is for what the business needs to remember, such as "check the
 * driver's licence at hand-over". `eraseCustomer` blanks a customer who has no booking; one who has stays by name for the books.
 */
export const CUSTOMER_KINDS = ["person", "business"] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];
export const CUSTOMERS_MAX = 20_000;

export interface CustomerInput {
  kind?: unknown;
  name?: unknown;
  vatNumber?: unknown;
  email?: unknown;
  phone?: unknown;
  address?: unknown;
  note?: unknown;
}
export interface Customer {
  id: string;
  kind: CustomerKind;
  name: string;
  vatNumber: string | null;
  archivedAt: number | null;
}
export interface CustomerDetails extends Customer {
  email: string | null;
  phone: string | null;
  address: string | null;
  note: string | null;
}

function text(raw: unknown, max: number, field: string, what: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new InputError(`The ${what} must be text.`, field);
  const v = raw.trim();
  if (!v) return null;
  if (v.length > max) throw new InputError(`Keep the ${what} to ${max} characters or fewer.`, field);
  return v;
}

const col = (c: string, id: string) => `rental_customers.${c}:${id}`;

export async function saveCustomer(
  scope: CompanyScope,
  sealer: Sealer,
  input: CustomerInput,
  id?: string,
  now = Date.now(),
): Promise<string> {
  const kind = input.kind === undefined ? "person" : input.kind;
  if (kind !== "person" && kind !== "business") throw new InputError("Choose person or business.", "kind");
  const name = text(input.name, 120, "name", "name");
  if (!name) throw new InputError("Give the customer's name.", "name");
  const vat = text(input.vatNumber, 20, "vatNumber", "VAT number");
  if (vat && kind !== "business") throw new InputError("A VAT number belongs to a business.", "vatNumber");
  const plain = vat ? vat.replace(/[\s.]/g, "").toUpperCase() : null;
  const clean = {
    email: text(input.email, 200, "email", "email address"),
    phone: text(input.phone, 40, "phone", "phone number"),
    address: text(input.address, 300, "address", "address"),
    note: text(input.note, 500, "note", "note"),
  };
  if (clean.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.email))
    throw new InputError("That does not look like an email address.", "email");
  if (id === undefined) {
    const n = await scope
      .selectFrom("rental_customers")
      .select((eb) => eb.fn.countAll().as("n"))
      .executeTakeFirst();
    if (Number(n?.n ?? 0) >= CUSTOMERS_MAX) throw new InputError("There are too many customers. Remove old ones first.");
    const newId = crypto.randomUUID();
    await scope
      .insertInto("rental_customers", {
        id: newId,
        kind,
        name,
        vat_number: plain,
        email: clean.email === null ? null : sealer.seal(clean.email, col("email", newId)),
        phone: clean.phone === null ? null : sealer.seal(clean.phone, col("phone", newId)),
        address: clean.address === null ? null : sealer.seal(clean.address, col("address", newId)),
        note: clean.note === null ? null : sealer.seal(clean.note, col("note", newId)),
        archived_at: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return newId;
  }
  const found = await scope.selectFrom("rental_customers").select("id").where("id", "=", id).executeTakeFirst();
  if (!found) throw new InputError("That customer is gone.");
  await scope
    .updateTable("rental_customers")
    .set({
      kind,
      name,
      vat_number: plain,
      email: clean.email === null ? null : sealer.seal(clean.email, col("email", id)),
      phone: clean.phone === null ? null : sealer.seal(clean.phone, col("phone", id)),
      address: clean.address === null ? null : sealer.seal(clean.address, col("address", id)),
      note: clean.note === null ? null : sealer.seal(clean.note, col("note", id)),
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
  return id;
}

type Row = {
  id: string;
  kind: CustomerKind;
  name: string;
  vat_number: string | null;
  archived_at: number | null;
};
const plainOf = (r: Row): Customer => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  vatNumber: r.vat_number,
  archivedAt: r.archived_at === null ? null : Number(r.archived_at),
});

/** The customers by name; `search` matches the name only (the details are sealed). */
export async function listCustomers(
  scope: CompanyScope,
  opts: { search?: string; archived?: boolean; limit?: number } = {},
): Promise<Customer[]> {
  let q = scope.selectFrom("rental_customers").select(["id", "kind", "name", "vat_number", "archived_at"]);
  q = opts.archived ? q.where("archived_at", "is not", null) : q.where("archived_at", "is", null);
  const rows = await q.orderBy("name").limit(CUSTOMERS_MAX).execute();
  const s = opts.search?.trim().toLowerCase();
  const out = rows.map(plainOf).filter((c) => !s || c.name.toLowerCase().includes(s));
  return out.slice(0, opts.limit ?? 200);
}

/** One customer with the sealed details opened. The caller decides who may ask (the route asks `rental write`). */
export async function getCustomer(scope: CompanyScope, sealer: Sealer, id: string): Promise<CustomerDetails> {
  const r = await scope.selectFrom("rental_customers").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That customer is gone.");
  const open = (c: "email" | "phone" | "address" | "note") => (r[c] === null ? null : sealer.open(r[c], col(c, id)));
  return { ...plainOf(r), email: open("email"), phone: open("phone"), address: open("address"), note: open("note") };
}

export async function setCustomerArchived(scope: CompanyScope, id: string, archived: boolean, now = Date.now()): Promise<void> {
  const r = await scope.selectFrom("rental_customers").select("id").where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That customer is gone.");
  await scope
    .updateTable("rental_customers")
    .set({ archived_at: archived ? now : null, updated_at: now })
    .where("id", "=", id)
    .execute();
}

/** Removes the personal details. A customer with bookings stays by name (the bookings and invoices name them); one with none is deleted. */
export async function eraseCustomer(scope: CompanyScope, id: string, now = Date.now()): Promise<"deleted" | "blanked"> {
  const r = await scope.selectFrom("rental_customers").select("id").where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That customer is gone.");
  const used = await scope.selectFrom("rental_bookings").select("id").where("customer_id", "=", id).executeTakeFirst();
  if (!used) {
    await scope.deleteFrom("rental_customers").where("id", "=", id).execute();
    return "deleted";
  }
  await scope
    .updateTable("rental_customers")
    .set({ email: null, phone: null, address: null, note: null, vat_number: null, archived_at: now, updated_at: now })
    .where("id", "=", id)
    .execute();
  return "blanked";
}
