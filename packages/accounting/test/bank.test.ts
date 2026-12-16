import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  bankStatus,
  bookBankLine,
  bookBill,
  cashBook,
  cashMove,
  centsOf,
  countCash,
  dateOf,
  getBill,
  getSale,
  ignoreBankLine,
  importStatement,
  issueSale,
  addCustomer,
  listAccounts,
  listBankLines,
  listCashCounts,
  readCamt,
  readCoda,
  readCsv,
  readStatement,
  reverseEntry,
  setUpBooks,
  trialBalance,
  type Account,
  type Year,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * Bank and cash, worked by hand. NOW is 2 January 2027; the readers are pure and tested first on small hand-made files.
 * A bill F-1 from Metro of 121.00 (601 debit 100.00, 411 debit 21.00, 440 credit 121.00) is paid by a bank line of -121.00:
 * 440 debit 121.00, 550 credit 121.00. An invoice of 295.00 to Catering Co comes in as +295.00: 550 debit, 400 credit.
 */
const LATER = Date.UTC(2027, 0, 25, 12);
const bytes = (s: string) => new TextEncoder().encode(s);

const CAMT = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Acct><Id><IBAN>BE68 5390 0754 7034</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">295.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2027-01-20</Dt></BookgDt>
 <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Catering Co</Nm></Dbtr><DbtrAcct><Id><IBAN>BE71096123456769</IBAN></Id></DbtrAcct></RltdPties>
 <RmtInf><Ustrd>Invoice 2027/0001 &amp; thanks</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">121.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2027-01-21</Dt></BookgDt>
 <NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Metro</Nm></Cdtr></RltdPties><RmtInf><Ustrd>F-1</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">5.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts><BookgDt><Dt>2027-01-22</Dt></BookgDt></Ntry>
<Ntry><Amt Ccy="USD">5.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2027-01-22</Dt></BookgDt></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

/** One 128-character CODA record from (1-based position, text) parts. */
function rec(...parts: [number, string][]): string {
  const r = Array(128).fill(" ");
  for (const [pos, text] of parts) [...text].forEach((ch, i) => (r[pos - 1 + i] = ch));
  return r.join("");
}
const CODA = [
  rec([1, "0000001012271"]),
  rec([1, "1"], [2, "2"], [6, "BE68539007547034"]),
  rec(
    [1, "2"],
    [2, "1"],
    [3, "0001"],
    [7, "0000"],
    [32, "0"],
    [33, "000000000125500"],
    [48, "200127"],
    [62, "0"],
    [63, "Lunch for the team"],
    [116, "200127"],
  ),
  rec([1, "2"], [2, "3"], [3, "0001"], [11, "BE71096123456769"], [48, "Catering Co"]),
  rec(
    [1, "2"],
    [2, "1"],
    [3, "0002"],
    [7, "0000"],
    [32, "1"],
    [33, "000000000121000"],
    [48, "210127"],
    [62, "1"],
    [63, "123456789012"],
    [116, "210127"],
  ),
  rec([1, "8"], [2, "0"]),
  rec([1, "9"]),
].join("\n");

const CSV = `Datum;Bedrag;Naam tegenpartij;Rekening tegenpartij;Mededeling
20/01/2027;"1.234,56";Catering Co;BE71 0961 2345 6769;Factuur 2027/0001
21-01-2027;-121,00;Metro;;F-1
31/02/2027;5,00;Nobody;;bad date
22/01/2027;abc;Nobody;;bad amount
`;

