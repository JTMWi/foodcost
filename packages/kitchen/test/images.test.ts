import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  getImage,
  getMenuItem,
  getMenuSettings,
  getRecipe,
  listRecipes,
  saveImage,
  saveMenuItem,
  saveRecipe,
  sniffImage,
  sweepImages,
} from "../src/index.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(7)]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(20).fill(1)]);
const WEBP = new Uint8Array(
  [..."RIFF"]
    .map((c) => c.charCodeAt(0))
    .concat(
      [0, 0, 0, 0],
      [..."WEBP"].map((c) => c.charCodeAt(0)),
      [1, 2, 3],
    ),
);
const T0 = 1_765_000_000_000;
const DAY = 24 * 3600 * 1000;
let n = 0;
const ctx = (now = T0): ChangeContext => ({ userId: "u1", source: "app", batchId: `i-${++n}`, now });

describe("picture types", () => {
  it("reads the type from the bytes", () => {
    expect([sniffImage(JPEG), sniffImage(PNG), sniffImage(WEBP)]).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)></svg>"))).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`recipe photos on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"]) {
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
      }
    }, 30_000);
    afterAll(async () => close?.());

    it("stores pictures per company and refuses other files", async () => {
      const id = await withCompany(db, "a", (s) => saveImage(s, JPEG, { userId: "u1", now: T0 }));
      expect(await withCompany(db, "a", (s) => getImage(s, id))).toEqual({ mime: "image/jpeg", data: JPEG });
      expect(await withCompany(db, "b", (s) => getImage(s, id))).toBeNull();
      await expect(
        withCompany(db, "a", (s) => saveImage(s, new TextEncoder().encode("GIF89a, not allowed"), { userId: null })),
      ).rejects.toThrow(/JPEG, PNG or WebP/);
      await expect(
        withCompany(db, "b", (s) => saveRecipe(s, ctx(), { name: "Theft", servings: 1, lines: [], photos: [id] })),
      ).rejects.toThrow(/picture is missing/);
    });

    it("keeps photos in order, keeps them on an update without photos, and sweeps only unused old ones", async () => {
      const [p1, p2, step, stray] = await withCompany(db, "a", async (s) =>
        Promise.all([JPEG, PNG, WEBP, JPEG].map((b) => saveImage(s, b, { userId: "u1", now: T0 }))),
      );
      const id = await withCompany(db, "a", (s) =>
        saveRecipe(s, ctx(), { name: "Soup", servings: 2, lines: [], photos: [p2!, p1!], steps: [{ text: "Stir", imageId: step! }] }),
      );
      await withCompany(db, "a", (s) => saveRecipe(s, ctx(), { name: "Soup", servings: 3, lines: [] }, id));
      const r = await withCompany(db, "a", (s) => getRecipe(s, id, { withCosts: false }));
      expect(r!.photos).toEqual([p2, p1]);
      expect((await withCompany(db, "a", (s) => listRecipes(s, { withCosts: false }))).find((x) => x.id === id)!.photo).toBe(p2);

      // Removing a photo: the recorded change still names it, so undo can bring it back.
      const removal = ctx();
      await withCompany(db, "a", (s) => saveRecipe(s, removal, { name: "Soup", servings: 3, lines: [], photos: [p2!] }, id));
      expect(await withCompany(db, "a", (s) => sweepImages(s, { now: T0 + 2 * DAY }))).toBeGreaterThanOrEqual(1);
      for (const kept of [p1, p2, step]) expect(await withCompany(db, "a", (s) => getImage(s, kept!))).not.toBeNull();
      expect(await withCompany(db, "a", (s) => getImage(s, stray!))).toBeNull();
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), removal.batchId));
      expect((await withCompany(db, "a", (s) => getRecipe(s, id, { withCosts: false })))!.photos).toEqual([p2, p1]);
    });

    it("keeps how a dish is served: words and pictures, left alone by a save that does not name them, swept only when unused", async () => {
      const [plate, side, other] = await withCompany(db, "a", async (s) =>
        Promise.all([JPEG, PNG, WEBP].map((b) => saveImage(s, b, { userId: "u1", now: T0 }))),
      );
      const dish = { name: "Cheeseburger", prices: [], components: [] };
      const id = await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), {
          ...dish,
          servingInstructions: "  Bun, patty, cheese.\nFries on the side.  ",
          servingPhotos: [plate!, side!],
        }),
      );
      // Read as a cook reads it, without any money: these are for the people who plate the dish.
      const read = () =>
        withCompany(db, "a", async (s) =>
          getMenuItem(s, id, { withCosts: false, withPrices: false, pricesIncludeTax: true, settings: await getMenuSettings(s, "BE") }),
        );
      expect((await read())!.servingInstructions).toBe("Bun, patty, cheese.\nFries on the side.");
      expect((await read())!.servingPhotos).toEqual([plate, side]);
      await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), { ...dish, name: "Cheeseburger deluxe" }, id));
      expect((await read())!.servingPhotos).toEqual([plate, side]);
      expect((await read())!.servingInstructions).toMatch(/^Bun/);

      // Another business's picture, a picture that is not there, and too many are refused.
      await expect(withCompany(db, "b", (s) => saveMenuItem(s, ctx(), { ...dish, servingPhotos: [plate!] }))).rejects.toThrow(
        /picture is missing/,
      );
      await expect(
        withCompany(db, "a", (s) => saveMenuItem(s, ctx(), { ...dish, servingPhotos: new Array(13).fill(plate!) }, id)),
      ).rejects.toThrow(/up to 12 pictures/);

      // Taking one picture off: the recorded change still names it, so undo brings it back; an unused one goes.
      const removal = ctx();
      await withCompany(db, "a", (s) => saveMenuItem(s, removal, { ...dish, name: "Cheeseburger deluxe", servingPhotos: [plate!] }, id));
      await withCompany(db, "a", (s) => sweepImages(s, { now: T0 + 2 * DAY }));
      for (const kept of [plate, side]) expect(await withCompany(db, "a", (s) => getImage(s, kept!))).not.toBeNull();
      expect(await withCompany(db, "a", (s) => getImage(s, other!))).toBeNull();
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), removal.batchId));
      expect((await read())!.servingPhotos).toEqual([plate, side]);

      // Emptied: no words and no pictures.
      await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), { ...dish, servingInstructions: " ", servingPhotos: [] }, id));
      expect((await read())!.servingInstructions).toBeNull();
      expect((await read())!.servingPhotos).toEqual([]);
    });

    it("leaves new uploads alone during the grace period", async () => {
      const fresh = await withCompany(db, "a", (s) => saveImage(s, PNG, { userId: "u1", now: T0 + 10 * DAY }));
      await withCompany(db, "a", (s) => sweepImages(s, { now: T0 + 10 * DAY + 1000 }));
      expect(await withCompany(db, "a", (s) => getImage(s, fresh))).not.toBeNull();
    });

    it("keeps the picture a schedule shows when nothing is scheduled, until the schedule lets go of it", async () => {
      const shown = await withCompany(db, "a", (s) => saveImage(s, PNG, { userId: "u1", now: T0 + 20 * DAY }));
      const outside = (picture: boolean) =>
        JSON.stringify({ kind: "picture", notice: "", ...(picture ? { picture: { imageId: shown, width: 1, height: 1 } } : {}) });
      await withCompany(db, "a", (s) =>
        s
          .insertInto("menu_schedules", {
            id: "sched-1",
            name: "Week",
            entries: "[]",
            outside: outside(true),
            created_at: T0,
            updated_at: T0,
          })
          .execute(),
      );
      await withCompany(db, "a", (s) => sweepImages(s, { now: T0 + 30 * DAY }));
      expect(await withCompany(db, "a", (s) => getImage(s, shown))).not.toBeNull();
      await withCompany(db, "a", (s) =>
        s
          .updateTable("menu_schedules")
          .set({ outside: outside(false) })
          .where("id", "=", "sched-1")
          .execute(),
      );
      await withCompany(db, "a", (s) => sweepImages(s, { now: T0 + 30 * DAY }));
      expect(await withCompany(db, "a", (s) => getImage(s, shown))).toBeNull();
    });
  });
}
