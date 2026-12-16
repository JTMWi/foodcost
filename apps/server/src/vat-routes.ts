import type { Context, Hono } from "hono";
import { fileVatReturn, intervatFile, listVatReturns, vatReturn, type PeriodInput } from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/**
 * The VAT return in the books (ADR 0035, phase 5): the grids worked out from the posted entries of a month or a quarter, the file for
 * Intervat (uploaded by hand, A8: Foodcost never talks to Intervat), and the record that it was filed, which settles the VAT accounts.
 */
export function vatRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log } = k;
  const by = (c: Context<Env>) => ({ userId: c.get("member").userId });
  const can = (c: Context<Env>, action: "read" | "write") => allowed(c, "books", action);
  const num = (x: unknown) => (x == null || x === "" ? undefined : Number(x));
  const periodOfQuery = (c: Context<Env>): PeriodInput => ({
    year: Number(c.req.query("year")),
    month: num(c.req.query("month")),
    quarter: num(c.req.query("quarter")),
  });

  app.get("/books/vat", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const input = periodOfQuery(c);
    return c.json(await run(c, (s) => vatReturn(s, input)));
  });
  app.get("/books/vat/returns", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json({ returns: await run(c, listVatReturns) });
  });
  /** The file for Intervat. It changes nothing: the declarant's details are typed each time and are not kept. */
  app.post("/books/vat/file", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const bytes = await run(c, async (s) => {
      const ret = await vatReturn(s, { year: Number(input.year), month: num(input.month), quarter: num(input.quarter) });
      return intervatFile(ret, input);
    });
    await log(c, "books.vat_file", { year: input.year, month: input.month ?? null, quarter: input.quarter ?? null });
    c.header("Content-Type", "application/xml; charset=ISO-8859-1");
    c.header(
      "Content-Disposition",
      `attachment; filename="vat-${input.year}-${input.month ? `m${input.month}` : `q${input.quarter}`}.xml"`,
    );
    return c.body(bytes as unknown as ArrayBuffer);
  });
  app.post("/books/vat/filed", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    const done = await run(c, (s) =>
      fileVatReturn(
        s,
        { year: Number(input.year), month: num(input.month), quarter: num(input.quarter), filedOn: input.filedOn, note: input.note },
        by(c),
      ),
    );
    await log(c, "books.vat_filed", { from: done.from, to: done.to, due: done.dueCents });
    return c.json(done, 201);
  });
}
