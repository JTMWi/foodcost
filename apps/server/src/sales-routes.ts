import type { Context, Hono } from "hono";
import {
  addCustomer,
  archiveCustomer,
  bookTakings,
  issueSale,
  listCustomers,
  listSales,
  listTakings,
  receivables,
  receiveSale,
  takingsFromTill,
  updateCustomer,
  type CustomerInput,
  type SaleInput,
} from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Sales and customers in the books (ADR 0035, phase 3): customers, invoices and credit notes to them, money received, what
 * customers owe, and the daily takings. `GET /books/takings/from-till` reads the till's closed sales for a day and joins
 * accounting with the till (`appsOfPath` names both): with the till off, takings are typed. Nothing here sends an invoice.
 */
export function salesRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log } = k;
  const by = (c: Context<Env>) => ({ userId: c.get("member").userId });
  const can = (c: Context<Env>, action: "read" | "write") => allowed(c, "books", action);
  const today = () => new Date().toISOString().slice(0, 10);

  app.get("/books/customers", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json({ customers: await run(c, listCustomers) });
  });
  app.post("/books/customers", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<CustomerInput>(c);
    return c.json(await run(c, (s) => addCustomer(s, input)), 201);
  });
  app.put("/books/customers/:id", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<CustomerInput>(c);
    return c.json(await run(c, (s) => updateCustomer(s, c.req.param("id"), input)));
  });
  app.post("/books/customers/:id/archive", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ archived?: unknown }>(c);
    await run(c, (s) => archiveCustomer(s, c.req.param("id"), input.archived !== false));
    return c.json({ ok: true });
  });

  app.get("/books/sales", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const customerId = c.req.query("customerId");
    return c.json({
      sales: await run(c, (s) => listSales(s, { open: c.req.query("open") === "1", ...(customerId ? { customerId } : {}) })),
    });
  });
  app.post("/books/sales", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<SaleInput>(c);
    const made = await run(c, (s) => issueSale(s, input, by(c)));
    await log(c, "books.sale_issued", { sale: made.id, number: made.number, total: made.totalCents });
    return c.json(made, 201);
  });
  app.post("/books/sales/:id/receive", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ date?: unknown; amountCents?: unknown }>(c);
    const done = await run(c, (s) => receiveSale(s, c.req.param("id"), input, by(c)));
    await log(c, "books.sale_received", { sale: done.id });
    return c.json(done);
  });
  app.get("/books/receivables", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, (s) => receivables(s, today())));
  });

  app.get("/books/takings", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const from = c.req.query("from");
    const to = c.req.query("to");
    return c.json({ days: await run(c, (s) => listTakings(s, { ...(from ? { from } : {}), ...(to ? { to } : {}) })) });
  });
  app.post("/books/takings", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ date?: unknown; sales?: unknown; payments?: unknown }>(c);
    const made = await run(c, (s) => bookTakings(s, input, by(c)));
    await log(c, "books.takings_booked", { date: made.date, total: made.totalCents });
    return c.json(made, 201);
  });
  /** What the till closed on a day, as figures to check and book. Reads only. */
  app.get("/books/takings/from-till", async (c) => {
    if (!can(c, "write")) return refuse(c);
    return c.json(await run(c, (s) => takingsFromTill(s, c.req.query("date") ?? today())));
  });
}