describe("reading bank statements", () => {
  it("reads money amounts and dates the way banks write them", () => {
    expect(centsOf("1.234,56")).toBe(123456);
    expect(centsOf("1,234.56")).toBe(123456);
    expect(centsOf("-12,5")).toBe(-1250);
    expect(centsOf("12.345")).toBe(1234500);
    expect(centsOf("€ 7")).toBe(700);
    expect(centsOf("abc")).toBeNull();
    expect(dateOf("21/01/2027")).toBe("2027-01-21");
    expect(dateOf("2027-1-5")).toBe("2027-01-05");
    expect(dateOf("31/02/2027")).toBeNull();
  });

  it("reads CAMT.053: own account, both directions, text with entities; leaves pending and foreign-currency lines out and says so", () => {
    const st = readCamt(bytes(CAMT));
    expect(st.format).toBe("camt");
    expect(st.lines).toEqual([
      {
        iban: "BE68539007547034",
        date: "2027-01-20",
        amountCents: 29500,
        counterparty: "Catering Co",
        counterpartyIban: "BE71096123456769",
        message: "Invoice 2027/0001 & thanks",
      },
      { iban: "BE68539007547034", date: "2027-01-21", amountCents: -12100, counterparty: "Metro", counterpartyIban: null, message: "F-1" },
    ]);
    expect(st.skipped.map((s) => s.reason)).toEqual(["Not booked by the bank yet.", "Paid in USD; only euro lines are read."]);
    expect(() => readCamt(bytes(`<!DOCTYPE x [<!ENTITY a "b">]>${CAMT}`))).toThrow("entities");
  });

  it("reads CODA: sign, three decimals, dates, the other side, a structured message", () => {
    const st = readCoda(bytes(CODA));
    expect(st.lines).toEqual([
      {
        iban: "BE68539007547034",
        date: "2027-01-20",
        amountCents: 12550,
        counterparty: "Catering Co",
        counterpartyIban: "BE71096123456769",
        message: "Lunch for the team",
      },
      {
        iban: "BE68539007547034",
        date: "2027-01-21",
        amountCents: -12100,
        counterparty: null,
        counterpartyIban: null,
        message: "+++123/4567/89012+++",
      },
    ]);
  });

  it("reads a CSV in Dutch headers, with quoted amounts and slashes in dates; bad rows are listed", () => {
    const st = readCsv(bytes(CSV));
    expect(st.lines.map((l) => [l.date, l.amountCents, l.counterparty, l.counterpartyIban, l.message])).toEqual([
      ["2027-01-20", 123456, "Catering Co", "BE71096123456769", "Factuur 2027/0001"],
      ["2027-01-21", -12100, "Metro", null, "F-1"],
    ]);
    expect(st.skipped).toEqual([
      { row: 4, reason: "The date could not be read." },
      { row: 5, reason: "The amount could not be read." },
    ]);
    expect(() => readCsv(bytes("a;b\n1;2\n"))).toThrow("date column");
  });

  it("finds out which format a file is, and refuses the rest", () => {
    expect(readStatement(bytes(CAMT)).format).toBe("camt");
    expect(readStatement(bytes(CODA)).format).toBe("coda");
    expect(readStatement(bytes(CSV)).format).toBe("csv");
    expect(() => readStatement(bytes("just some words"))).toThrow("not a bank statement");
    expect(() => readStatement(new Uint8Array(13 * 1024 * 1024))).toThrow("too large");
  });
});

