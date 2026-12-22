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
import { InputError, type CompanyScope } from "@foodcost/db";
import { getQuote, markInvoiced, setTerms, type Quote } from "@foodcost/quotes";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Invoices from an accepted quote (ADR 0038, phase Q4), by a button and never by themselves. One or two invoices, chosen when the quote
 * was made: with a deposit, an invoice for the deposit and later one for the rest; without, one for the whole price. Each is an ordinary
 * invoice of the books (`issueSale`: numbered, posted, on the receivables list), with a line for each VAT rate of the quote, so the
 * invoices together add up to the quote. For a company the contact needs a Belgian VAT number; the invoice is then downloaded as a Peppol file
 * from the books (`GET /books/sales/:id/peppol`, ADR 0035). This server file is the only place that joins quotes and books.
 */
export type Step = "deposit" | "rest";
export interface Piece {
  vatPercent: number;
  netCents: number;
}

/** Splits `total` across `parts` in proportion to their weights, in whole cents that add up to `total` exactly (largest remainder). */
function shares(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map((x) => Math.floor(x));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i]! += 1;
    left -= 1;
  }
  return out;
}

/** The net amount whose own VAT makes `gross`, or the nearest one when no whole cent does. */
function netOf(gross: number, percent: number): number {
  const first = Math.round(gross / (1 + percent / 100));
  for (const n of [first, first - 1, first + 1]) if (n + vatOn(n, percent) === gross) return n;
  return first;
}

/**
 * What each invoice of a quote holds, per VAT rate. Pure. The books work VAT out from the net amount of a line, so each piece is the net
 * amount whose own VAT makes the gross amount the quote asked for (`netOf`); where no whole cent does, it is a cent off, never more.
 */
export function piecesOf(q: Pick<Quote, "totals" | "depositCents">): { deposit: Piece[] | null; rest: Piece[] } {
  const rates = q.totals.byRate;
  const piece = (r: { vatPercent: number }, gross: number): Piece => ({ vatPercent: r.vatPercent, netCents: netOf(gross, r.vatPercent) });
  if (q.depositCents <= 0) return { deposit: null, rest: rates.map((r) => piece(r, r.grossCents)) };
  const gross = shares(
    q.depositCents,
    rates.map((r) => r.grossCents),
  );
  return {
    deposit: rates.map((r, i) => piece(r, gross[i]!)).filter((p) => p.netCents > 0),
    rest: rates.map((r, i) => piece(r, r.grossCents - gross[i]!)).filter((p) => p.netCents > 0),
  };
}

const totalOf = (pieces: Piece[]) => pieces.reduce((a, p) => a + p.netCents + vatOn(p.netCents, p.vatPercent), 0);

/** The VAT code that means `percent` on `date`; the first of A to D, never X. */
function codeFor(percent: number, date: string): VatCode {
  const code = VAT_CODES.find((c) => c !== "X" && vatPercent(c, date) === percent);
  if (!code) throw new InputError(`There is no VAT code for ${percent}% on ${date}. Change the VAT of the quote lines first.`, "date");
  return code;
}

