import { randomBytes } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";

/** What a guest may order ahead: at most this far from now. */
export const AHEAD_DAYS = 14;
const ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

export interface GuestOrder {
  id: string;
  siteId: string;
  kitchenOrderId: string;
  /** The guest's own code to look at the order again. */
  code: string;
  name: string;
  phone: string | null;
  note: string | null;
  readyAt: number;
  payStatus: "at_pickup";
  createdAt: number;
}

const text = (v: unknown, max: number): string | null => {
  if (v == null) return null;
  const t = String(v).replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/** The guest's words, checked: a name to call out, a phone only if given, a note. */
export function cleanGuest(input: { name?: unknown; phone?: unknown; note?: unknown }) {
  const name = text(input.name, 40);
  if (!name) throw new InputError("Say whose name the order is under.", "name");
  const phone = text(input.phone, 30);
  if (phone && !/^[+0-9][0-9 ./()-]{4,}$/.test(phone)) throw new InputError("That phone number does not look right.", "phone");
  return { name, phone, note: text(input.note, 200) };
}

/** The pickup time: not sooner than the page's notice, not further off than AHEAD_DAYS. */
export function cleanPickup(raw: unknown, leadMinutes: number, now: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) throw new InputError("Choose when you will pick it up.", "readyAt");
  if (raw < now + leadMinutes * 60_000 - 60_000)
    throw new InputError(`The earliest pickup is ${leadMinutes} minutes from now.`, "readyAt", {
      key: "The earliest pickup is {{minutes}} minutes from now.",
      values: { minutes: leadMinutes },
    });
  if (raw > now + AHEAD_DAYS * 86_400_000) throw new InputError(`You can order at most ${AHEAD_DAYS} days ahead.`, "readyAt");
  return Math.round(raw);
}

const view = (r: {
  id: string;
  site_id: string;
  kitchen_order_id: string;
  code: string;
  name: string;
  phone: string | null;
  note: string | null;
  ready_at: number;
  pay_status: "at_pickup";
  created_at: number;
}): GuestOrder => ({
  id: r.id,
  siteId: r.site_id,
  kitchenOrderId: r.kitchen_order_id,
  code: r.code,
  name: r.name,
  phone: r.phone,
  note: r.note,
  readyAt: Number(r.ready_at),
  payStatus: r.pay_status,
  createdAt: Number(r.created_at),
});

/** Keeps what a guest sent, next to the kitchen order it became. Returns the guest's own code. */
export async function recordGuestOrder(
  scope: CompanyScope,
  input: {
    pageId: string;
    siteId: string;
    kitchenOrderId: string;
    name: string;
    phone: string | null;
    note: string | null;
    readyAt: number;
  },
  now = Date.now(),
): Promise<GuestOrder> {
  const bytes = randomBytes(10);
  const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  const id = crypto.randomUUID();
  await scope
    .insertInto("guest_orders", {
      id,
      site_id: input.siteId,
      page_id: input.pageId,
      kitchen_order_id: input.kitchenOrderId,
      code,
      name: input.name,
      phone: input.phone,
      note: input.note,
      ready_at: input.readyAt,
      pay_status: "at_pickup",
      created_at: now,
    })
    .execute();
  return view({
    id,
    site_id: input.siteId,
    kitchen_order_id: input.kitchenOrderId,
    code,
    name: input.name,
    phone: input.phone,
    note: input.note,
    ready_at: input.readyAt,
    pay_status: "at_pickup",
    created_at: now,
  });
}

export async function guestOrderByCode(scope: CompanyScope, code: string): Promise<GuestOrder | null> {
  const r = await scope.selectFrom("guest_orders").selectAll().where("code", "=", code).executeTakeFirst();
  return r ? view(r) : null;
}

/** The newest guest orders of a site, for the person who runs the kitchen. */
export async function listGuestOrders(scope: CompanyScope, siteId: string, limit = 50): Promise<GuestOrder[]> {
  return (
    await scope.selectFrom("guest_orders").selectAll().where("site_id", "=", siteId).orderBy("created_at", "desc").limit(limit).execute()
  ).map(view);
}

/** Takes the phone number off orders older than `before`: it is kept only until the order has been picked up. */
export async function forgetPhones(scope: CompanyScope, before: number): Promise<void> {
  await scope.updateTable("guest_orders").set({ phone: null }).where("created_at", "<", before).where("phone", "is not", null).execute();
}
