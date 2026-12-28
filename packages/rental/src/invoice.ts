import { InputError, type CompanyScope } from "@foodcost/db";
import { getBooking } from "./bookings.ts";

/*
 * Invoice from a booking (ADR 0044, phase 4). What is billed is what the booking says: each item's price and the delivery fee, as
 * net amounts (the rate cards are typed without VAT; the books add it). The deposit is not turnover and is never on the invoice.
 * The invoice itself is made by the server file that joins rental and the books; this package only says what goes on it and
 * remembers, once, that it was made.
 */
export interface InvoiceLine {
  description: string;
  netCents: number;
}

const BILLABLE = ["confirmed", "out", "returned", "closed"] as const;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The lines of the invoice and the booking's customer, or why there is none to make. */
export async function invoiceBasis(scope: CompanyScope, id: string) {
  const b = await getBooking(scope, id, { withMoney: true });
  const row = await scope.selectFrom("rental_bookings").select(["sale_id", "customer_id"]).where("id", "=", id).executeTakeFirst();
  const lines: InvoiceLine[] = b.lines.map((l) => ({
    description: `${b.number} ${l.assetName}${l.qty > 1 ? ` × ${l.qty}` : ""}, ${day(b.from)} to ${day(b.to)}`,
    netCents: l.priceCents ?? 0,
  }));
  if ((b.deliveryFeeCents ?? 0) > 0) lines.push({ description: `${b.number} delivery`, netCents: b.deliveryFeeCents! });
  return {
    booking: b,
    customerId: row!.customer_id,
    saleId: row!.sale_id,
    billable: (BILLABLE as readonly string[]).includes(b.status),
    lines: lines.filter((l) => l.netCents > 0),
  };
}

/** Remembers the invoice made from a booking. Once. */
export async function markInvoiced(scope: CompanyScope, id: string, saleId: string): Promise<void> {
  const r = await scope.selectFrom("rental_bookings").select("sale_id").where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That booking is gone.");
  if (r.sale_id) throw new InputError("The invoice was made already.");
  await scope.updateTable("rental_bookings").set({ sale_id: saleId }).where("id", "=", id).execute();
}
