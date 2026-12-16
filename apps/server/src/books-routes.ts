import type { Context, Hono } from "hono";
import {
  accountLedger,
  addAccount,
  addYear,
  archiveAccount,
  booksExist,
  closeYear,
  createDraft,
  deleteDraft,
  getEntry,
  journalExport,
  listAccounts,
  listEntries,
  listJournals,
  listYears,
  postEntry,
  renameAccount,
  reverseEntry,
  setUpBooks,
  trialBalance,
  updateDraft,
  VAT_RATES,
  type EntryFilter,
} from "@foodcost/accounting";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/**
 * The books (ADR 0035). Closed while accounting is switched off (`app-routes.ts`), behind the back office door and
 * never reachable with an API token. `books read` sees, `books write` makes, posts and reverses entries and adds
 * accounts, `books close` sets the books up, adds and closes a financial year (closing asks for the password again).
 * Posted entries are never changed: there is no route that does it, and the database refuses it as well.
 */
export function booksRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log, passwordAgain } = k;
  const by = (c: Context<Env>) => ({ userId: c.get("member").userId });
  const can = (c: Context<Env>, action: "read" | "write" | "close") => allowed(c, "books", action);
  const yearOrLast = async (c: Context<Env>) => {
    const asked = c.req.query("yearId");
    if (asked) return asked;
    const years = await run(c, listYears);
    // The year of today when there is one, else the last.
    const today = new Date().toISOString().slice(0, 10);
    return (years.find((y) => y.start <= today && today <= y.end) ?? years[years.length - 1])?.id ?? "";
  };

  /** What the screen opens with: whether the books exist, and the years and journals. */
  app.get("/books", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const out = await run(c, async (s) => ({
      set: await booksExist(s),
      years: await listYears(s),
      journals: await listJournals(s),
      vatRates: VAT_RATES.map((r) => ({ code: r.code, percent: r.percent, from: r.from })),
    }));
    return c.json({ ...out, may: { write: can(c, "write"), close: can(c, "close") } });
  });

  app.post("/books/setup", async (c) => {
    if (!can(c, "close")) return refuse(c);
    const input = await body<{ start?: unknown; end?: unknown }>(c);
    const year = await run(c, (s) => setUpBooks(s, input));
    await log(c, "books.set_up", { start: year.start, end: year.end });
    return c.json(year, 201);
  });

  app.get("/books/accounts", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json({ accounts: await run(c, listAccounts) });
  });
  app.post("/books/accounts", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ code?: unknown; name?: unknown; kind?: unknown }>(c);
    return c.json(await run(c, (s) => addAccount(s, input)), 201);
  });
  app.put("/books/accounts/:id", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    await run(c, (s) => renameAccount(s, c.req.param("id"), input));
    return c.json({ ok: true });
  });
  app.post("/books/accounts/:id/archive", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ archived?: unknown }>(c);
    await run(c, (s) => archiveAccount(s, c.req.param("id"), input.archived !== false));
    return c.json({ ok: true });
  });

  app.post("/books/years", async (c) => {
    if (!can(c, "close")) return refuse(c);
    const input = await body<{ end?: unknown }>(c);
    return c.json(await run(c, (s) => addYear(s, input)), 201);
  });
  app.post("/books/years/:id/close", async (c) => {
    if (!can(c, "close")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const id = c.req.param("id");
    await run(c, (s) => closeYear(s, id));
    await log(c, "books.year_closed", { year: id });
    return c.json({ ok: true });
  });

  app.get("/books/entries", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const q = c.req.query();
    const status = q.status === "draft" || q.status === "posted" ? q.status : undefined;
    const [bd, bid] = (q.before ?? "").split("|");
    const filter: EntryFilter = {
      ...(q.yearId ? { yearId: q.yearId } : {}),
      ...(q.journalId ? { journalId: q.journalId } : {}),
      ...(status ? { status } : {}),
      ...(q.from ? { from: q.from } : {}),
      ...(q.to ? { to: q.to } : {}),
      ...(bd && bid ? { before: { date: bd, id: bid } } : {}),
      ...(q.limit ? { limit: Number(q.limit) || 100 } : {}),
    };
    return c.json(await run(c, (s) => listEntries(s, filter)));
  });
  app.get("/books/entries/:id", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, (s) => getEntry(s, c.req.param("id"))));
  });
  app.post("/books/entries", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ journalId?: unknown; date?: unknown; description?: unknown; lines?: unknown }>(c);
    return c.json(await run(c, (s) => createDraft(s, input, by(c))), 201);
  });
  app.put("/books/entries/:id", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ journalId?: unknown; date?: unknown; description?: unknown; lines?: unknown }>(c);
    return c.json(await run(c, (s) => updateDraft(s, c.req.param("id"), input)));
  });
  app.delete("/books/entries/:id", async (c) => {
    if (!can(c, "write")) return refuse(c);
    await run(c, (s) => deleteDraft(s, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/books/entries/:id/post", async (c) => {
    if (!can(c, "write")) return refuse(c);
    return c.json(await run(c, (s) => postEntry(s, c.req.param("id"), by(c))));
  });
  app.post("/books/entries/:id/reverse", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<{ date?: unknown; description?: unknown }>(c);
    const out = await run(c, (s) => reverseEntry(s, c.req.param("id"), input, by(c)));
    await log(c, "books.entry_reversed", { entry: c.req.param("id"), by: out.id });
    return c.json(out, 201);
  });

  app.get("/books/reports/trial", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const yearId = await yearOrLast(c);
    const out = await run(c, (s) => trialBalance(s, yearId, c.req.query("to") || undefined));
    const cents = (n: number) => Math.round(n) / 100;
    return csvOr(
      c,
      { yearId, ...out },
      {
        columns: [
          ["code", "Account"],
          ["name", "Name"],
          ["debit", "Debit"],
          ["credit", "Credit"],
          ["balance", "Balance (debit less credit)"],
        ],
        rows: out.rows.map((r) => ({
          code: r.code,
          name: r.name,
          debit: cents(r.debitCents),
          credit: cents(r.creditCents),
          balance: cents(r.balanceCents),
        })),
      },
      "trial-balance",
    );
  });
  app.get("/books/reports/ledger", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const accountId = c.req.query("accountId") ?? "";
    const yearId = await yearOrLast(c);
    return c.json({ yearId, lines: await run(c, (s) => accountLedger(s, accountId, yearId)) });
  });
  /** Every posted line of a year for the accountant, as CSV (or JSON). Each look at the whole books is logged. */
  app.get("/books/export", async (c) => {
    if (!can(c, "read")) return refuse(c);
    const yearId = await yearOrLast(c);
    const x = await run(c, (s) => journalExport(s, yearId, c.req.query("journalId") || undefined));
    await log(c, "books.exported", { year: yearId, journal: c.req.query("journalId") ?? "all", lines: x.rows.length });
    return csvOr(
      c,
      { yearId, ...x },
      {
        columns: x.header.map((h, i) => [String(i), h] as [string, string]),
        rows: x.rows.map((r) => Object.fromEntries(r.map((v, i) => [String(i), v]))),
      },
      "books",
    );
  });
}
