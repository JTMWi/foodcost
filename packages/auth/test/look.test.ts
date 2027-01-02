import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  LOOK_KINDS,
  cleanLook,
  cleanLookKind,
  getKindLooks,
  getLook,
  getLookFor,
  lookKindSetting,
  listSavedLooks,
  LOOK_MIN_CONTRAST,
  LOOKS_MAX,
  lookContrast,
  removeSavedLook,
  saveSavedLook,
  screenLookKind,
  setLook,
  setLookFor,
} from "../src/index.ts";

/* The look of a business (ADR 0047): settings only, checked before they are saved, one per business. */
const fine = {
  theme: "menu",
  density: "compact",
  font: "hanken",
  corners: "round",
  band: { color: "#1f3d2b", text: "#ffffff" },
  button: null,
  kitchen: { layout: "cards", columns: 3, first: "time", text: "large", hide: ["note", "others"] },
  menus: { tabMenu: "row", actionMenu: "top", sidebar: "bottom" },
  sizes: { text: "large", controls: "normal", width: "wide" },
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
      kitchen: null,
      menus: null,
      sizes: null,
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
    expect(field({ theme: "ticket", kitchen: "list" })).toBe("kitchen");
    expect(field({ theme: "ticket", kitchen: { layout: "tiles" } })).toBe("kitchenLayout");
    expect(field({ theme: "ticket", kitchen: { columns: 9 } })).toBe("kitchenColumns");
    expect(field({ theme: "ticket", kitchen: { first: "price" } })).toBe("kitchenFirst");
    expect(field({ theme: "ticket", kitchen: { text: "huge" } })).toBe("kitchenText");
    expect(field({ theme: "ticket", kitchen: { hide: "note" } })).toBe("kitchenHide");
    expect(field({ theme: "ticket", kitchen: { hide: ["price"] } })).toBe("kitchenHide");
    expect(field({ theme: "ticket", sizes: "large" })).toBe("sizes");
    expect(field({ theme: "ticket", sizes: { text: "huge" } })).toBe("sizesText");
    expect(field({ theme: "ticket", sizes: { controls: "tiny" } })).toBe("sizesControls");
    expect(field({ theme: "ticket", sizes: { width: "narrow" } })).toBe("sizesWidth");
    expect(field({ theme: "ticket", menus: "row" })).toBe("menus");
    expect(field({ theme: "ticket", menus: { tabMenu: "ceiling" } })).toBe("menusTabMenu");
    expect(field({ theme: "ticket", menus: { actionMenu: "left" } })).toBe("menusActionMenu");
    expect(field({ theme: "ticket", menus: { sidebar: "top" } })).toBe("menusSidebar");
  });

  it("keeps the kitchen display's choices filled in, and the standard ones as none", () => {
    expect(cleanLook({ theme: "ticket", kitchen: { layout: "list", text: "large" } }).kitchen).toEqual({
      layout: "list",
      columns: null,
      first: "order",
      text: "large",
      hide: [],
    });
    // Columns may come as a number or as the text of one, and only as many as the list allows.
    expect(cleanLook({ theme: "ticket", kitchen: { columns: "4" } }).kitchen).toEqual({
      layout: "cards",
      columns: 4,
      first: "order",
      text: "normal",
      hide: [],
    });
    // The details a card leaves out come in the list's order, each once; hiding alone is a choice too.
    expect(cleanLook({ theme: "ticket", kitchen: { hide: ["others", "guests", "others"] } }).kitchen).toEqual({
      layout: "cards",
      columns: null,
      first: "order",
      text: "normal",
      hide: ["guests", "others"],
    });
    expect(cleanLook({ theme: "ticket", kitchen: { hide: [] } }).kitchen).toBeNull();
    expect(cleanLook({ theme: "ticket", kitchen: {} }).kitchen).toBeNull();
    // The sizes the same way: filled in, and the standard three together are none.
    expect(cleanLook({ theme: "ticket", sizes: { controls: "large" } }).sizes).toEqual({
      text: "normal",
      controls: "large",
      width: "normal",
    });
    expect(cleanLook({ theme: "ticket", sizes: {} }).sizes).toBeNull();
    expect(cleanLook({ theme: "ticket", sizes: { text: "normal", controls: "normal", width: "normal" } }).sizes).toBeNull();
    expect(cleanLook({ theme: "ticket", kitchen: { layout: "cards", columns: null, first: "order", text: "normal" } }).kitchen).toBeNull();
  });

  it("keeps where the menus stand filled in, and the standard places as none", () => {
    expect(cleanLook({ theme: "ticket", menus: { actionMenu: "bottom" } }).menus).toEqual({
      tabMenu: "band",
      actionMenu: "bottom",
      sidebar: "left",
    });
    expect(cleanLook({ theme: "ticket", menus: {} }).menus).toBeNull();
    expect(cleanLook({ theme: "ticket", menus: { tabMenu: "band", actionMenu: "top", sidebar: "left" } }).menus).toBeNull();
  });

  /* A look per kind of screen (amendment of 2 January 2027). */
  it("knows the four kinds of screen, and which kind a paired screen is by what it shows", () => {
    expect([...LOOK_KINDS]).toEqual(["backOffice", "staff", "kitchen", "customer"]);
    for (const kind of LOOK_KINDS) expect(cleanLookKind(kind)).toBe(kind);
    expect(lookKindSetting("kitchen")).toBe("ui.look.kitchen");
    expect(() => cleanLookKind("till")).toThrow(InputError);
    expect(() => cleanLookKind(undefined)).toThrow(InputError);
    expect(screenLookKind("kitchen")).toBe("kitchen");
    expect(screenLookKind("prep")).toBe("kitchen");
    expect(screenLookKind("clock")).toBe("staff");
    for (const mode of ["menu", "display", "pictures", "board", "other", null]) expect(screenLookKind(mode)).toBe("customer");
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

    it("gives a kind of screen a look of its own, and lets it follow the business's look where it has none", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await getKindLooks(s)).toEqual({ backOffice: null, staff: null, kitchen: null, customer: null });
        for (const kind of LOOK_KINDS) expect(await getLookFor(s, kind)).toBeNull();
        await setLook(s, cleanLook(fine), 10);
        for (const kind of LOOK_KINDS) expect(await getLookFor(s, kind)).toEqual(fine);
        await setLookFor(s, "kitchen", cleanLook({ theme: "ticket" }), 11);
        expect((await getLookFor(s, "kitchen"))?.theme).toBe("ticket");
        expect((await getLookFor(s, "staff"))?.theme).toBe("menu");
        expect((await getKindLooks(s)).kitchen?.theme).toBe("ticket");
        expect((await getKindLooks(s)).staff).toBeNull();
        // The business's own look is untouched, and another business sees nothing of it.
        expect((await getLook(s))?.theme).toBe("menu");
        await setLookFor(s, "kitchen", null);
        expect((await getLookFor(s, "kitchen"))?.theme).toBe("menu");
        await setLook(s, null);
      });
      await withCompany(db, "b", async (s) =>
        expect(await getKindLooks(s)).toEqual({ backOffice: null, staff: null, kitchen: null, customer: null }),
      );
    });

    it("treats a saved value that no longer passes the check as none, never an error", async () => {
      await withCompany(db, "b", async (s) => {
        await s.insertInto("company_settings", { key: "ui.look", value: '{"theme":"gone"}', updated_at: 1 }).execute();
        expect(await getLook(s)).toBeNull();
      });
    });

    /* Looks under a name: the business's library, from which the live one is chosen. */
    it("keeps looks under a name, one list per business, with unique names and a ceiling", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await listSavedLooks(s)).toEqual([]);
        const warm = await saveSavedLook(s, { name: "  Warm  bistro ", look: fine }, 10);
        expect(warm).toEqual({ ...fine, id: warm.id, name: "Warm bistro", updatedAt: 10 });
        const cool = await saveSavedLook(s, { name: "Cool", look: { theme: "ticket" } }, 11);
        expect((await listSavedLooks(s)).map((l) => l.name)).toEqual(["Warm bistro", "Cool"]);
        // A changed one keeps its place and id; its name may not be another's, capitals or not.
        const again = await saveSavedLook(s, { id: warm.id, name: "Warm", look: { ...fine, corners: "square" } }, 12);
        expect(again.id).toBe(warm.id);
        expect((await listSavedLooks(s)).map((l) => [l.name, l.corners])).toEqual([
          ["Warm", "square"],
          ["Cool", null],
        ]);
        await expect(saveSavedLook(s, { id: cool.id, name: "warm", look: fine })).rejects.toMatchObject({ field: "name" });
        await expect(saveSavedLook(s, { name: "", look: fine })).rejects.toMatchObject({ field: "name" });
        await expect(saveSavedLook(s, { id: "gone", name: "X", look: fine })).rejects.toMatchObject({ field: "id" });
        // The look itself is checked like the live one.
        await expect(
          saveSavedLook(s, { name: "Faint", look: { ...fine, band: { color: "#777777", text: "#ffffff" } } }),
        ).rejects.toMatchObject({
          field: "bandText",
        });
        // The live look is not touched by the library.
        expect(await getLook(s)).toBeNull();
        await removeSavedLook(s, cool.id);
        await removeSavedLook(s, cool.id);
        expect((await listSavedLooks(s)).map((l) => l.name)).toEqual(["Warm"]);
      });
      await withCompany(db, "b", async (s) => expect(await listSavedLooks(s)).toEqual([]));
      await withCompany(db, "a", async (s) => {
        for (let i = 1; i < LOOKS_MAX; i++) await saveSavedLook(s, { name: `Look ${i}`, look: fine });
        await expect(saveSavedLook(s, { name: "One too many", look: fine })).rejects.toMatchObject({ field: "name" });
        expect(await listSavedLooks(s)).toHaveLength(LOOKS_MAX);
      });
    });

    it("leaves out a saved look that no longer passes the check", async () => {
      await withCompany(db, "b", async (s) => {
        const value = JSON.stringify({
          v: 1,
          looks: [
            { id: "x", name: "Old", theme: "gone" },
            { id: "y", name: "Fine", theme: "menu" },
          ],
        });
        await s.insertInto("company_settings", { key: "ui.looks", value, updated_at: 1 }).execute();
        expect((await listSavedLooks(s)).map((l) => l.id)).toEqual(["y"]);
      });
    });
  });
}
