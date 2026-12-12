import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  cleanNationalNumber,
  csvOf,
  declaredShiftIds,
  dimonaLines,
  dimonaTable,
  hasNationalNumber,
  markFiled,
  nationalNumbers,
  publish,
  removeShift,
  setNationalNumber,
  unmarkFiled,
  updateShift,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));

describe("a national number", () => {
  it("is 11 digits with a check on the first nine, with or without dots", () => {
    expect(cleanNationalNumber("85.07.30-033.28")).toBe("85073003328");
    expect(cleanNationalNumber("85073003328")).toBe("85073003328");
    // Born in 2000 or later: the check counts a 2 in front.
    expect(cleanNationalNumber("00.01.01-001.05")).toBe("00010100105");
  });
  it("says a wrong check digit differently from a wrong shape", () => {
    expect(() => cleanNationalNumber("85.07.30-033.29")).toThrow(/do not match the first nine/);
    expect(() => cleanNationalNumber("85.07.30-O33.28")).toThrow(/has 11 digits/);
    expect(() => cleanNationalNumber("8507300332")).toThrow(/has 11 digits/);
  });
  it("refuses a wrong check, letters and other lengths", () => {
    for (const wrong of ["85.07.30-033.29", "8507300332", "850730033288", "85.07.30-O33.28", "", null, 85073003328])
      expect(() => cleanNationalNumber(wrong), String(wrong)).toThrow(InputError);
  });
});

