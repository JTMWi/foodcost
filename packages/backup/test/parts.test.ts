import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, createVendor, saveImage, saveMenuItem, saveRecipe, setAlertPercent } from "@foodcost/kitchen";
import { readZip, writeZip } from "@foodcost/importer";
import { createLocation, recordCount, trackItem } from "@foodcost/stock";
import {
  analyseBackup,
  applyBackup,
  BACKED_UP_SETTINGS,
  BACKUP_TABLES,
  cleanParts,
  decodeBackup,
  encodeBackup,
  gatherBackup,
  listBackupFiles,
  makeBackup,
  narrowBundle,
  PART_NEEDS,
  PARTS,
  partOfEvent,
  pruneBackupFiles,
  SETTING_PART,
  TABLE_PART,
  type Bundle,
  type Part,
} from "../src/index.ts";

/*
 * A backup of parts: what the file holds and leaves out, and what a restore of it may touch. One small business with something in
 * every part, so each part's rows can be counted by hand.
 */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const png = (fill: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(fill)]);
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `p${++n}` });
const company = { id: "a", name: "Business a", currency: "EUR", pricesIncludeTax: true };

describe("the parts of a backup", () => {
  it("brings along what a part needs, and calls all ten everything", () => {
    expect(cleanParts(undefined)).toBeNull();
    expect(cleanParts(null)).toBeNull();
    expect(cleanParts(["stock"])).toEqual(["inventory", "stock"]);
    expect(cleanParts(["menu"])).toEqual(["inventory", "recipes", "menu"]);
    expect(cleanParts(["tasks"])).toEqual(["shifts", "tasks"]);
    expect(cleanParts(["shifts", "inventory"])).toEqual(["inventory", "shifts"]);
    expect(cleanParts([...PARTS])).toBeNull();
    expect(cleanParts(["stock", "menu", "production", "tasks", "books", "loyalty", "rental"])).toBeNull();
    expect(cleanParts(["stock", "menu", "production", "tasks"])).toEqual([
      "inventory",
      "stock",
      "recipes",
      "menu",
      "production",
      "shifts",
      "tasks",
    ]);
    expect(() => cleanParts([])).toThrow(/at least one part/);
    expect(() => cleanParts(["inventory", "accounts"])).toThrow(/from the list/);
    expect(() => cleanParts("inventory")).toThrow(/from the list/);
  });

  it("gives every table and every setting a part, and no part needs one that needs it back", () => {
    expect(Object.keys(TABLE_PART).sort()).toEqual([...BACKUP_TABLES].sort());
    expect(Object.keys(SETTING_PART)).toEqual(BACKED_UP_SETTINGS);
    for (const p of PARTS) for (const need of PART_NEEDS[p]) expect(PART_NEEDS[need]).not.toContain(p);
    // What a part needs is complete: the needs of its needs are named too.
    for (const p of PARTS) for (const need of PART_NEEDS[p]) for (const deeper of PART_NEEDS[need]) expect(PART_NEEDS[p]).toContain(deeper);
  });

  it("sorts events by who wrote them", () => {
    expect(partOfEvent("clock.in")).toBe("shifts");
    expect(partOfEvent("roster.published")).toBe("shifts");
    expect(partOfEvent("task.completed")).toBe("tasks");
    expect(partOfEvent("stock.counted")).toBe("stock");
    expect(partOfEvent("sale.recorded")).toBe("stock");
    expect(partOfEvent("till.sale")).toBe("stock");
  });
});

