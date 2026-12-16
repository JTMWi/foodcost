import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/*
 * Purchases and payables over the routes (ADR 0035, phase 2): a bill is booked at once, paid in parts, a supplier's bank account is
 * kept sealed, and a SEPA file needs the password again. Starting a bill from an imported invoice needs food costing too.
 */
let i: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 3).toString("base64")));
  await i.call("/apps", i.owner, "PUT", { accounting: true });
  await i.call("/books/setup", i.owner, "POST", { start: "2027-01-01" });
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the bill routes", () => {
  it("belong to accounting, and starting from an imported invoice to accounting with food costing", () => {
    expect(appsOfPath("/books/bills")).toEqual(["accounting"]);
    expect(appsOfPath("/books/payables")).toEqual(["accounting"]);
    expect(appsOfPath("/books/from-invoice/abc")).toEqual(["accounting", "kitchen"]);
  });

  it("books a bill, lists it, pays it in parts and shows what is owed", async () => {
    const accounts = (await json(await i.call("/books/accounts", i.owner))).accounts as { id: string; code: string }[];
    const made = await i.call("/books/bills", i.owner, "POST", {
      vendorName: "Metro",
      number: "F-1",
      date: "2027-01-05",
      lines: [{ accountId: accounts.find((a) => a.code === "601")!.id, netCents: 10000, vatCode: "A" }],
    });
    expect(made.status).toBe(201);
    const bill = await json(made);
    expect(bill).toMatchObject({ totalCents: 12100, vatCents: 2100, openCents: 12100, dueDate: "2027-02-04" });
    const again = await i.call("/books/bills", i.owner, "POST", {
      vendorName: "Metro",
      number: "F-1",
      date: "2027-01-05",
      lines: [{ accountId: "x", netCents: 1 }],
    });
    expect(again.status).toBe(400);
    expect((await json(await i.call("/books/bills?open=1", i.owner))).bills).toHaveLength(1);
    const part = await json(await i.call(`/books/bills/${bill.id}/pay`, i.owner, "POST", { date: "2027-01-20", amountCents: 2100 }));
    expect(part).toMatchObject({ paidCents: 2100, openCents: 10000 });
    const owed = await json(await i.call("/books/payables", i.owner));
    expect(owed.totals.openCents).toBe(10000);
    expect(owed.rows[0]).toMatchObject({ vendorName: "Metro", openCents: 10000 });
    for (const who of [i.manager, i.cook, i.viewer]) {
      expect((await i.call("/books/bills", who)).status).toBe(403);
      expect((await i.call("/books/payables", who)).status).toBe(403);
    }
  });

  it("keeps a supplier's bank account sealed and asks for the password before a payment file", async () => {
    const vendor = await json(await i.call("/vendors", i.owner, "POST", { name: "Bakker" }));
    const bad = await i.call(`/books/suppliers/${vendor.id}`, i.owner, "PUT", { iban: "BE00 1111" });
    expect(bad.status).toBe(400);
    expect(
      (await i.call(`/books/suppliers/${vendor.id}`, i.owner, "PUT", { iban: "BE68 5390 0754 7034", vatNumber: "BE0123456789" })).status,
    ).toBe(200);
    expect(await json(await i.call(`/books/suppliers/${vendor.id}`, i.owner))).toMatchObject({
      iban: "BE68539007547034",
      vatNumber: "BE0123456789",
    });
    const accounts = (await json(await i.call("/books/accounts", i.owner))).accounts as { id: string; code: string }[];
    const bill = await json(
      await i.call("/books/bills", i.owner, "POST", {
        vendorId: vendor.id,
        vendorName: "Bakker",
        number: "B-1",
        date: "2027-01-06",
        lines: [{ accountId: accounts.find((a) => a.code === "601")!.id, netCents: 5000, vatCode: "C" }],
      }),
    );
    expect(bill).toMatchObject({ vendorId: vendor.id, totalCents: 5300 });
    const body = { billIds: [bill.id], date: "2027-02-01", debtorName: "Bistro", debtorIban: "BE68539007547034" };
    expect((await i.call("/books/payments/sepa", i.owner, "POST", body)).status).toBe(403);
    expect((await i.call("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
    const file = await i.call("/books/payments/sepa", i.owner, "POST", body);
    expect(file.status).toBe(200);
    const xml = await file.text();
    expect(xml).toContain("<CtrlSum>53.00</CtrlSum>");
    expect(xml).toContain("<IBAN>BE68539007547034</IBAN>");
    // A bill from a supplier with no account is refused with the name.
    const first = (await json(await i.call("/books/bills", i.owner))).bills.find((b: { vendorName: string }) => b.vendorName === "Metro");
    const none = await i.call("/books/payments/sepa", i.owner, "POST", { ...body, billIds: [first.id] });
    expect(none.status).toBe(400);
    expect((await json(none)).error).toContain("Metro has no bank account");
  });

  it("closes the invoice link while food costing is off", async () => {
    expect((await i.call("/books/from-invoice/none", i.owner)).status).toBe(400);
    await i.call("/apps", i.owner, "PUT", { kitchen: false, shifts: true });
    const off = await i.call("/books/from-invoice/none", i.owner);
    expect(off.status).toBe(403);
    expect(await json(off)).toMatchObject({ appOff: "kitchen" });
    expect((await i.call("/books/payables", i.owner)).status).toBe(200);
  });
});