/* 4 January 2027 is a Monday. Ann is an extra, Bob a student, Cy a flexi on a written contract, Dan starts on 11 January. */
for (const target of TARGETS) {
  describe(`the Dimona list on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      const w = await world(target);
      ({ db, close } = w);
      await contract(w.admin, { id: "c-ann", staff: "ann-a", type: "EXT", from: "2026-01-01" });
      await contract(w.admin, { id: "c-bob", staff: "bob-a", type: "STU", from: "2026-09-01", to: "2027-02-28" });
      await contract(w.admin, { id: "c-cy", staff: "cy-a", type: "FLX", from: "2027-01-10" });
      await w.admin.kysely
        .insertInto("staff")
        .values({
          id: "dan-a",
          company_id: "a",
          user_id: null,
          display_name: "Dan",
          legal_name: null,
          email: null,
          phone: null,
          birth_date: null,
          nationality: null,
          national_number_sealed: null,
          iban_sealed: null,
          address_sealed: null,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await contract(w.admin, { id: "c-gone", staff: "dan-a", type: "OTH", from: "2027-01-11", weekly: 2280 });
      await contract(w.admin, { id: "c-old", staff: "dan-a", type: "OTH", from: "2020-01-01", to: "2027-01-10", weekly: 2280 });
      await contract(w.admin, { id: "c-ann-b", company: "b", staff: "ann-b", type: "EXT", from: "2026-01-01", agency: true });
    }, 60_000);
    afterAll(async () => close());
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const jan = { from: "2027-01-01", to: "2027-01-31" };
    let ann = "";
    let bob1 = "";

    it("has a line per shift for an extra, per quarter for a student and a written flexi-job, and one at hire", async () => {
      await a(async (s) => {
        const add = async (staffId: string, day: string, start: string, end: string, breakMinutes = 0) =>
          (await addShift(s, ctx(), { siteId: "main-a", staffId, day, start, end, breakMinutes }, NOW)).shift.id;
        ann = await add("ann-a", "2027-01-05", "18:00", "01:00");
        bob1 = await add("bob-a", "2027-01-06", "09:00", "13:30"); // 4 h 30: 5 hours
        await add("bob-a", "2027-01-09", "10:00", "18:00", 30); // 7 h 30: 8 hours
        await add("bob-a", "2027-03-02", "10:00", "14:00"); // after the contract: no line
        await add("cy-a", "2027-01-12", "17:00", "22:00");
        await add("dan-a", "2027-01-12", "09:00", "17:00", 30);
        const lines = await dimonaLines(s, jan);
        expect(lines.map((l) => [l.key, l.kind, l.name, l.status, l.due, l.draft])).toEqual([
          [`day:${ann}`, "day", "Ann", "todo", { day: "2027-01-05", min: 1080 }, true],
          ["quarter:c-bob:2027-Q1", "quarter", "Bob", "todo", { day: "2027-01-06", min: 540 }, true],
          ["hire:c-gone", "hire", "Dan", "todo", { day: "2027-01-11", min: 0 }, false],
          ["quarter:c-cy:2027-Q1", "quarter", "Cy", "todo", { day: "2027-01-12", min: 1020 }, true],
        ]);
        expect(lines[0]!.fields).toEqual({
          workerType: "EXT",
          startingDate: "2027-01-05",
          endingDate: "2027-01-06",
          startingTime: "18:00",
          endingTime: "01:00",
          plannedHoursNumber: null,
        });
        // The student's quarter ends with the contract, and the hours are 5 + 8.
        expect(lines[1]!.fields).toEqual({
          workerType: "STU",
          startingDate: "2027-01-01",
          endingDate: "2027-02-28",
          startingTime: null,
          endingTime: null,
          plannedHoursNumber: 13,
        });
        expect(lines[1]!.shiftIds.length).toBe(2);
        expect(lines[3]!.fields).toMatchObject({
          workerType: "FLX",
          startingDate: "2027-01-10",
          endingDate: "2027-03-31",
          plannedHoursNumber: null,
        });
        expect(lines[2]!.fields).toMatchObject({ workerType: "OTH", startingDate: "2027-01-11", endingDate: null });
        // A week that touches the quarter shows the quarter's line; days without a start of anything show nothing else.
        expect((await dimonaLines(s, { from: "2027-02-01", to: "2027-02-07" })).map((l) => l.key)).toEqual([
          "quarter:c-bob:2027-Q1",
          "quarter:c-cy:2027-Q1",
        ]);
      });
    });

    it("declares an oral flexi-job per shift", async () => {
      await a(async (s) => {
        await s.updateTable("employment_contracts").set({ written: 0 }).where("id", "=", "c-cy").execute();
        const cy = (await dimonaLines(s, jan)).filter((l) => l.name === "Cy");
        expect(cy.map((l) => [l.kind, l.fields.startingTime, l.fields.endingTime])).toEqual([["day", "17:00", "22:00"]]);
        await s.updateTable("employment_contracts").set({ written: 1 }).where("id", "=", "c-cy").execute();
      });
    });

    it("keeps what was declared when a line is marked, and knows which shifts are covered", async () => {
      await a(async (s) => {
        expect(await declaredShiftIds(s, jan.from, jan.to)).toEqual(new Set());
        const filed = await markFiled(s, { key: `day:${ann}`, number: " 123456789 ", ...jan, userId: "u1" }, 50);
        expect([filed.status, filed.filed?.number, filed.filed?.at]).toEqual(["filed", "123456789", 50]);
        await markFiled(s, { key: "quarter:c-bob:2027-Q1", ...jan, userId: "u1" }, 51);
        const rows = await s
          .selectFrom("dimona_declarations")
          .select(["contract_id", "kind", "status", "line_key", "staff_id", "filed_by", "rsz_declaration_id"])
          .orderBy("created_at")
          .execute();
        expect(rows).toEqual([
          {
            contract_id: "c-ann",
            kind: "daily",
            status: "A",
            line_key: `day:${ann}`,
            staff_id: "ann-a",
            filed_by: "u1",
            rsz_declaration_id: "123456789",
          },
          {
            contract_id: "c-bob",
            kind: "in",
            status: "A",
            line_key: "quarter:c-bob:2027-Q1",
            staff_id: "bob-a",
            filed_by: "u1",
            rsz_declaration_id: null,
          },
        ]);
        const covered = await declaredShiftIds(s, jan.from, jan.to);
        expect(covered.has(ann)).toBe(true);
        expect(covered.has(bob1)).toBe(true);
        expect(covered.size).toBe(3);
        // Marking twice changes nothing.
        await markFiled(s, { key: `day:${ann}`, ...jan, userId: "u2" }, 60);
        expect((await s.selectFrom("dimona_declarations").select("id").execute()).length).toBe(2);
        await expect(markFiled(s, { key: "day:nothing", ...jan, userId: "u1" })).rejects.toBeInstanceOf(InputError);
      });
    });

    it("asks for a change when the roster moved after the declaration", async () => {
      await a(async (s) => {
        await updateShift(s, ctx(), ann, { start: "19:00", end: "23:30" }, "one");
        await updateShift(s, ctx(), bob1, { end: "15:00" }, "one"); // 6 hours now: 14
        const lines = await dimonaLines(s, jan);
        const day = lines.find((l) => l.key === `day:${ann}`)!;
        expect([day.status, day.fields.startingTime, day.filed!.fields.startingTime, day.due]).toEqual([
          "change",
          "19:00",
          "18:00",
          { day: "2027-01-05", min: 1140 },
        ]);
        const quarter = lines.find((l) => l.key === "quarter:c-bob:2027-Q1")!;
        expect([quarter.status, quarter.fields.plannedHoursNumber, quarter.filed!.fields.plannedHoursNumber]).toEqual(["change", 14, 13]);
        // Still on record, so the shift does not count as undeclared.
        expect((await declaredShiftIds(s, jan.from, jan.to)).has(ann)).toBe(true);
        expect((await markFiled(s, { key: `day:${ann}`, ...jan, userId: "u1" }, 70)).status).toBe("filed");
        expect(
          (
            await s.selectFrom("dimona_declarations").select("kind").where("line_key", "=", `day:${ann}`).orderBy("created_at").execute()
          ).map((r) => r.kind),
        ).toEqual(["daily", "update"]);
      });
    });

    it("asks for a cancellation when declared work is gone, until the end of that day", async () => {
      await a(async (s) => {
        await publish(s, { siteId: "main-a", ...jan }, { userId: "u1" }, NOW);
        await removeShift(s, ctx(), ann);
        let line = (await dimonaLines(s, jan)).find((l) => l.key === `day:${ann}`)!;
        expect([line.status, line.shiftIds, line.due, line.name, line.fields.startingTime]).toEqual([
          "cancel",
          [],
          { day: "2027-01-05", min: 1440 },
          "Ann",
          "19:00",
        ]);
        expect((await declaredShiftIds(s, jan.from, jan.to)).has(ann)).toBe(false);
        // A wrong tap is taken back.
        await markFiled(s, { key: `day:${ann}`, ...jan, userId: "u1" }, 80);
        expect((await dimonaLines(s, jan)).some((l) => l.key === `day:${ann}`)).toBe(false);
        await unmarkFiled(s, `day:${ann}`);
        line = (await dimonaLines(s, jan)).find((l) => l.key === `day:${ann}`)!;
        expect(line.status).toBe("cancel");
        await markFiled(s, { key: `day:${ann}`, ...jan, userId: "u1" }, 81);
        expect(
          (
            await s.selectFrom("dimona_declarations").select("kind").where("line_key", "=", `day:${ann}`).orderBy("created_at").execute()
          ).map((r) => r.kind),
        ).toEqual(["daily", "update", "cancel"]);
        await expect(unmarkFiled(s, "day:nothing")).rejects.toBeInstanceOf(InputError);
      });
    });

    it("has no line for someone who comes through an agency, and none of another business", async () => {
      await withCompany(db, "b", async (s) => {
        await addShift(s, ctx(), { siteId: "main-b", staffId: "ann-b", day: "2027-01-05", start: "18:00", end: "22:00" }, NOW);
        expect(await dimonaLines(s, jan)).toEqual([]);
        await expect(markFiled(s, { key: "quarter:c-bob:2027-Q1", ...jan, userId: "u9" })).rejects.toBeInstanceOf(InputError);
      });
    });

    it("keeps national numbers sealed and puts them in the file for whoever may", async () => {
      await a(async (s) => {
        await setNationalNumber(s, sealer, "bob-a", "85.07.30-033.28");
        const raw = await s.selectFrom("staff").select("national_number_sealed").where("id", "=", "bob-a").executeTakeFirstOrThrow();
        expect(raw.national_number_sealed).not.toContain("8507");
        expect(await hasNationalNumber(s)).toEqual(new Set(["bob-a"]));
        expect(await nationalNumbers(s, sealer)).toEqual(new Map([["bob-a", "85073003328"]]));
        expect(await nationalNumbers(s, sealer, ["ann-a"])).toEqual(new Map());
        // Another key: missing, never a wrong number.
        expect(await nationalNumbers(s, sealerFromKey(Buffer.alloc(32, 9).toString("base64")))).toEqual(new Map());
        await expect(setNationalNumber(s, sealer, "bob-a", "1234")).rejects.toMatchObject({ field: "nationalNumber" });
        await expect(setNationalNumber(s, sealer, "nobody", "85.07.30-033.28")).rejects.toMatchObject({ field: "staffId" });

        const table = dimonaTable(await dimonaLines(s, jan), { numbers: await nationalNumbers(s, sealer), employerNumber: "0123456789" });
        expect(table[0]).toEqual([
          "status",
          "fileBefore",
          "name",
          "INSS",
          "employerNumber",
          "workerType",
          "startingDate",
          "startingTime",
          "endingDate",
          "endingTime",
          "plannedHoursNumber",
          "declarationNumber",
        ]);
        expect(table.slice(1)).toEqual([
          ["change", "2027-01-06 09:00", "Bob", "85073003328", "0123456789", "STU", "2027-01-01", "", "2027-02-28", "", "14", ""],
          ["todo", "2027-01-11 00:00", "Dan", "", "0123456789", "OTH", "2027-01-11", "", "", "", "", ""],
          ["todo", "2027-01-12 17:00", "Cy", "", "0123456789", "FLX", "2027-01-10", "", "2027-03-31", "", "", ""],
        ]);
        await setNationalNumber(s, sealer, "bob-a", " ");
        expect(await hasNationalNumber(s)).toEqual(new Set());
      });
    });
  });
}

describe("the CSV file", () => {
  it("starts with a byte-order mark, quotes what needs it and never lets a cell run as a formula", () => {
    expect(
      csvOf([
        ["name", "note"],
        ["Ann", 'said "hi", twice'],
        ["=SUM(A1)", "-5"],
        ["Bob;Cy", "x"],
      ]),
    ).toBe('\uFEFFname,note\r\nAnn,"said ""hi"", twice"\r\n\'=SUM(A1),\'-5\r\nBob;Cy,x\r\n');
    expect(csvOf([["Bob;Cy", "a,b"]], true)).toBe('\uFEFF"Bob;Cy";a,b\r\n');
  });
});