for (const target of TARGETS) {
  describe(`a backup of parts on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let dir: string;
    const ids: Record<string, string> = {};
    const event = (id: string, type: string) => ({
      id,
      site_id: "site-a",
      device_id: null,
      device_seq: null,
      user_id: "u1",
      type,
      business_date: "2026-12-14",
      training: 0,
      payload: "{}",
      at: 1000,
      recorded_at: 1000,
    });
    const names = (b: Bundle, t: keyof Bundle["tables"], col = "name") => b.tables[t].map((r) => String(r[col])).sort();

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      dir = mkdtempSync(join(tmpdir(), "fc-parts-"));
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "Business a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await admin.kysely
        .insertInto("sites")
        .values({
          id: "site-a",
          company_id: "a",
          name: "Main",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          clock_rules: null,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await withCompany(db, "a", async (s) => {
        ids.vendor = await createVendor(s, ctx(), { name: "Metro" });
        ids.flour = await createIngredient(s, ctx(), {
          name: "Flour",
          vendorId: ids.vendor,
          pack: { priceCents: 3000, qty: 25, unit: "kg" },
        });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", pack: { priceCents: 420, qty: 1, unit: "kg" } });
        ids.photo = await saveImage(s, png(1), { userId: "u1" });
        ids.art = await saveImage(s, png(2), { userId: "u1" });
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 4,
          photos: [ids.photo],
          lines: [{ ingredientId: ids.flour, qty: 500, unit: "g" }],
        });
        ids.dish = await saveMenuItem(s, ctx(), {
          name: "Pizza margherita",
          prices: [{ channel: "dine_in", priceCents: 1200, vatPercent: 12 }],
          components: [{ recipeId: ids.dough, qty: 1 }],
        });
        await s
          .insertInto("menus", {
            id: "menu-1",
            name: "Lunch board",
            channel: "dine_in",
            categories: "[]",
            look: "{}",
            kind: "picture",
            image_id: ids.art,
            picture_w: 1920,
            picture_h: 1080,
            layout: JSON.stringify({ bars: "#000000", boxes: [] }),
            layout_before: null,
            created_at: 2,
            updated_at: 2,
          })
          .execute();
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.stock = await trackItem(s, ctx(), { ingredientId: ids.butter, unit: "kg", locationIds: [ids.cooler] });
        await recordCount(s, { itemId: ids.stock, locationId: ids.cooler, qty: 3, userId: "u1" });
        await s
          .insertInto("production_plans", {
            id: "plan-1",
            recipe_id: ids.dough,
            site_id: "site-a",
            day: "2026-12-20",
            servings: 40,
            status: "open",
            note: null,
            created_at: 9,
            created_by: "u1",
            closed_at: null,
            staff_id: null,
            assignment_id: null,
            task_parts: null,
          })
          .execute();
        await s
          .insertInto("staff", {
            id: "staff-1",
            user_id: null,
            display_name: "Ana",
            legal_name: "Ana Peeters",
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
        await s
          .insertInto("tasks", {
            id: "task-1",
            title: "Close the bar",
            instructions: null,
            level: "staff",
            minutes: 20,
            recipe_id: null,
            recipe_from_step: null,
            recipe_to_step: null,
            archived_at: null,
            created_at: 7,
          })
          .execute();
        await s
          .insertInto("task_media", {
            id: "media-1",
            task_id: "task-1",
            name: "bar",
            mime: "image/png",
            size: 48,
            data: png(5),
            created_at: 8,
          })
          .execute();
        await s.insertInto("events", event("ev-clock", "clock.in")).execute();
        await s.insertInto("events", event("ev-task", "task.completed")).execute();
        await setAlertPercent(s, 15);
        for (const [key, value] of [
          ["stock.wasteReasons", '["Dropped"]'],
          ["roster.checksOff", '["rest_11h"]'],
          ["tasks.departments", '[{"id":"bar","name":"Bar"}]'],
          ["apps.shifts", "1"],
          ["nutrition.lookups", '{"usda":{"key":"sealed-secret"}}'],
        ] as const)
          await s.insertInto("company_settings", { key, value, updated_at: 1 }).execute();
      });
    }, 60_000);
    afterAll(async () => {
      await close();
      rmSync(dir, { recursive: true, force: true });
    });
    const gather = (parts: Part[] | null) => withCompany(db, "a", (s) => gatherBackup(s, company, 5000, parts));
    const settings = (b: Bundle) => names(b, "company_settings", "key");

    it("holds the chosen parts, what every file has, and nothing of the other parts", async () => {
      const b = await gather(cleanParts(["recipes"]));
      expect(b.meta.version).toBe(3);
      expect(b.meta.parts).toEqual(["inventory", "recipes"]);
      // The base, the two parts, and the rows of the split tables that belong to them.
      expect(names(b, "sites")).toEqual(["Main"]);
      expect(names(b, "ingredients")).toEqual(["Butter", "Flour"]);
      expect(names(b, "vendors")).toEqual(["Metro"]);
      expect(names(b, "recipes")).toEqual(["Dough"]);
      expect(b.tables.recipe_lines).toHaveLength(1);
      expect(settings(b)).toEqual(["apps.shifts", "prices.alertPercent"]);
      // The recipe's photo comes along; the artwork of a menu on a screen does not.
      expect(b.tables.images.map((r) => r.id)).toEqual([ids.photo]);
      expect([...b.pictures.keys()]).toEqual([ids.photo]);
      expect(b.priceHistory!.length).toBeGreaterThan(0);
      for (const t of BACKUP_TABLES) {
        const part = TABLE_PART[t];
        if (part !== "base" && part !== "split" && !b.meta.parts!.includes(part)) expect([t, b.tables[t]]).toEqual([t, []]);
      }
      expect(b.tables.events).toEqual([]);
      expect(b.media.size).toBe(0);

      // In the file: version 3, the parts by name, and the other parts' tables not mentioned at all.
      const bytes = await encodeBackup(b, "");
      const json = JSON.parse(
        readZip(bytes)
          .find((e) => e.name === "backup.json")!
          .data.toString("utf8"),
      ) as { version: number; parts: string[]; tables: Record<string, unknown> };
      expect(json.version).toBe(3);
      expect(json.parts).toEqual(["inventory", "recipes"]);
      expect(Object.keys(json.tables).sort()).toEqual(
        [
          "barcodes",
          "company_roles",
          "company_settings",
          "cookbook_recipes",
          "cookbooks",
          "events",
          "floor_items",
          "floor_tables",
          "floor_walls",
          "floor_zones",
          "images",
          "ingredient_groups",
          "ingredient_packs",
          "ingredients",
          "invoice_matches",
          "price_request_answers",
          "price_request_lines",
          "price_request_suppliers",
          "price_requests",
          "recipe_lines",
          "recipes",
          "sites",
          "stations",
          "supplier_papers",
          "vendors",
        ].sort(),
      );
      expect(JSON.stringify(json)).not.toContain("Ana");
      expect(JSON.stringify(json)).not.toContain("sealed-secret");

      const back = await decodeBackup(bytes, []);
      expect(back.meta.parts).toEqual(["inventory", "recipes"]);
      expect(back.absent).toContain("staff");
      expect(back.absent).toContain("stock_items");
      expect(back.absent).not.toContain("recipes");
      expect(names(back, "recipes")).toEqual(["Dough"]);
    });

    it("splits events, settings and task pictures over the parts", async () => {
      const shifts = await gather(cleanParts(["shifts"]));
      expect(shifts.tables.events.map((r) => r.id)).toEqual(["ev-clock"]);
      expect(settings(shifts)).toEqual(["apps.shifts", "roster.checksOff"]);
      expect(names(shifts, "staff", "display_name")).toEqual(["Ana"]);
      expect(shifts.tables.tasks).toEqual([]);
      expect(shifts.media.size).toBe(0);
      expect(shifts.tables.images).toEqual([]);
      expect(shifts.priceHistory).toEqual([]);

      const tasks = await gather(cleanParts(["tasks"]));
      expect(tasks.meta.parts).toEqual(["shifts", "tasks"]);
      expect(tasks.tables.events.map((r) => r.id).sort()).toEqual(["ev-clock", "ev-task"]);
      expect(settings(tasks)).toEqual(["apps.shifts", "roster.checksOff", "tasks.departments"]);
      expect([...tasks.media.keys()]).toEqual(["media-1"]);

      const stock = await gather(cleanParts(["stock"]));
      expect(stock.tables.events.map((r) => r.type)).toEqual(["stock.counted"]);
      expect(settings(stock)).toEqual(["apps.shifts", "prices.alertPercent", "stock.wasteReasons"]);
      expect(stock.tables.stock_items).toHaveLength(1);
      expect(stock.tables.recipes).toEqual([]);

      const menu = await gather(cleanParts(["menu"]));
      expect(menu.tables.images.map((r) => String(r.id)).sort()).toEqual([ids.art, ids.photo].sort());
      expect(names(menu, "menus")).toEqual(["Lunch board"]);

      // A backup of everything is as it always was.
      const all = await gather(null);
      expect(all.meta.version).toBe(2);
      expect(all.meta.parts).toBeUndefined();
      expect(all.absent).toBeUndefined();
      expect(all.tables.events).toHaveLength(3);
    });

    it("reads from a file of parts only what belongs to its parts, whatever else the file holds", async () => {
      const whole = await gather(null);
      const rewrite = async (change: (json: Record<string, unknown>) => void) => {
        const entries = readZip(await encodeBackup(whole, ""));
        const json = JSON.parse(entries.find((e) => e.name === "backup.json")!.data.toString("utf8")) as Record<string, unknown>;
        change(json);
        return writeZip(
          entries.map((e) => (e.name === "backup.json" ? { name: e.name, data: Buffer.from(JSON.stringify(json)) } : e)),
          new Date(5000),
        );
      };
      // A file that says "shifts" and carries everything: the rest is not read.
      const b = await decodeBackup(
        await rewrite((j) => {
          j.version = 3;
          j.parts = ["shifts"];
        }),
        [],
      );
      expect(b.meta.parts).toEqual(["shifts"]);
      expect(names(b, "staff", "display_name")).toEqual(["Ana"]);
      expect(b.tables.ingredients).toEqual([]);
      expect(b.tables.recipes).toEqual([]);
      expect(b.tables.tasks).toEqual([]);
      expect(b.tables.events.map((r) => r.id)).toEqual(["ev-clock"]);
      expect(settings(b)).toEqual(["apps.shifts", "roster.checksOff"]);
      expect(b.pictures.size).toBe(0);
      expect(b.media.size).toBe(0);
      expect(b.priceHistory).toEqual([]);

      for (const parts of [undefined, [], ["shifts", "accounts"], "shifts"])
        await expect(
          decodeBackup(
            await rewrite((j) => {
              j.version = 3;
              j.parts = parts;
            }),
            [],
          ),
        ).rejects.toThrow(/damaged/);
      await expect(decodeBackup(await rewrite((j) => (j.version = 4)), [])).rejects.toThrow(/newer version/);
    });

    it("cuts a backup of everything down to parts the same way", async () => {
      const whole = await gather(null);
      const cut = narrowBundle(whole, ["inventory", "recipes"]);
      const made = await gather(["inventory", "recipes"]);
      expect(cut.meta.parts).toEqual(made.meta.parts);
      for (const t of BACKUP_TABLES) expect([t, cut.tables[t]]).toEqual([t, made.tables[t]]);
      expect([...cut.pictures.keys()]).toEqual([...made.pictures.keys()]);
      expect(cut.absent).toEqual(made.absent);
      // Asking a file of parts for a part it does not have gives nothing of that part.
      const less = narrowBundle(made, ["recipes", "shifts"]);
      expect(less.meta.parts).toEqual(["recipes"]);
      expect(less.tables.staff).toEqual([]);
      expect(names(less, "recipes")).toEqual(["Dough"]);
      expect(less.tables.ingredients).toEqual([]);
    });

    it("names a file of parts for its parts and keeps it until someone deletes it", async () => {
      const env = { db, dir, sealer, keep: 1 };
      const made = await makeBackup(env, "a", "manual", new Date(2026, 11, 15, 9, 0), cleanParts(["recipes", "shifts"]));
      expect(made.name).toBe("foodcost-part-irh-20261215-090000.zip");
      expect(made.kind).toBe("part");
      expect(made.parts).toEqual(["inventory", "recipes", "shifts"]);
      expect(made.counts.recipes).toBe(1);
      expect(made.counts.menuItems).toBe(0);
      await expect(makeBackup(env, "a", "auto", new Date(2026, 11, 15, 2, 30), ["shifts"])).rejects.toThrow(/by hand/);
      for (let day = 16; day < 19; day++) await makeBackup(env, "a", "auto", new Date(2026, 11, day, 2, 30));
      pruneBackupFiles(dir, "a", 1);
      const files = listBackupFiles(dir, "a");
      expect(files.map((f) => f.kind).sort()).toEqual(["auto", "part"]);
      expect(files.find((f) => f.kind === "part")!.parts).toEqual(["inventory", "recipes", "shifts"]);
      // The nightly file is of everything.
      expect(files.find((f) => f.kind === "auto")!.parts).toBeUndefined();
    });

    it("restores a file of parts without touching the other parts, also when replacing everything", async () => {
      const b = await decodeBackup(await encodeBackup(await gather(cleanParts(["inventory"])), ""), []);
      await withCompany(db, "a", async (s) => {
        // Since the backup: two new ingredients, one of them in a recipe; a price changed; other parts' settings changed.
        ids.salt = await createIngredient(s, ctx(), { name: "Salt" });
        ids.pepper = await createIngredient(s, ctx(), { name: "Pepper" });
        await saveRecipe(s, ctx(), { name: "Brine", servings: 1, lines: [{ ingredientId: ids.salt, qty: 10, unit: "g" }] });
        await s.updateTable("company_settings").set({ value: '["rest_11h","week_48h"]' }).where("key", "=", "roster.checksOff").execute();
        await s.updateTable("company_settings").set({ value: "30" }).where("key", "=", "prices.alertPercent").execute();
      });
      const analysis = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(analysis.info.parts).toEqual(["inventory"]);
      // Only here: the two ingredients. Recipes, dishes, stock, staff and the other parts' settings are not the backup's to judge.
      expect(analysis.onlyHere).toEqual({ ingredient: 2 });
      expect(analysis.onlyBackup).toEqual({});
      expect(analysis.conflicts.map((c) => c.id)).toEqual(["setting:prices.alertPercent"]);

      const result = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "replace", defaultChoice: "backup" }, sealer));
      // Pepper goes; Salt stays because a recipe, which this backup does not cover, uses it.
      expect(result.removed).toEqual({ ingredient: 1 });
      expect(result.skipped).toEqual([
        "1 of the ingredients that the backup does not have was kept: something this backup does not cover still uses it.",
      ]);
      expect(result.replaced).toEqual({ setting: 1 });
      const after = await gather(null);
      expect(names(after, "ingredients")).toEqual(["Butter", "Flour", "Salt"]);
      expect(names(after, "recipes")).toEqual(["Brine", "Dough"]);
      expect(after.tables.recipe_lines).toHaveLength(2);
      expect(names(after, "menu_items")).toEqual(["Pizza margherita"]);
      expect(after.tables.stock_items).toHaveLength(1);
      expect(after.tables.stock_levels).toHaveLength(1);
      expect(names(after, "staff", "display_name")).toEqual(["Ana"]);
      expect(after.tables.production_plans).toHaveLength(1);
      const value = (key: string) => after.tables.company_settings.find((r) => r.key === key)?.value;
      expect(value("prices.alertPercent")).toBe("15");
      expect(value("roster.checksOff")).toBe('["rest_11h","week_48h"]');
      expect(value("stock.wasteReasons")).toBe('["Dropped"]');
      expect(value("tasks.departments")).toBe('[{"id":"bar","name":"Bar"}]');
    });
  });
}