export function quoteInvoiceRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  const today = () => new Date().toISOString().slice(0, 10);
  const mayInvoice = (c: Context<Env>) => allowed(c, "quote", "write") && allowed(c, "books", "write");

  async function view(s: CompanyScope, c: Context<Env>, id: string) {
    const q = await getQuote(s, id, { withCosts: false, today: today() });
    const apps = await getCompanyApps(s, "kitchen");
    const { deposit, rest } = piecesOf(q);
    const sale = async (saleId: string | null) => {
      if (!saleId) return null;
      const r = await s.selectFrom("ledger_sales").select(["number", "year_id", "total_cents"]).where("id", "=", saleId).executeTakeFirst();
      const y = r ? await s.selectFrom("ledger_years").select("start_date").where("id", "=", r.year_id).executeTakeFirst() : null;
      return r && y
        ? { id: saleId, number: `${y.start_date.slice(0, 4)}/${String(r.number).padStart(4, "0")}`, totalCents: Number(r.total_cents) }
        : { id: saleId, number: null, totalCents: null };
    };
    const step = (pieces: Piece[] | null) =>
      pieces ? { totalCents: totalOf(pieces), lines: pieces.map((p) => ({ vatPercent: p.vatPercent, netCents: p.netCents })) } : null;
    return {
      may: mayInvoice(c) && apps.accounting,
      accountingOn: apps.accounting,
      status: q.status,
      audience: q.audience,
      quoteTotalCents: q.totals.totalCents,
      /** The invoices together less the quote: the books work VAT out from the net amount of each line, so it can differ by a few cents. */
      differenceCents: totalOf(deposit ?? []) + totalOf(rest) - q.totals.totalCents,
      depositPercent: q.depositPercent,
      depositCents: q.depositCents,
      depositAmountCents: q.depositAmountCents,
      depositDue: q.depositDue,
      restDue: q.restDue,
      deposit: { ...step(deposit), made: await sale(q.depositSaleId) },
      rest: { ...step(rest), made: await sale(q.saleId) },
    };
  }

  /** What the button would make, without making anything. */
  app.get("/quotes/:id/invoice", async (c) => {
    if (!allowed(c, "quote", "read") || !allowed(c, "books", "read")) return refuse(c);
    return c.json(await run(c, (s) => view(s, c, c.req.param("id"))));
  });

  /** The deposit and the pay-before days of an accepted quote, set before the invoices are made. */
  app.put("/quotes/:id/terms", async (c) => {
    if (!allowed(c, "quote", "write")) return refuse(c);
    const input = await body<{ depositPercent?: unknown; depositCents?: unknown; depositDue?: unknown; restDue?: unknown }>(c);
    return c.json(
      await run(c, async (s) => {
        await setTerms(s, c.req.param("id"), input);
        return view(s, c, c.req.param("id"));
      }),
    );
  });

  app.post("/quotes/:id/invoice", async (c) => {
    if (!mayInvoice(c)) return refuse(c);
    const input = await body<{ step?: unknown; date?: unknown; dueDate?: unknown }>(c);
    const userId = c.get("member").userId;
    return c.json(
      await run(c, async (s) => {
        if (!(await getCompanyApps(s, "kitchen")).accounting)
          throw new InputError("Switch Accounting on under Apps first: invoices are part of it.");
        const step: Step | null = input.step === "deposit" || input.step === "rest" ? input.step : null;
        if (!step) throw new InputError("Choose the deposit invoice or the invoice for the rest.", "step");
        const date = typeof input.date === "string" && input.date ? input.date : today();
        const q = await getQuote(s, c.req.param("id"), { withCosts: false, today: today() });
        if (q.status !== "accepted" && q.status !== "done") throw new InputError("Only a quote the customer accepted can be invoiced.");
        // A company is invoiced as a Peppol file (ADR 0035, amendment): it needs the VAT number to address the file.
        if (q.audience !== "private" && !/^BE\s?\d{4}[\s.]?\d{3}[\s.]?\d{3}$/i.test((q.contact.vatNumber ?? "").trim()))
          throw new InputError(
            "An invoice to a company goes out as a Peppol file, which needs its Belgian VAT number, like BE0123456789. Add it to the quote's contact first.",
          );
        const { deposit, rest } = piecesOf(q);
        if (step === "deposit" && !deposit) throw new InputError("This quote asks for no deposit.", "step");
        if (step === "deposit" && q.depositSaleId) throw new InputError("The deposit invoice was made already.", "step");
        if (step === "rest" && q.saleId) throw new InputError("The invoice for the rest was made already.", "step");
        if (step === "rest" && deposit && !q.depositSaleId) throw new InputError("Make the deposit invoice first.", "step");
        const pieces = step === "deposit" ? deposit! : rest;
        if (!pieces.length) throw new InputError("There is nothing left to invoice.", "step");

        // The customer of the books: the one with this name, or a new one made from the quote's contact.
        const who = q.contact.business?.trim() || q.contact.name;
        const known = (await listCustomers(s)).find((x) => !x.archived && x.name.toLowerCase() === who.toLowerCase());
        const customer =
          known ??
          (await addCustomer(s, {
            name: who,
            vatNumber: q.contact.vatNumber ?? "",
            address: q.contact.address ?? "",
            email: q.contact.email ?? "",
          }));

        const label =
          step === "deposit"
            ? q.depositPercent
              ? `deposit of ${q.depositPercent}%`
              : "deposit"
            : q.depositSaleId
              ? "the rest, after the deposit"
              : "the whole price";
        const lines = [];
        for (const p of pieces) {
          const code = codeFor(p.vatPercent, date);
          if (!isVatCode(code)) continue;
          const account = await s.selectFrom("ledger_accounts").select("id").where("code", "=", SALES_CODE[code]).executeTakeFirst();
          if (!account) throw new InputError(`Account ${SALES_CODE[code]} is missing. Add it under Accounts first.`);
          lines.push({
            accountId: account.id,
            netCents: p.netCents,
            vatCode: code,
            description: `${q.number} ${q.title ?? ""} ${label}, VAT ${p.vatPercent}%`.replace(/\s+/g, " ").trim(),
          });
        }
        const sale = await issueSale(
          s,
          // The day typed now wins; otherwise the pay-before day set for this invoice with the quote's terms.
          {
            customerId: customer.id,
            date,
            dueDate: input.dueDate || (step === "deposit" ? q.depositDue : q.restDue) || undefined,
            lines,
            note: `Quote ${q.number}: ${label}`,
          },
          { userId },
        );
        await markInvoiced(s, q.id, step === "deposit" ? "deposit" : "rest", sale.id);
        return { saleId: sale.id, number: sale.number, totalCents: sale.totalCents, quoteTotalCents: q.totals.totalCents };
      }),
    );
  });
}
