import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { getEntry, importWageJournal, ourCode, postEntry, readWageJournal, setUpBooks, trialBalance } from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * Wages, worked by hand. A secretariat file for January 2027: wages 6,000.00 + 4,000.00 (two employees, one account), employer's
 * social security 2,500.00; owed: withholding tax 1,500.00, social security 3,000.00, net wages 8,000.00. Debits 12,500.00 = credits 12,500.00.
 */
const bytes = (s: string) => new TextEncoder().encode(s);
const FILE = `Account;Debit;Credit;Date;Description
620000;6000,00;;31/01/2027;Wages Ann
620000;4000,00;;31/01/2027;Wages Bob
621000;2.500,00;;31/01/2027;Employer social security
453000;;1500,00;31/01/2027;Withholding tax
454000;;3000,00;31/01/2027;Social security
455000;;8000,00;31/01/2027;Net wages
`;

describe("reading a wage journal", () => {
  it("takes debit and credit columns or one signed amount, and says what it left out", () => {
    const r = readWageJournal(bytes(FILE));
    expect(r.date).toBe("2027-01-31");
    expect(r.lines).toHaveLength(6);
    expect(r.lines[2]).toMatchObject({ code: "621000", debitCents: 250000, creditCents: 0 });
    const signed = readWageJournal(bytes("Rekening,Bedrag\n620,100.00\n455,-100.00\nabc,5\n"));
    expect(signed.lines).toMatchObject([
      { code: "620", debitCents: 10000, creditCents: 0 },
      { code: "455", debitCents: 0, creditCents: 10000 },
    ]);
    expect(signed.skipped).toEqual([{ row: 4, reason: "The account number could not be read." }]);
    expect(() => readWageJournal(bytes("Foo;Bar\n1;2\n"))).toThrow("account column");
  });

  it("matches a six-digit code to the three-digit account only when the rest is zeros", () => {
    const have = new Set(["620", "621"]);
    expect(ourCode("620000", have)).toBe("620");
    expect(ourCode("620", have)).toBe("620");
    expect(ourCode("621500", have)).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`importing a wage journal on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    beforeAll(async () => {
      ({ db, close } = await world(target));
      await a((s) => setUpBooks(s, {}, NOW));
    }, 60_000);
    afterAll(async () => close());

    it("saves one balanced draft, one line per account, and posts it when a person says so", async () => {
      const done = await a((s) => importWageJournal(s, { bytes: bytes(FILE) }, {}, BY, NOW));
      expect(done.date).toBe("2027-01-31");
      expect(done.lines.map((l) => [l.code, l.debitCents, l.creditCents])).toEqual([
        ["453", 0, 150000],
        ["454", 0, 300000],
        ["455", 0, 800000],
        ["620", 1000000, 0],
        ["621", 250000, 0],
      ]);
      const draft = await a((s) => getEntry(s, done.entryId));
      expect(draft).toMatchObject({ status: "draft", source: "wages" });
      // Nothing is in the books until it is posted.
      expect((await a((s) => trialBalance(s, draft.yearId))).rows.find((r) => r.code === "620")?.debitCents ?? 0).toBe(0);
      await a((s) => postEntry(s, done.entryId, BY, NOW));
      expect((await a((s) => trialBalance(s, draft.yearId))).rows.find((r) => r.code === "620")?.debitCents).toBe(1000000);
    });

    it("refuses the same file twice, a file that does not balance, and an account the books lack", async () => {
      await expect(a((s) => importWageJournal(s, { bytes: bytes(FILE) }, {}, BY, NOW))).rejects.toThrow("read before");
      await expect(
        a((s) => importWageJournal(s, { bytes: bytes("Account;Debit;Credit;Date\n620;10,00;;2027-02-28\n") }, {}, BY, NOW)),
      ).rejects.toThrow("differ by 10.00");
      await expect(
        a((s) => importWageJournal(s, { bytes: bytes("Account;Debit;Credit;Date\n620;10,00;;2027-02-28\n999;;10,00;\n") }, {}, BY, NOW)),
      ).rejects.toThrow("no account for 999");
      await expect(
        a((s) => importWageJournal(s, { bytes: bytes("Account;Debit;Credit\n620;10,00;\n455;;10,00\n") }, {}, BY, NOW)),
      ).rejects.toThrow("date of the wages");
    });
  });
}
