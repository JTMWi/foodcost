import type { Context, Hono } from "hono";
import {
  bookBill,
  type BillInput,
  cleanIban,
  getBill,
  getSupplierDetails,
  ibanOk,
  invoicePrefill,
  listBills,
  listSuppliers,
  payables,
  payBill,
  sepaFile,
  setSupplierDetails,
} from "@foodcost/accounting";
import { InputError, type Sealer } from "@foodcost/db";
import type { Env, Kit } from "./route-kit.ts";

const NO_KEY =
  "This server has no seal key (FOODCOST_SEAL_KEY), so it can't keep bank accounts safely. Ask whoever runs the server to set one.";

/**
 * Purchases and payables in the books (ADR 0035, phase 2): bills (a supplier's invoice or credit note, booked at once), what is
 * owed per supplier, payments, a supplier's VAT number and sealed bank account, and a SEPA file to pay several bills at once.
 * A bill from an imported invoice (`/books/from-invoice`) needs food costing as well as accounting (`appsOfPath`): with food
 * costing off there is no invoice import, and the bill is typed. Nothing here changes an invoice or its prices.
 */
export function billRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, run, body, log, passwordAgain } = k;
  const by = (c: Context<Env>) => ({ userId: c.get("member").userId });
  const can = (c: Context<Env>, action: "read" | "write") => allowed(c, "books", action);
  const today = () => new Date().toISOString().slice(0, 10);

  app.get("/books/bills", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json({ bills: await run(c, (s) => listBills(s, { open: c.req.query("open") === "1" })) });
  });
  app.get("/books/bills/:id", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, (s) => getBill(s, c.req.param("id"))));
  });
  app.post("/books/bills", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<BillInput & { invoiceId?: unknown }>(c);
    // A bill says it came from an imported invoice only through its own id, which must be one of this business's.
    const sourceId = typeof input.invoiceId === "string" && input.invoiceId ? input.invoiceId : null;
    const made = await run(c, async (s) => {
      if (sourceId) {
        const pre = await invoicePrefill(s, sourceId);
        if (pre.billId) throw new InputError("That invoice has a bill already.", "invoiceId");
      }
      return bookBill(s, input, by(c), sourceId ? { source: "invoice", sourceId } : {});
    });
    await log(c, "books.bill_booked", { bill: made.id, total: made.totalCents });
    return c.json(made, 201);
  });
  app.post("/books/bills/:id/pay", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ date?: unknown; amountCents?: unknown }>(c);
    const paid = await run(c, (s) => payBill(s, c.req.param("id"), input, by(c)));
    await log(c, "books.bill_paid", { bill: paid.id });
    return c.json(paid);
  });
  app.get("/books/payables", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, (s) => payables(s, today())));
  });

  /** What the importer read on an applied invoice, to start a bill from; closed while food costing is off. */
  app.get("/books/from-invoice/:invoiceId", async (c) => {
    if (!can(c, "write")) return refuse(c);
    return c.json(await run(c, (s) => invoicePrefill(s, c.req.param("invoiceId"))));
  });

  app.get("/books/suppliers", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json({ suppliers: await run(c, listSuppliers) });
  });
  app.get("/books/suppliers/:vendorId", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const d = await run(c, (s) => getSupplierDetails(s, sealer, c.req.param("vendorId")));
    // Someone who only reads sees the last four characters of the account, never all of it.
    const iban = d.iban && !can(c, "write") ? `${"*".repeat(Math.max(0, d.iban.length - 4))}${d.iban.slice(-4)}` : d.iban;
    return c.json({ ...d, iban, canSeal: sealer !== null });
  });
  app.put("/books/suppliers/:vendorId", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ vatNumber?: unknown; address?: unknown; iban?: unknown }>(c);
    if (!sealer) throw new InputError(NO_KEY, "iban");
    const id = c.req.param("vendorId");
    await run(c, (s) => setSupplierDetails(s, sealer, id, input));
    await log(c, "books.supplier_details_changed", { vendor: id });
    return c.json({ ok: true });
  });

  /** A SEPA file for the chosen open invoices. It pays nothing: the person sends it to their bank and records the payments. */
  app.post("/books/payments/sepa", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    if (!sealer) throw new InputError(NO_KEY, "iban");
    const input = await body<{ billIds?: unknown; date?: unknown; debtorName?: unknown; debtorIban?: unknown }>(c);
    const ids = Array.isArray(input.billIds) ? input.billIds.filter((x): x is string => typeof x === "string") : [];
    if (ids.length === 0 || ids.length > 500) throw new InputError("Choose between 1 and 500 bills.", "billIds");
    const debtorIban = cleanIban(input.debtorIban);
    if (!ibanOk(debtorIban)) throw new InputError("Write your own bank account number, as on your bank card.", "debtorIban");
    const debtorName = typeof input.debtorName === "string" ? input.debtorName.trim() : "";
    if (!debtorName) throw new InputError("Write the name on your bank account.", "debtorName");
    const date = typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : today();
    const file = await run(c, async (s) => {
      const payments = [];
      for (const id of ids) {
        const bill = await getBill(s, id);
        if (bill.kind === "credit") throw new InputError(`${bill.number} is a credit note, not something to pay.`, "billIds");
        if (bill.openCents <= 0) throw new InputError(`${bill.number} from ${bill.vendorName} is paid already.`, "billIds");
        const d = bill.vendorId ? await getSupplierDetails(s, sealer, bill.vendorId) : null;
        if (!d?.iban) throw new InputError(`${bill.vendorName} has no bank account yet. Add it first.`, "billIds");
        payments.push({ id: bill.id, name: bill.vendorName, iban: d.iban, cents: bill.openCents, reference: bill.number });
      }
      return sepaFile({ debtorName, debtorIban, date, messageId: `FC${Date.now()}`, payments });
    });
    await log(c, "books.sepa_file", { bills: ids.length });
    c.header("Content-Type", "application/xml; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="payments-${today()}.xml"`);
    return c.body(file);
  });
}
