import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { behindTheDoor } from "../src/backoffice-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/*
 * The books over the routes (ADR 0035): closed until an owner switches accounting on, then owners read, make and close;
 * managers, cooks and viewers have no switch for them. A posted entry is only ever reversed.
 */
let i: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the books routes", () => {
  it("belong to accounting alone, sit behind the back office door and never open to an API token", () => {
    for (const p of ["/books", "/books/entries", "/books/years/x/close"]) expect(appsOfPath(p), p).toEqual(["accounting"]);
    expect(appsOfPath("/api/v1/books/export")).toEqual(["accounting"]);
    expect(behindTheDoor("GET", "/books/entries")).toBe(true);
    expect(APP_ONLY.test("/books/export")).toBe(true);
  });

  it("are closed until accounting is switched on, whatever the role", async () => {
    const r = await i.call("/books", i.owner);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ appOff: "accounting" });
    expect((await json(await i.call("/apps", i.owner))).accounting).toBe(false);
    // Only an owner or admin switches it on, and it stands on nothing: food costing may be off.
    expect((await i.call("/apps", i.cook, "PUT", { accounting: true })).status).toBe(403);
    expect((await json(await i.call("/apps", i.owner, "PUT", { accounting: true }))).accounting).toBe(true);
  });

  it("gives the books to owners only, until a business gives the switches to a role", async () => {
    for (const who of [i.manager, i.cook, i.viewer, i.chef, i.help]) {
      expect((await i.call("/books", who)).status).toBe(403);
      expect((await i.call("/books/setup", who, "POST", {})).status).toBe(403);
    }
    const before = await json(await i.call("/books", i.owner));
    expect(before).toMatchObject({ set: false, years: [], may: { write: true, close: true } });
  });

  it("sets up once and lists the chart, journals and the first year", async () => {
    const bad = await i.call("/books/setup", i.owner, "POST", { start: "tomorrow" });
    expect(bad.status).toBe(400);
    expect((await json(bad)).error).toBe("Choose the first day of the financial year.");
    const made = await i.call("/books/setup", i.owner, "POST", { start: "2027-01-01" });
    expect(made.status).toBe(201);
    expect(await json(made)).toMatchObject({ start: "2027-01-01", end: "2027-12-31", closed: false });
    expect((await i.call("/books/setup", i.owner, "POST", {})).status).toBe(400);
    const books = await json(await i.call("/books", i.owner));
    expect(books.set).toBe(true);
    expect(books.journals.map((j: { code: string }) => j.code)).toEqual(["BNK", "CSH", "MISC", "PUR", "SAL"]);
    expect(books.vatRates.map((r: { code: string; percent: number }) => `${r.code}${r.percent}`)).toEqual(["A21", "B12", "C6", "D0", "X0"]);
    expect((await json(await i.call("/books/accounts", i.owner))).accounts.length).toBeGreaterThan(40);
  });

  it("makes a draft, refuses to post it unbalanced, posts it, reverses it and exports the journal", async () => {
    const books = await json(await i.call("/books", i.owner));
    const accounts = (await json(await i.call("/books/accounts", i.owner))).accounts as { id: string; code: string }[];
    const id = (code: string) => accounts.find((a) => a.code === code)!.id;
    const draft = await i.call("/books/entries", i.owner, "POST", {
      journalId: books.journals.find((j: { code: string }) => j.code === "SAL").id,
      date: "2027-02-01",
      description: "Takings Monday",
      lines: [
        { accountId: id("570"), debitCents: 12100 },
        { accountId: id("7000"), creditCents: 10000, vatCode: "A" },
      ],
    });
    expect(draft.status).toBe(201);
    const entry = await json(draft);
    const refused = await i.call(`/books/entries/${entry.id}/post`, i.owner, "POST");
    expect(refused.status).toBe(400);
    expect((await json(refused)).error).toBe("The entry does not balance: debits are 21.00 more.");
    const fixed = await i.call(`/books/entries/${entry.id}`, i.owner, "PUT", {
      journalId: entry.journalId,
      date: "2027-02-01",
      description: "Takings Monday",
      lines: [
        { accountId: id("570"), debitCents: 12100 },
        { accountId: id("7000"), creditCents: 10000, vatCode: "A" },
        { accountId: id("451"), creditCents: 2100, vatCode: "A" },
      ],
    });
    expect(fixed.status).toBe(200);
    const posted = await json(await i.call(`/books/entries/${entry.id}/post`, i.owner, "POST"));
    expect(posted).toMatchObject({ status: "posted", ref: "SAL/2027/0001" });
    // No route changes a posted entry.
    expect((await i.call(`/books/entries/${entry.id}`, i.owner, "PUT", { description: "x" })).status).toBe(400);
    expect((await i.call(`/books/entries/${entry.id}`, i.owner, "DELETE")).status).toBe(400);
    const back = await i.call(`/books/entries/${entry.id}/reverse`, i.owner, "POST", { date: "2027-02-02" });
    expect(back.status).toBe(201);
    expect(await json(back)).toMatchObject({ ref: "SAL/2027/0002", reversesId: entry.id });
    const trial = await json(await i.call("/books/reports/trial?yearId=" + books.years[0].id, i.owner));
    expect(trial.debitCents).toBe(trial.creditCents);
    expect(trial.rows.find((r: { code: string }) => r.code === "570")).toMatchObject({ debitCents: 12100, creditCents: 12100 });
    const list = await json(await i.call("/books/entries?status=posted&limit=1", i.owner));
    expect(list.entries).toHaveLength(1);
    expect(list.more).toBe(true);
    const csv = await i.call("/books/export?format=csv&yearId=" + books.years[0].id, i.owner);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const text = await csv.text();
    expect(text).toContain("Journal,Number,Date,Account,Account name,Description,Debit,Credit,VAT code");
    expect(text).toContain("SAL,1,2027-02-01,7000,Sales at 21% VAT,Takings Monday,,100.00,A");
  });

  it("closes a year only after the password is typed again, and keeps a line of it", async () => {
    const books = await json(await i.call("/books", i.owner));
    const year = books.years[0].id as string;
    const asked = await i.call(`/books/years/${year}/close`, i.owner, "POST");
    expect(asked.status).toBe(403);
    expect((await i.call("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await i.call(`/books/years/${year}/close`, i.owner, "POST")).status).toBe(200);
    const closed = await i.call("/books/entries", i.owner, "POST", {
      journalId: books.journals[0].id,
      date: "2027-03-01",
      description: "Late",
      lines: [{ accountId: "x", debitCents: 1 }],
    });
    expect(closed.status).toBe(400);
    expect((await json(closed)).error).toBe("That financial year is closed.");
  });
});
