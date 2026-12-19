import type { Context, Hono } from "hono";
import {
  bankStatus,
  bookBankLine,
  cashBook,
  cashMove,
  bookTillCashCount,
  listTillCashCounts,
  countCash,
  ignoreBankLine,
  importStatement,
  listBankLines,
  listCashCounts,
  type BookTarget,
  type CashMoveInput,
} from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Bank and cash in the books (ADR 0035, phase 4): a statement file (CODA, CAMT.053 or CSV, sent as the raw body with its name in
 * `?filename=`) becomes bank lines that wait for a person to book them against a bill, an invoice or an account; and the cash book
 * with its moves and counts. Foodcost never reaches the bank: file import only (A6).
 */
export function bankRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log } = k;
  const by = (c: Context<Env>) => ({ userId: c.get("member").userId });
  const can = (c: Context<Env>, action: "read" | "write") => allowed(c, "books", action);
  const today = () => new Date().toISOString().slice(0, 10);

  app.post("/books/bank/import", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const result = await run(c, (s) => importStatement(s, { name: c.req.query("filename") ?? null, bytes }, by(c)));
    await log(c, "books.bank_imported", { format: result.format, added: result.added, alreadyHad: result.alreadyHad });
    return c.json(result, 201);
  });
  app.get("/books/bank/lines", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const status = c.req.query("status");
    return c.json(await run(c, (s) => listBankLines(s, status ? { status } : {})));
  });
  app.get("/books/bank/status", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, bankStatus));
  });
  app.post("/books/bank/lines/:id/book", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<BookTarget>(c);
    const done = await run(c, (s) => bookBankLine(s, c.req.param("id"), input, by(c)));
    await log(c, "books.bank_line_booked", { line: done.id, as: done.bookedAs, amount: done.amountCents });
    return c.json(done);
  });
  app.post("/books/bank/lines/:id/ignore", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ ignored?: unknown }>(c);
    await run(c, (s) => ignoreBankLine(s, c.req.param("id"), input.ignored !== false));
    return c.json({ ok: true });
  });

  app.get("/books/cash", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const to = c.req.query("to") ?? today();
    const from = c.req.query("from") ?? `${to.slice(0, 7)}-01`;
    return c.json(await run(c, (s) => cashBook(s, { from, to })));
  });
  app.post("/books/cash/moves", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<CashMoveInput>(c);
    const made = await run(c, (s) => cashMove(s, input, by(c)));
    await log(c, "books.cash_move", { entry: made.entryId });
    return c.json(made, 201);
  });
  app.get("/books/cash/counts", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json({ counts: await run(c, (s) => listCashCounts(s)) });
  });
  app.post("/books/cash/counts", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ date?: unknown; countedCents?: unknown; note?: unknown; accountCode?: unknown }>(c);
    const made = await run(c, (s) => countCash(s, input, by(c)));
    await log(c, "books.cash_counted", { count: made.id, difference: made.differenceCents });
    return c.json(made, 201);
  });
  // What the till counted in its drawer at close (contract 0.7.0), and booking a difference. Closed while the till is off.
  app.get("/books/cash/till-counts", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const from = c.req.query("from");
    const to = c.req.query("to");
    return c.json({ counts: await run(c, (s) => listTillCashCounts(s, { ...(from ? { from } : {}), ...(to ? { to } : {}) })) });
  });
  app.post("/books/cash/till-counts/:countId/book", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ accountCode?: unknown }>(c);
    const made = await run(c, (s) => bookTillCashCount(s, { countId: c.req.param("countId"), accountCode: input.accountCode }, by(c)));
    await log(c, "books.till_cash_booked", { count: c.req.param("countId"), entry: made.entryId });
    return c.json(made, 201);
  });
}
