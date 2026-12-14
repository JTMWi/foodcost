import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listBatches, undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  cleanVatNumber,
  getOptions,
  InputError,
  isTimeZone,
  pruneOldChanges,
  saveRecipe,
  setOptions,
  showVatNumber,
} from "../src/index.ts";

/* What a business chooses for itself instead of the server's .env: months of history, and its time zone. */
const DAY = 86_400_000;
const NOW = 1_765_000_000_000;
let n = 0;
const ctx = (at = NOW): ChangeContext => ({ userId: "u1", source: "app", batchId: `o-${++n}`, now: at });
/** What the server was started with (HISTORY_KEEP_MONTHS). */
const SERVER = { historyKeepMonths: 12 };

it("keeps a VAT number tight, checks a Belgian one, and shows it as people write it", () => {
  // 0123.456.7 leaves 48 after division by 97, so the last two digits are 97 - 48 = 49.
  for (const typed of ["BE 0123.456.749", "be0123456749", "0123.456.749", "123456749", " BE-0123 456 749 "])
    expect(cleanVatNumber(typed, "BE"), typed).toBe("BE0123456749");
  expect(showVatNumber("BE0123456749")).toBe("BE 0123.456.749");
  expect(showVatNumber("NL123456789B01")).toBe("NL123456789B01");
  expect(showVatNumber(null)).toBe("");
  expect(cleanVatNumber("", "BE")).toBeNull();
  expect(cleanVatNumber("   ", "BE")).toBeNull();
  expect(cleanVatNumber(null, "BE")).toBeNull();
  // Another country's number is only checked for its shape; digits alone say no country outside Belgium.
  expect(cleanVatNumber("nl 1234.56.789.B01", "BE")).toBe("NL123456789B01");
  expect(cleanVatNumber("BE0123456749", "NL")).toBe("BE0123456749");
  expect(() => cleanVatNumber("123456749", "NL")).toThrow(/two letters of its country/);
  // One digit off, too short, or the number of one place instead of the business.
  expect(() => cleanVatNumber("BE 0123.456.789", "BE")).toThrow(/not a Belgian VAT number/);
  expect(() => cleanVatNumber("BE 0123.456", "BE")).toThrow(/not a Belgian VAT number/);
  expect(() => cleanVatNumber("2.123.456.789", "BE")).toThrow(/establishment unit number/);
  expect(() => cleanVatNumber("hello", "BE")).toThrow(InputError);
  expect(() => cleanVatNumber(5, "BE")).toThrow(/as text/);
  try {
    cleanVatNumber("BE 1", "BE");
  } catch (e) {
    expect((e as InputError).field).toBe("vatNumber");
  }
});

it("knows a time zone from something else", () => {
  expect(isTimeZone("Europe/Brussels")).toBe(true);
  expect(isTimeZone("America/Toronto")).toBe(true);
  expect(isTimeZone("Brussels")).toBe(false);
  expect(isTimeZone("")).toBe(false);
});

