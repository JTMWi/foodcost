import type { Context, Hono } from "hono";
import {
  addCustomer,
  isVatCode,
  issueSale,
  listCustomers,
  SALES_CODE,
  vatOn,
  vatPercent,
  VAT_CODES,
  type VatCode,
} from "@foodcost/accounting";
import { getCompanyApps } from "@foodcost/auth";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { getCustomer, invoiceBasis, markInvoiced } from "@foodcost/rental";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Invoice from a rental booking (ADR 0044, phase 4), by a button and never by itself, once per booking. An ordinary invoice of the books
 * (`issueSale`: numbered, posted, on the receivables list) with a line per item and one for the delivery, all at one VAT rate; the
 * rate cards are typed without VAT, so the books add it. The deposit is money held, not turnover, and is not on the invoice. A business
 * is invoiced as a Peppol file from the books (`GET /books/sales/:id/peppol`), which needs its Belgian VAT number. This server file is
 * the only place that joins rental and the books.
 */
const RATES = [0, 6, 12, 21];

function codeFor(percent: number, date: string): VatCode {
  const code = VAT_CODES.find((c) => c !== "X" && vatPercent(c, date) === percent);
  if (!code) throw new InputError(`There is no VAT code for ${percent}% on ${date}. Choose another rate.`, "vatPercent");
  return code;
}

export function rentalInvoiceRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, run, body } = k;
  const today = () => new Date().toISOString().slice(0, 10);
  const mayInvoice = (c: Context<Env>) => allowed(c, "rental", "write") && allowed(c, "books", "write");

  async function view(s: CompanyScope, c: Context<Env>, id: string, percent: number) {
    const b = await invoiceBasis(s, id);
    const apps = await getCompanyApps(s, "kitchen");
    const net = b.lines.reduce((a, l) => a + l.netCents, 0);
    const vat = vatOn(net, percent);
    let made: { id: string; number: string | null; totalCents: number } | null = null;
    if (b.saleId) {
      const r = await s
        .selectFrom("ledger_sales")
        .select(["number", "year_id", "total_cents"])
        .where("id", "=", b.saleId)
        .executeTakeFirst();
      const y = r ? await s.selectFrom("ledger_years").select("start_date").where("id", "=", r.year_id).executeTakeFirst() : null;
      made = {
        id: b.saleId,
        number: r && y ? `${y.start_date.slice(0, 4)}/${String(r.number).padStart(4, "0")}` : null,
        totalCents: r ? Number(r.total_cents) : 0,
      };
    }
    return {
      may: mayInvoice(c) && apps.accounting,
      accountingOn: apps.accounting,
      billable: b.billable,
      status: b.booking.status,
      vatPercent: percent,
      rates: RATES,
      netCents: net,
      vatCents: vat,
      totalCents: net + vat,
      lines: b.lines,
      /** The deposit is held, not billed: shown so nobody expects it on the invoice. */
      depositCents:
        (await s.selectFrom("rental_bookings").select("deposit_cents").where("id", "=", id).executeTakeFirst())?.deposit_cents ?? 0,
      made,
    };
  }

  const rateOf = (raw: unknown): number => {
    const n = raw === undefined || raw === null || raw === "" ? 21 : Number(raw);
    if (!RATES.includes(n)) throw new InputError("Choose 0, 6, 12 or 21 percent.", "vatPercent");
    return n;
  };

  /** What the button would make, without making anything. */
  app.get("/rental/bookings/:id/invoice", async (c) => {
    if (!allowed(c, "rental", "write") || !allowed(c, "books", "read")) return refuse(c);
    const percent = rateOf(c.req.query("vatPercent"));
    return c.json(await run(c, (s) => view(s, c, c.req.param("id"), percent)));
  });

  app.post("/rental/bookings/:id/invoice", async (c) => {
    if (!mayInvoice(c)) return refuse(c);
    const input = await body<{ vatPercent?: unknown; date?: unknown; dueDate?: unknown }>(c);
    const percent = rateOf(input.vatPercent);
    const userId = c.get("member").userId;
    const open = sealer;
    return c.json(
      await run(c, async (s) => {
        if (!(await getCompanyApps(s, "kitchen")).accounting)
          throw new InputError("Switch Accounting on under Apps first: invoices are part of it.");
        const id = c.req.param("id");
        const b = await invoiceBasis(s, id);
        if (b.saleId) throw new InputError("The invoice was made already.");
        if (!b.billable) throw new InputError("Confirm the booking first: a request or a cancelled booking is not invoiced.");
        if (!b.lines.length) throw new InputError("There is nothing to invoice: every item is free of charge.");
        if (!open) throw new InputError("This install has no key for sealed details yet. Ask whoever runs the server.");
        const date = typeof input.date === "string" && input.date ? input.date : today();
        const who = await getCustomer(s, open, b.customerId);
        if (who.kind === "business" && !/^BE\s?\d{4}[\s.]?\d{3}[\s.]?\d{3}$/i.test((who.vatNumber ?? "").trim()))
          throw new InputError(
            "An invoice to a business goes out as a Peppol file, which needs its Belgian VAT number, like BE0123456789. Add it to the customer first.",
          );

        // The customer of the books: the one with this name, or a new one made from the rental customer.
        const known = (await listCustomers(s)).find((x) => !x.archived && x.name.toLowerCase() === who.name.toLowerCase());
        const customer =
          known ??
          (await addCustomer(s, { name: who.name, vatNumber: who.vatNumber ?? "", address: who.address ?? "", email: who.email ?? "" }));

        const code = codeFor(percent, date);
        if (!isVatCode(code)) throw new InputError("Choose another rate.", "vatPercent");
        const account = await s.selectFrom("ledger_accounts").select("id").where("code", "=", SALES_CODE[code]).executeTakeFirst();
        if (!account) throw new InputError(`Account ${SALES_CODE[code]} is missing. Add it under Accounts first.`);
        const sale = await issueSale(
          s,
          {
            customerId: customer.id,
            date,
            dueDate: input.dueDate || undefined,
            lines: b.lines.map((l) => ({ accountId: account.id, netCents: l.netCents, vatCode: code, description: l.description })),
            note: `Rental ${b.booking.number}`,
          },
          { userId },
        );
        await markInvoiced(s, id, sale.id);
        return { saleId: sale.id, number: sale.number, totalCents: sale.totalCents };
      }),
    );
  });
}
