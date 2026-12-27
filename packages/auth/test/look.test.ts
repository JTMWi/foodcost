import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { cleanLook, getLook, LOOK_MIN_CONTRAST, lookContrast, setLook } from "../src/index.ts";

/* The look of a business (ADR 0047): settings only, checked before they are saved, one per business. */
const fine = {
  theme: "menu",
  density: "compact",
  font: "hanken",
  corners: "round",
  band: { color: "#1f3d2b", text: "#ffffff" },
  button: null,
};

describe("checking a look", () => {
  it("accepts a full look and fills in what is left out", () => {
    expect(cleanLook(fine)).toEqual(fine);
    expect(cleanLook({ theme: "ticket" })).toEqual({
      theme: "ticket",
      density: "comfortable",
      font: null,
      corners: null,
      band: null,
      button: null,
    });
    // Colours are kept in lower case, so two spellings of one colour compare equal.
    expect(cleanLook({ theme: "label", button: { color: "#FFFFFF", text: "#17191B" } }).button).toEqual({
      color: "#ffffff",
      text: "#17191b",
    });
  });

  it("refuses what is not on a list, naming the field", () => {
    const field = (input: unknown) => {
      try {
        cleanLook(input);
      } catch (e) {
        return e instanceof InputError ? e.field : "not an InputError";
      }
      return "accepted";
    };
    expect(field({ theme: "neon" })).toBe("theme");
    expect(field({})).toBe("theme");
    expect(field("ticket")).toBe("theme");
    expect(field({ theme: "ticket", density: "tight" })).toBe("density");
    expect(field({ theme: "ticket", font: "Comic Sans" })).toBe("font");
    expect(field({ theme: "ticket", corners: "bevelled" })).toBe("corners");
    expect(field({ theme: "ticket", band: "#000000" })).toBe("band");
    expect(field({ theme: "ticket", band: { color: "red", text: "#ffffff" } })).toBe("band");
    expect(field({ theme: "ticket", band: { color: "#000000" } })).toBe("bandText");
    expect(field({ theme: "ticket", button: { color: "#000000", text: "#00000" } })).toBe("buttonText");
  });

  it("refuses a colour pair that is too faint to read, and says what the contrast is", () => {
    expect(lookContrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(lookContrast("#777777", "#ffffff")).toBeLessThan(LOOK_MIN_CONTRAST);
    expect(() => cleanLook({ theme: "ticket", band: { color: "#777777", text: "#ffffff" } })).toThrow(/contrast 4\.5 to 1|hard to read/);
    expect(() => cleanLook({ theme: "ticket", band: { color: "#777777", text: "#ffffff" } })).toThrow(/4\.5 to 1/);
    // Either way round: the text may be the dark one.
    expect(cleanLook({ theme: "ticket", button: { color: "#f3d34a", text: "#17191b" } }).button).toEqual({
      color: "#f3d34a",
      text: "#17191b",
    });
  });
});

for (const target of TARGETS) {
  describe(`the saved look on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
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
    }, 30_000);
    afterAll(async () => close?.());

    it("is none to start, one per business, and goes back to none", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await getLook(s)).toBeNull();
        await setLook(s, cleanLook(fine), 10);
        expect(await getLook(s)).toEqual(fine);
        await setLook(s, cleanLook({ theme: "ticket" }), 20);
        expect((await getLook(s))?.theme).toBe("ticket");
      });
      await withCompany(db, "b", async (s) => expect(await getLook(s)).toBeNull());
      await withCompany(db, "a", async (s) => {
        await setLook(s, null);
        expect(await getLook(s)).toBeNull();
      });
    });

    it("treats a saved value that no longer passes the check as none, never an error", async () => {
      await withCompany(db, "b", async (s) => {
        await s.insertInto("company_settings", { key: "ui.look", value: '{"theme":"gone"}', updated_at: 1 }).execute();
        expect(await getLook(s)).toBeNull();
      });
    });
  });
}