for (const target of TARGETS) {
  describe(`business options on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const site = (id: string, company: string, name: string, archived = false) => ({
      id,
      company_id: company,
      name,
      time_zone: "Europe/Brussels",
      establishment_number: null,
      has_registered_till: 0,
      business_day_starts_minute: 300,
      clock_rules: null,
      archived_at: archived ? NOW : null,
      created_at: NOW,
    });

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const id of ["o1", "o2"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
      await admin.kysely
        .insertInto("sites")
        .values([site("s1", "o1", "Main"), site("s2", "o1", "Terrace"), site("s3", "o1", "Closed", true), site("s4", "o2", "Main")])
        .execute();
    }, 60_000);
    afterAll(() => close());

    it("gives what the server was started with until the business chooses", async () => {
      await withCompany(db, "o1", async (s) => {
        expect(await getOptions(s, SERVER)).toEqual({
          historyKeepMonths: 12,
          timeZone: "Europe/Brussels",
          numberFormat: "",
          allergenDisplay: false,
          lookAheadDays: 7,
        });
        expect(await getOptions(s, { historyKeepMonths: 0 })).toMatchObject({ historyKeepMonths: 0 });
      });
    });

    it("keeps one business's choice apart from another's and from the server's", async () => {
      await withCompany(db, "o1", async (s) => {
        expect(await setOptions(s, ctx(), { historyKeepMonths: 3 }, SERVER)).toMatchObject({ historyKeepMonths: 3 });
        // Changing what the server starts with no longer moves a business that chose.
        expect(await getOptions(s, { historyKeepMonths: 24 })).toMatchObject({ historyKeepMonths: 3 });
        // 0 is a choice too: keep everything.
        expect(await setOptions(s, ctx(), { historyKeepMonths: 0 }, SERVER)).toMatchObject({ historyKeepMonths: 0 });
        expect(await setOptions(s, ctx(), { historyKeepMonths: 3 }, SERVER)).toMatchObject({ historyKeepMonths: 3 });
      });
      await withCompany(db, "o2", async (s) => expect(await getOptions(s, SERVER)).toMatchObject({ historyKeepMonths: 12 }));
    });

    it("refuses months that make no sense, and leaves the choice as it was", async () => {
      await withCompany(db, "o1", async (s) => {
        for (const bad of [-1, 1.5, 121, "soon"])
          await expect(setOptions(s, ctx(), { historyKeepMonths: bad }, SERVER)).rejects.toBeInstanceOf(InputError);
        expect(await getOptions(s, SERVER)).toMatchObject({ historyKeepMonths: 3 });
      });
    });

    it("removes saves older than the business's own months, and nothing when it keeps everything", async () => {
      // o1 keeps 3 months, o2 follows the server's 12. Each has a save of 200 days ago and one of 10 days ago.
      const saves: Record<string, { old: string; recent: string }> = {};
      for (const company of ["o1", "o2"])
        await withCompany(db, company, async (s) => {
          const old = ctx(NOW - 200 * DAY);
          await saveRecipe(s, old, { name: "Old soup", servings: 1, lines: [] });
          const recent = ctx(NOW - 10 * DAY);
          await saveRecipe(s, recent, { name: "New soup", servings: 1, lines: [] });
          saves[company] = { old: old.batchId, recent: recent.batchId };
        });
      const left = async (company: string) =>
        withCompany(db, company, async (s) => (await listBatches(s, { limit: 200 })).map((b) => b.batchId));

      // 200 days is more than 3 months (91 days) and less than 12 (365 days).
      expect(await withCompany(db, "o1", (s) => pruneOldChanges(s, 12, NOW))).toEqual({ months: 3, removed: 1 });
      expect(await left("o1")).not.toContain(saves.o1!.old);
      expect(await left("o1")).toContain(saves.o1!.recent);
      expect(await withCompany(db, "o2", (s) => pruneOldChanges(s, 12, NOW))).toEqual({ months: 12, removed: 0 });
      expect(await left("o2")).toContain(saves.o2!.old);

      // Keeping everything: even with a server setting of 1 month nothing goes.
      await withCompany(db, "o2", (s) => setOptions(s, ctx(), { historyKeepMonths: 0 }, SERVER));
      expect(await withCompany(db, "o2", (s) => pruneOldChanges(s, 1, NOW))).toEqual({ months: 0, removed: 0 });
      expect(await left("o2")).toContain(saves.o2!.old);
    });

    it("sets the time zone on every open site of this business only, and undo puts it back", async () => {
      const change = ctx();
      await withCompany(db, "o1", async (s) => {
        expect(await setOptions(s, change, { timeZone: " America/Toronto " }, SERVER)).toMatchObject({ timeZone: "America/Toronto" });
      });
      const zones = async () =>
        Object.fromEntries((await admin.kysely.selectFrom("sites").select(["id", "time_zone"]).execute()).map((r) => [r.id, r.time_zone]));
      expect(await zones()).toEqual({ s1: "America/Toronto", s2: "America/Toronto", s3: "Europe/Brussels", s4: "Europe/Brussels" });

      await withCompany(db, "o1", async (s) => {
        // Saving the same zone again records nothing.
        const again = ctx();
        await setOptions(s, again, { timeZone: "America/Toronto" }, SERVER);
        expect((await listBatches(s, { limit: 200 })).some((b) => b.batchId === again.batchId)).toBe(false);
        await undoBatch(s, ctx(), change.batchId);
        expect(await getOptions(s, SERVER)).toMatchObject({ timeZone: "Europe/Brussels" });
      });
    });

    it("refuses a time zone that doesn't exist", async () => {
      await withCompany(db, "o1", async (s) => {
        for (const bad of ["Brussels", "Mars/Olympus", "  "])
          await expect(setOptions(s, ctx(), { timeZone: bad }, SERVER)).rejects.toMatchObject({ field: "timeZone" });
        expect(await getOptions(s, SERVER)).toMatchObject({ timeZone: "Europe/Brussels" });
      });
    });
  });
}