for (const target of TARGETS) {
  describe(`bank and cash on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    let acc: Record<string, Account>;
    let year: Year;
    let billId: string;
    let saleId: string;

    beforeAll(async () => {
      ({ db, close } = await world(target));
      year = await a((s) => setUpBooks(s, {}, NOW));
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      const bill = await a((s) =>
        bookBill(
          s,
          { vendorName: "Metro", number: "F-1", date: "2027-01-05", lines: [{ accountId: acc["601"]!.id, netCents: 10000, vatCode: "A" }] },
          BY,
          {},
          NOW,
        ),
      );
      billId = bill.id;
      const customer = await a((s) => addCustomer(s, { name: "Catering Co" }, NOW));
      saleId = (
        await a((s) =>
          issueSale(
            s,
            {
              customerId: customer.id,
              date: "2027-01-05",
              lines: [
                { accountId: acc["7000"]!.id, netCents: 20000, vatCode: "A" },
                { accountId: acc["7002"]!.id, netCents: 5000, vatCode: "C" },
              ],
            },
            BY,
            NOW,
          ),
        )
      ).id;
    }, 60_000);
    afterAll(async () => close());

    it("keeps the lines of a file once: a second read, or an overlapping one, adds nothing", async () => {
      const first = await a((s) => importStatement(s, { name: "jan.xml", bytes: bytes(CAMT) }, BY, NOW));
      expect(first).toMatchObject({ format: "camt", added: 2, alreadyHad: 0, firstDate: "2027-01-20", lastDate: "2027-01-21" });
      expect(first.skipped).toHaveLength(2);
      const again = await a((s) => importStatement(s, { name: "jan.xml", bytes: bytes(CAMT) }, BY, NOW));
      expect(again).toMatchObject({ added: 0, alreadyHad: 2 });
      // The same CSV line twice in one file is two lines; reading that file again adds none.
      const twice = `Date,Amount,Description\n2027-01-23,-2.50,Coffee\n2027-01-23,-2.50,Coffee\n`;
      expect(await a((s) => importStatement(s, { bytes: bytes(twice) }, BY, NOW))).toMatchObject({ added: 2 });
      expect(await a((s) => importStatement(s, { bytes: bytes(twice) }, BY, NOW))).toMatchObject({ added: 0, alreadyHad: 2 });
      await expect(a((s) => importStatement(s, { bytes: bytes("hello") }, BY, NOW))).rejects.toThrow("not a bank statement");
      expect(await b((s) => listBankLines(s))).toMatchObject({ lines: [] });
    });

    it("suggests a bill or an invoice by number, name and amount, and an account for charges and card payouts", async () => {
      const { lines } = await a((s) => listBankLines(s));
      const byMsg = (m: string) => lines.find((l) => l.message?.includes(m))!;
      expect(byMsg("Invoice 2027/0001").suggestions).toMatchObject([
        { kind: "sale", id: saleId, label: "Invoice 2027/0001 to Catering Co" },
      ]);
      expect(byMsg("F-1").suggestions).toMatchObject([{ kind: "bill", id: billId }]);
      expect(byMsg("Coffee").suggestions).toEqual([]);
      const extra = `Date,Amount,Description\n2027-01-24,-3.10,Kosten rekening\n2027-01-24,150.00,Bancontact payout\n`;
      await a((s) => importStatement(s, { bytes: bytes(extra) }, BY, NOW));
      const more = (await a((s) => listBankLines(s))).lines;
      expect(more.find((l) => l.message === "Kosten rekening")!.suggestions).toMatchObject([{ kind: "account", code: "656" }]);
      expect(more.find((l) => l.message === "Bancontact payout")!.suggestions).toMatchObject([{ kind: "account", code: "580" }]);
    });

    it("books a line against a bill: the bank entry is dated by the line, the bill counts as paid, the line is final", async () => {
      const line = (await a((s) => listBankLines(s))).lines.find((l) => l.message === "F-1")!;
      const done = await a((s) => bookBankLine(s, line.id, { kind: "bill", id: billId }, BY, LATER));
      expect(done).toMatchObject({ status: "booked", bookedAs: "bill F-1" });
      expect(await a((s) => getBill(s, billId))).toMatchObject({ paidCents: 12100, openCents: 0 });
      await expect(a((s) => bookBankLine(s, line.id, { kind: "bill", id: billId }, BY, LATER))).rejects.toThrow("booked already");
      await expect(a((s) => ignoreBankLine(s, line.id, true))).rejects.toThrow("stays as it is");
    });

    it("refuses money in against a bill and money out against an invoice, and a bank account against itself", async () => {
      const lines = (await a((s) => listBankLines(s))).lines;
      const inLine = lines.find((l) => l.message?.includes("Invoice 2027/0001"))!;
      await expect(a((s) => bookBankLine(s, inLine.id, { kind: "bill", id: billId }, BY, LATER))).rejects.toThrow(
        "paid with money going out",
      );
      await expect(a((s) => bookBankLine(s, inLine.id, { kind: "account", code: "550" }, BY, LATER))).rejects.toThrow("other account");
      await expect(a((s) => bookBankLine(s, inLine.id, { kind: "account", code: "999999" }, BY, LATER))).rejects.toThrow();
      await expect(a((s) => bookBankLine(s, inLine.id, { kind: "nonsense" }, BY, LATER))).rejects.toThrow("Choose what the line is");
    });

    it("books money in against an invoice and charges and payouts against accounts", async () => {
      const lines = (await a((s) => listBankLines(s))).lines;
      const at = (m: string) => lines.find((l) => l.message === m || l.message?.includes(m))!;
      await a((s) => bookBankLine(s, at("Invoice 2027/0001").id, { kind: "sale", id: saleId }, BY, LATER));
      expect(await a((s) => getSale(s, saleId))).toMatchObject({ receivedCents: 29500, openCents: 0 });
      await a((s) => bookBankLine(s, at("Kosten rekening").id, { kind: "account", code: "656" }, BY, LATER));
      await a((s) => bookBankLine(s, at("Bancontact payout").id, { kind: "account", code: "580" }, BY, LATER));
      // 550: +295.00 -121.00 -3.10 +150.00 = 320.90. 580: credit 150.00. 656: debit 3.10.
      const trial = await a((s) => trialBalance(s, year.id));
      const of = (code: string) => trial.rows.find((r) => r.code === code)!;
      expect(of("550")).toMatchObject({ debitCents: 29500 + 15000, creditCents: 12100 + 310 });
      expect(of("656").debitCents).toBe(310);
      expect(of("580").creditCents).toBe(15000);
    });

    it("sets lines aside and puts them back, and tells where the books and the bank stand", async () => {
      const left = (await a((s) => listBankLines(s))).lines;
      expect(left.map((l) => l.message)).toEqual(["Coffee", "Coffee"]);
      await a((s) => ignoreBankLine(s, left[0]!.id, true));
      expect((await a((s) => listBankLines(s, { status: "ignored" }))).lines).toHaveLength(1);
      await a((s) => ignoreBankLine(s, left[0]!.id, false));
      expect(await a(bankStatus)).toEqual({
        open: 2,
        openCents: -500,
        ignored: 0,
        booked: 4,
        bookBalanceCents: 29500 + 15000 - 12100 - 310,
      });
      // Reversing the entry of a booked line is how a mistake is taken back; the line stays booked and names its entry.
      const booked = (await a((s) => listBankLines(s, { status: "booked" }))).lines.find((l) => l.message === "Kosten rekening")!;
      await a((s) => reverseEntry(s, booked.entryId!, {}, BY, LATER));
      expect((await a(bankStatus)).bookBalanceCents).toBe(29500 + 15000 - 12100);
    });

    it("keeps a cash book with a running balance, moves money to the bank, and books a count's difference", async () => {
      await a((s) =>
        cashMove(s, { date: "2027-02-01", amountCents: 50000, direction: "in", counter: "7000", description: "Cash sales" }, BY, LATER),
      );
      await a((s) =>
        cashMove(
          s,
          { date: "2027-02-02", amountCents: 12000, direction: "out", counter: "612", description: "Cleaning supplies" },
          BY,
          LATER,
        ),
      );
      await a((s) =>
        cashMove(s, { date: "2027-02-03", amountCents: 30000, direction: "out", counter: "bank", description: "Deposit" }, BY, LATER),
      );
      const book = await a((s) => cashBook(s, { from: "2027-02-02", to: "2027-02-28" }));
      expect(book).toMatchObject({ openingCents: 50000, closingCents: 8000 });
      expect(book.rows.map((r) => [r.description, r.outCents, r.balanceCents])).toEqual([
        ["Cleaning supplies", 12000, 38000],
        ["Deposit", 30000, 8000],
      ]);
      // 80.00 expected on 3 February; 77.50 counted: a shortage of 2.50 goes to 613 unless told otherwise.
      const short = await a((s) => countCash(s, { date: "2027-02-03", countedCents: 7750, note: "till drawer" }, BY, LATER));
      expect(short).toMatchObject({ expectedCents: 8000, differenceCents: -250 });
      expect(short.entryId).not.toBeNull();
      const after = await a((s) => cashBook(s, { from: "2027-02-01", to: "2027-02-28" }));
      expect(after.closingCents).toBe(7750);
      // A count that matches books nothing; one above books a surplus to 740.
      const right = await a((s) => countCash(s, { date: "2027-02-03", countedCents: 7750 }, BY, LATER + 1));
      expect(right).toMatchObject({ differenceCents: 0, entryId: null });
      const over = await a((s) => countCash(s, { date: "2027-02-04", countedCents: 8000 }, BY, LATER + 2));
      expect(over).toMatchObject({ expectedCents: 7750, differenceCents: 250 });
      expect((await a(listCashCounts)).map((c) => c.differenceCents)).toEqual([250, 0, -250]);
      const trial = await a((s) => trialBalance(s, year.id));
      expect(trial.rows.find((r) => r.code === "613")!.debitCents).toBe(250);
      expect(trial.rows.find((r) => r.code === "740")!.creditCents).toBe(250);
    });

    it("refuses bad cash input", async () => {
      await expect(
        a((s) => cashMove(s, { date: "x", amountCents: 1, direction: "in", counter: "bank", description: "x" }, BY, LATER)),
      ).rejects.toThrow("Choose the day");
      await expect(
        a((s) => cashMove(s, { date: "2027-02-01", amountCents: 1.5, direction: "in", counter: "bank", description: "x" }, BY, LATER)),
      ).rejects.toThrow("whole amount");
      await expect(
        a((s) => cashMove(s, { date: "2027-02-01", amountCents: 100, direction: "in", counter: "570", description: "x" }, BY, LATER)),
      ).rejects.toThrow("other side");
      await expect(
        a((s) => cashMove(s, { date: "2027-02-01", amountCents: 100, direction: "in", counter: "bank", description: " " }, BY, LATER)),
      ).rejects.toThrow("what it is for");
      await expect(a((s) => countCash(s, { date: "2027-02-01", countedCents: -5 }, BY, LATER))).rejects.toThrow("counted");
      await expect(a((s) => cashBook(s, { from: "2027-03-01", to: "2027-02-01" }))).rejects.toThrow("comes before");
    });
  });
}
