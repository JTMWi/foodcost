import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Sales and customers over the routes (ADR 0035, phase 3). The books start on 1 January 2026, so the days used here are past. */
let i: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
  await i.call("/apps", i.owner, "PUT", { accounting: true });
  await i.call("/books/setup", i.owner, "POST", { start: "2026-01-01" });
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the sales routes", () => {
  it("belong to accounting, and the till's figures to accounting with the till", () => {
    for (const p of ["/books/customers", "/books/sales", "/books/receivables", "/books/takings"])
      expect(appsOfPath(p), p).toEqual(["accounting"]);
    expect(appsOfPath("/books/takings/from-till")).toEqual(["accounting", "till"]);
  });

  it("books takings once a day, and they show in the trial balance", async () => {
    const body = {
      date: "2026-12-01",
      sales: [{ vatCode: "A", grossCents: 12100 }],
      payments: [{ method: "card", cents: 12100 }],
    };
    const made = await i.call("/books/takings", i.owner, "POST", body);
    expect(made.status, await made.clone().text()).toBe(201);
    expect(await json(made)).toMatchObject({ totalCents: 12100, ref: "SAL/2026/0001" });
    const again = await i.call("/books/takings", i.owner, "POST", body);
    expect(again.status).toBe(400);
    expect((await json(again)).error).toContain("booked already");
    expect((await json(await i.call("/books/takings", i.owner))).days).toEqual([
      expect.objectContaining({ date: "2026-12-01", totalCents: 12100, reversed: false }),
    ]);
    for (const who of [i.manager, i.cook, i.viewer]) {
      expect((await i.call("/books/takings", who)).status).toBe(403);
      expect((await i.call("/books/takings", who, "POST", body)).status).toBe(403);
    }
  });

  it("keeps customers, issues a numbered invoice, takes money in and shows what is owed", async () => {
    const customer = await json(await i.call("/books/customers", i.owner, "POST", { name: "Catering Co", paymentDays: 14 }));
    expect(customer).toMatchObject({ name: "Catering Co", paymentDays: 14 });
    const accounts = (await json(await i.call("/books/accounts", i.owner))).accounts as { id: string; code: string }[];
    const sale = await i.call("/books/sales", i.owner, "POST", {
      customerId: customer.id,
      date: "2026-12-02",
      lines: [{ accountId: accounts.find((a) => a.code === "7000")!.id, netCents: 10000, vatCode: "A" }],
    });
    expect(sale.status, await sale.clone().text()).toBe(201);
    const issued = await json(sale);
    expect(issued).toMatchObject({ number: "2026/0001", totalCents: 12100, dueDate: "2026-12-16" });
    const part = await json(await i.call(`/books/sales/${issued.id}/receive`, i.owner, "POST", { date: "2026-12-05", amountCents: 2100 }));
    expect(part).toMatchObject({ receivedCents: 2100, openCents: 10000 });
    const owed = await json(await i.call("/books/receivables", i.owner));
    expect(owed.totals.openCents).toBe(10000);
    expect((await json(await i.call("/books/sales?open=1", i.owner))).sales).toHaveLength(1);
    expect((await i.call("/books/sales", i.cook)).status).toBe(403);
  });

  it("gives the invoice as a document, with the seller's details typed once", async () => {
    const sale = (await json(await i.call("/books/sales", i.owner))).sales[0] as { id: string };
    const before = await json(await i.call(`/books/sales/${sale.id}/invoice`, i.owner));
    expect(before).toMatchObject({
      number: "2026/0001",
      sellerComplete: false,
      totalCents: 12100,
      lines: [{ vatCode: "A", vatPercent: 21 }],
    });
    expect((await i.call("/books/seller", i.owner, "PUT", { name: "" })).status).toBe(400);
    const saved = await i.call("/books/seller", i.owner, "PUT", {
      name: "Bistro BV",
      address: "Main St 1, Ghent",
      vatNumber: "BE0987654321",
    });
    expect(saved.status).toBe(200);
    expect((await json(await i.call("/books/seller", i.owner))).vatNumber).toBe("BE0987654321");
    expect((await json(await i.call(`/books/sales/${sale.id}/invoice`, i.owner))).sellerComplete).toBe(true);
    for (const who of [i.manager, i.cook, i.viewer]) {
      expect((await i.call(`/books/sales/${sale.id}/invoice`, who)).status).toBe(403);
      expect((await i.call("/books/seller", who, "PUT", { name: "X" })).status).toBe(403);
    }
    expect((await i.call("/books/sales/nope/invoice", i.owner)).status).toBe(400);
  });

  it("reads the till's day only while the till is on", async () => {
    const on = await i.call("/books/takings/from-till?date=2026-12-01", i.owner);
    expect(on.status).toBe(200);
    expect(await json(on)).toMatchObject({ date: "2026-12-01", tickets: 0, sales: [], payments: [] });
    await i.call("/apps", i.owner, "PUT", { till: false });
    const off = await i.call("/books/takings/from-till?date=2026-12-01", i.owner);
    expect(off.status).toBe(403);
    expect(await json(off)).toMatchObject({ appOff: "till" });
    expect((await i.call("/books/takings", i.owner)).status).toBe(200);
  });
});
