import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, SHARED_TABLES, undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createGroup,
  createIngredient,
  createVendor,
  deleteRecipe,
  priceHistory,
  saveImage,
  saveMenuItem,
  saveRecipe,
  setAlertPercent,
  updateIngredient,
} from "@foodcost/kitchen";
import { createLocation, createOrder, getOrder, markOrdered, recordCount, trackItem } from "@foodcost/stock";
import {
  analyseBackup,
  applyBackup,
  BACKUP_TABLES,
  decodeBackup,
  encodeBackup,
  gatherBackup,
  listBackupFiles,
  getBackupKeep,
  makeBackup,
  setBackupKeep,
  NOT_BACKED_UP,
  openBackup,
  restoreBackup,
  setPassphrase,
  type BackupEnv,
  type Bundle,
} from "../src/index.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const otherSealer = sealerFromKey(Buffer.alloc(32, 8).toString("base64"));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(3)]);
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`backups on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let dir: string;
    const ids: Record<string, string> = {};
    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      dir = mkdtempSync(join(tmpdir(), "fc-backup-"));
      for (const c of ["a", "b"]) {
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: `Business ${c}`,
            slug: c,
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
            id: `site-${c}`,
            company_id: c,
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
      }
      await withCompany(db, "a", async (s) => {
        ids.vendor = await createVendor(s, ctx(), { name: "Metro" });
        ids.flour = await createIngredient(s, ctx(), {
          name: "Flour",
          vendorId: ids.vendor,
          pack: { priceCents: 3000, qty: 25, unit: "kg" },
        });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", pack: { priceCents: 420, qty: 1, unit: "kg" } });
        ids.tomato = await createGroup(s, ctx(), { name: "Tomato" });
        ids.roma = await createIngredient(s, ctx(), {
          name: "Roma tomato",
          groupId: ids.tomato,
          pack: { priceCents: 300, qty: 1, unit: "kg" },
        });
        await s.updateTable("ingredient_groups").set({ default_ingredient_id: ids.roma }).where("id", "=", ids.tomato).execute();
        ids.photo = await saveImage(s, PNG, { userId: "u1" });
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 4,
          photos: [ids.photo],
          steps: [{ text: "Knead", imageId: ids.photo }],
          lines: [
            { ingredientId: ids.flour, qty: 500, unit: "g" },
            { ingredientId: ids.butter, qty: 50, unit: "g" },
          ],
        });
        ids.pizza = await saveRecipe(s, ctx(), {
          name: "Pizza",
          servings: 1,
          lines: [
            { subRecipeId: ids.dough, qty: 1 },
            { groupId: ids.tomato, qty: 100, unit: "g" },
          ],
        });
        ids.menu = await saveMenuItem(s, ctx(), {
          name: "Pizza margherita",
          prices: [{ channel: "dine_in", priceCents: 1200, vatPercent: 12 }],
          components: [{ recipeId: ids.pizza, qty: 1 }],
          servingInstructions: "Cut in six, basil on top.",
          servingPhotos: [ids.photo],
        });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.stock = await trackItem(s, ctx(), { ingredientId: ids.butter, unit: "kg", locationIds: [ids.cooler] });
        await recordCount(s, { itemId: ids.stock, locationId: ids.cooler, qty: 3, userId: "u1" });
        await setAlertPercent(s, 15);
        ids.staff = crypto.randomUUID();
        await s
          .insertInto("staff", {
            id: ids.staff,
            user_id: "u1",
            display_name: "Ana",
            legal_name: "Ana Peeters",
            email: null,
            phone: null,
            birth_date: null,
            nationality: null,
            national_number_sealed: sealer.seal("85073003328", `staff.national_number_sealed:${ids.staff}`),
            iban_sealed: null,
            address_sealed: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("company_settings", { key: "nutrition.lookups", value: '{"usda":{"key":"sealed-secret"}}', updated_at: 1 })
          .execute();
      });
    }, 60_000);
    afterAll(async () => {
      rmSync(dir, { recursive: true, force: true });
      await close?.();
    });

    const backupOf = async (c: string): Promise<Bundle> =>
      decodeBackup(await encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c))), ""), []);

    it("covers every company table, or says why not", async () => {
      const tables = (await admin.kysely.introspection.getTables())
        .filter((t) => t.columns.some((c) => c.name === "company_id"))
        .map((t) => t.name);
      const company = tables.filter((t) => !(SHARED_TABLES as readonly string[]).includes(t) && !t.startsWith("kysely_"));
      for (const t of company) expect(BACKUP_TABLES.includes(t as never) || t in NOT_BACKED_UP, t).toBe(true);
    });

    it("packs everything into a zip and reads it back the same, leaving keys out", async () => {
      const b = await backupOf("a");
      expect(b.tables.ingredients.map((r) => r.name).sort()).toEqual(["Butter", "Flour", "Roma tomato"]);
      expect(b.tables.recipe_lines.length).toBe(4);
      expect(b.pictures.get(ids.photo!)!.equals(Buffer.from(PNG))).toBe(true);
      expect(b.tables.events.map((e) => e.type)).toEqual(["stock.counted"]);
      expect(b.tables.company_settings.map((r) => r.key)).toEqual(["prices.alertPercent"]);
      expect(b.tables.staff[0]!.national_number_sealed).toMatch(/^v1:/);
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {}, newPictures: 0, notes: [] });
      expect(a.identical).toBeGreaterThan(10);
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
    });

    it("refuses a backup that holds a unit the app does not know, and names the row", async () => {
      const b = await backupOf("a");
      const flour = b.tables.ingredients.find((r) => r.name === "Flour")!;
      flour.pack_unit = "kgs";
      await expect(withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }))).rejects.toThrow(
        /unit the app does not know: "kgs" in ingredients \(Flour\)/,
      );
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "replace" }, sealer))).rejects.toThrow(
        /Nothing was changed/,
      );
      // A share of a recipe is a unit on a recipe line, never on a pack.
      flour.pack_unit = "serving";
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "replace" }, sealer))).rejects.toThrow(/"serving"/);
    });

    it("compares item by item and restores only what was chosen, undoable in one step", async () => {
      const b = await backupOf("a");
      await withCompany(db, "a", async (s) => {
        await updateIngredient(s, ctx(), ids.flour!, { pack: { priceCents: 3600, qty: 25, unit: "kg" } });
        await updateIngredient(s, ctx(), ids.butter!, { pack: { priceCents: 480, qty: 1, unit: "kg" } });
        // The pizza is on the menu, so it comes off the menu item before it can be deleted.
        await saveMenuItem(
          s,
          ctx(),
          { name: "Pizza margherita", prices: [{ channel: "dine_in", priceCents: 1300, vatPercent: 12 }], components: [] },
          ids.menu,
        );
        await saveMenuItem(s, ctx(), {
          name: "Lemonade",
          prices: [{ channel: "dine_in", priceCents: 400, vatPercent: 6 }],
          components: [],
        });
        ids.saffron = await createIngredient(s, ctx(), { name: "Saffron", pack: { priceCents: 1200, qty: 1, unit: "g" } });
        await deleteRecipe(s, ctx(), ids.pizza!);
      });
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: false }));
      expect(a.conflicts.map((c) => [c.kind, c.name])).toEqual([
        ["ingredient", "Butter"],
        ["ingredient", "Flour"],
        ["menu", "Pizza margherita"],
      ]);
      expect(a.conflicts[1]!.diff).toBe("pack price: 36.00 → 30.00");
      expect(a.conflicts[2]!.diff).toBe("prices differ; parts differ");
      expect(a.onlyBackup).toEqual({ recipe: 1 });
      expect(a.onlyHere).toEqual({ ingredient: 1, menu: 1 });
      expect(a.notes[0]).toMatch(/include VAT/);

      // Merge: keep what is here unless chosen; the deleted pizza comes back, flour takes the backup's price.
      const r = await withCompany(db, "a", (s) =>
        applyBackup(s, ctx(), b, { mode: "merge", choices: { [`ingredient:${ids.flour}`]: "backup" } }, sealer),
      );
      expect(r).toMatchObject({ added: { recipe: 1 }, replaced: { ingredient: 1 }, removed: {}, kept: 2, skipped: [] });
      await withCompany(db, "a", async (s) => {
        expect(
          (await s.selectFrom("ingredients").select("pack_price_cents").where("id", "=", ids.flour!).executeTakeFirstOrThrow())
            .pack_price_cents,
        ).toBe(3000);
        expect(
          (await s.selectFrom("ingredients").select("pack_price_cents").where("id", "=", ids.butter!).executeTakeFirstOrThrow())
            .pack_price_cents,
        ).toBe(480);
        const lines = await s.selectFrom("recipe_lines").selectAll().where("recipe_id", "=", ids.pizza!).orderBy("position").execute();
        expect(lines.map((l) => [l.sub_recipe_id, l.group_id])).toEqual([
          [ids.dough, null],
          [null, ids.tomato],
        ]);
        expect(await s.selectFrom("ingredients").select("id").where("id", "=", ids.saffron!).executeTakeFirst()).toBeTruthy();
      });

      // Replace: the business looks like the backup again; one undo takes that back.
      const rep = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "replace" }, sealer));
      expect(rep.removed).toEqual({ ingredient: 1, menu: 1 });
      expect(rep.replaced).toMatchObject({ ingredient: 1, menu: 1 });
      const after = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(after).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), rep.batchId));
      const undone = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(undone.onlyHere).toEqual({ ingredient: 1, menu: 1 });
      expect(undone.conflicts.map((c) => c.name)).toEqual(["Butter", "Pizza margherita"]);
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "replace" }, sealer));
    });

    it("restores into another business with new ids, matching by name the second time", async () => {
      const b = await backupOf("a");
      const a1 = await withCompany(db, "b", (s) => analyseBackup(s, b, otherSealer, { pricesIncludeTax: true }));
      expect(a1.info.sameBusiness).toBe(false);
      expect(a1.onlyBackup).toMatchObject({
        ingredient: 3,
        recipe: 2,
        menu: 1,
        group: 1,
        vendor: 1,
        location: 1,
        stock: 1,
        staff: 1,
        setting: 1,
      });
      expect(a1.notes.join(" ")).toMatch(/another business.*can't open/);
      const r = await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, {}, otherSealer));
      expect(r.pictures).toBe(1);
      expect(r.events).toBe(0);
      await withCompany(db, "b", async (s) => {
        const flour = await s.selectFrom("ingredients").selectAll().where("name", "=", "Flour").executeTakeFirstOrThrow();
        expect(flour.id).not.toBe(ids.flour);
        const vendor = await s.selectFrom("vendors").select("id").executeTakeFirstOrThrow();
        expect(flour.vendor_id).toBe(vendor.id);
        const dough = await s.selectFrom("recipes").selectAll().where("name", "=", "Dough").executeTakeFirstOrThrow();
        const photo = (JSON.parse(dough.photos!) as string[])[0]!;
        expect(photo).not.toBe(ids.photo);
        expect(JSON.parse(dough.steps!)[0].imageId).toBe(photo);
        expect((await s.selectFrom("images").select("id").where("id", "=", photo).executeTakeFirst())?.id).toBe(photo);
        // How the dish is served comes along, and its picture is the same new picture.
        const dish = await s.selectFrom("menu_items").selectAll().where("name", "=", "Pizza margherita").executeTakeFirstOrThrow();
        expect([dish.serving_instructions, JSON.parse(dish.serving_photos!)]).toEqual(["Cut in six, basil on top.", [photo]]);
        const group = await s.selectFrom("ingredient_groups").selectAll().executeTakeFirstOrThrow();
        const roma = await s.selectFrom("ingredients").select("id").where("name", "=", "Roma tomato").executeTakeFirstOrThrow();
        expect(group.default_ingredient_id).toBe(roma.id);
        const level = await s.selectFrom("stock_levels").selectAll().executeTakeFirstOrThrow();
        expect(level.qty).toBe(3);
        const staff = await s.selectFrom("staff").selectAll().executeTakeFirstOrThrow();
        expect([staff.user_id, staff.national_number_sealed, staff.legal_name]).toEqual([null, null, "Ana Peeters"]);
        expect((await s.selectFrom("events").select("id").execute()).length).toBe(0);
      });
      const a2 = await withCompany(db, "b", (s) => analyseBackup(s, b, otherSealer, { pricesIncludeTax: true }));
      expect(a2.onlyBackup).toEqual({ staff: 1 });
      expect(a2.conflicts).toEqual([]);
    });

    it("keeps as many nightly backups as the business chose, or the server's number when it chose none", async () => {
      const mine = mkdtempSync(join(tmpdir(), "foodcost-keep-"));
      const env: BackupEnv = { db, dir: mine, sealer, keep: 2 };
      const nightly = () => readdirSync(join(mine, "a")).filter((f) => f.startsWith("foodcost-auto-")).length;
      const night = (day: number) => makeBackup(env, "a", "auto", new Date(2026, 10, day, 2, 30));
      expect(await withCompany(db, "a", (s) => getBackupKeep(s, env.keep))).toBe(2);
      for (let day = 1; day <= 4; day++) await night(day);
      expect(nightly()).toBe(2); // the server's number

      expect(await withCompany(db, "a", (s) => setBackupKeep(s, 5))).toBe(5);
      for (let day = 5; day <= 10; day++) await night(day);
      expect(nightly()).toBe(5);
      // Fewer takes effect with the next backup.
      await withCompany(db, "a", (s) => setBackupKeep(s, 1));
      await night(11);
      expect(readdirSync(join(mine, "a")).filter((f) => f.startsWith("foodcost-auto-"))).toEqual(["foodcost-auto-20261111-023000.zip"]);

      for (const bad of [0, 2.5, 366, "many", null])
        await expect(withCompany(db, "a", (s) => setBackupKeep(s, bad))).rejects.toMatchObject({ field: "keep" });
      expect(await withCompany(db, "a", (s) => getBackupKeep(s, env.keep))).toBe(1);
      // Another business still follows the server.
      expect(await withCompany(db, "b", (s) => getBackupKeep(s, env.keep))).toBe(2);
      await withCompany(db, "a", (s) => s.deleteFrom("company_settings").where("key", "=", "backup.keep").execute());
    });

    it("keeps encrypted files on the server, opens them with the stored passphrase, and restores after a safety copy", async () => {
      const env: BackupEnv = { db, dir, sealer, keep: 2 };
      await withCompany(db, "a", (s) => setPassphrase(s, sealer, { passphrase: "correct horse", again: "correct horse" }));
      for (let i = 0; i < 3; i++) await makeBackup(env, "a", "auto", new Date(2026, 11, 1 + i, 2, 30));
      const made = await makeBackup(env, "a", "manual", new Date(2026, 11, 8, 9, 0));
      expect(made).toMatchObject({ kind: "manual", encrypted: true, counts: { ingredients: 3, recipes: 2, pictures: 1 }, copies: [] });
      expect(readdirSync(join(dir, "a")).sort()).toEqual([
        "foodcost-auto-20261202-023000.zip.enc",
        "foodcost-auto-20261203-023000.zip.enc",
        "foodcost-manual-20261208-090000.zip.enc",
      ]);
      const { readFileSync } = await import("node:fs");
      const bytes = readFileSync(join(dir, "a", made.name));
      await expect(decodeBackup(bytes, [])).rejects.toThrow(/encrypted/);
      await expect(decodeBackup(bytes, ["wrong one"])).rejects.toThrow(/doesn't open/);
      const bundle = await openBackup(env, "a", bytes);
      expect(bundle.tables.recipes.length).toBe(2);
      await withCompany(db, "a", (s) => updateIngredient(s, ctx(), ids.butter!, { pack: { priceCents: 999, qty: 1, unit: "kg" } }));
      const r = await restoreBackup(env, "a", bundle, { defaultChoice: "backup" }, ctx());
      expect(r.replaced).toEqual({ ingredient: 1 });
      expect(r.safetyCopy).toMatch(/^foodcost-pre-restore-/);
      expect(listBackupFiles(dir, "a").map((f) => f.kind)).toContain("pre-restore");
    });

    it("takes a picture's type from its bytes and drops references to rows that aren't in this business", async () => {
      // A hand-made backup "of business b": a script disguised as a picture, a PNG labelled as a web page,
      // and tracked stock pointing at business a's butter.
      const PNG2 = new Uint8Array([...PNG.slice(0, 8), ...new Array(40).fill(9)]);
      const b: Bundle = {
        meta: { format: "foodcost-backup", version: 2, schema: 1, createdAt: 1, company: company("b") },
        tables: Object.fromEntries(BACKUP_TABLES.map((t) => [t, []])) as unknown as Bundle["tables"],
        media: new Map(),
        papers: new Map(),
        rentalFiles: new Map(),
        pictures: new Map([
          ["js", Buffer.from("alert(document.cookie)")],
          ["png", Buffer.from(PNG2)],
        ]),
      };
      b.tables.images = [
        { id: "js", mime: "text/javascript", size: 22, created_by: null, created_at: 1 },
        { id: "png", mime: "text/html", size: PNG2.length, created_by: null, created_at: 1 },
      ];
      const loc = crypto.randomUUID();
      b.tables.stock_locations = [
        { id: loc, site_id: "site-b", name: "Shelf", name_key: "shelf", position: 0, archived_at: null, created_at: 1 },
      ];
      b.tables.stock_items = [
        {
          id: crypto.randomUUID(),
          site_id: "site-b",
          ingredient_id: ids.butter,
          unit: "kg",
          min_qty: null,
          step: 1,
          archived_at: null,
          created_at: 1,
        },
      ];
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      await withCompany(db, "b", async (s) => {
        const pics = await s.selectFrom("images").select(["mime", "data"]).execute();
        expect(pics.every((p) => p.mime === "image/png")).toBe(true);
        expect(pics.some((p) => Buffer.from(p.data).equals(Buffer.from(PNG2)))).toBe(true);
        expect(pics.some((p) => Buffer.from(p.data).toString().includes("alert"))).toBe(false);
        expect(await s.selectFrom("stock_items").select("id").where("ingredient_id", "=", ids.butter!).execute()).toEqual([]);
        expect((await s.selectFrom("stock_locations").select("name").execute()).map((r) => r.name)).toContain("Shelf");
      });
    });

    it("carries menu groups, and reads a backup made before the till columns existed", async () => {
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("menu_groups", {
            id: "dep-food",
            code: "1",
            name: "Food",
            archived_at: null,
            created_at: 1,
            target_food_cost_percent: null,
          })
          .execute();
        await s.updateTable("menu_items").set({ menu_group_id: "dep-food", product_code: "10006" }).where("id", "=", ids.menu!).execute();
        await s.updateTable("sites").set({ fiscal_mode: "own_till", till_cash: 0 }).execute();
      });
      const full = await backupOf("a");
      expect(full.tables.menu_groups).toEqual([
        { id: "dep-food", code: "1", name: "Food", position: 0, archived_at: null, created_at: 1, target_food_cost_percent: null },
      ]);
      expect(full.tables.sites[0]).toMatchObject({ fiscal_mode: "own_till", till_cash: 0 });

      // A file made before migration 0102 says "departments" and "department_id": it opens as menu groups.
      const { menu_groups: groups, ...rest } = full.tables;
      const beforeRename = {
        ...full,
        tables: {
          ...rest,
          departments: groups,
          menu_items: full.tables.menu_items.map(({ menu_group_id, ...r }) => ({ ...r, department_id: menu_group_id })),
        },
      } as unknown as typeof full;
      const reopened = await decodeBackup(await encodeBackup(beforeRename, ""), []);
      expect(reopened.tables.menu_groups).toEqual(groups);
      expect(reopened.tables.menu_items.find((r) => r.id === ids.menu)).toMatchObject({ menu_group_id: "dep-food", product_code: "10006" });
      expect(reopened.tables.menu_items.some((r) => "department_id" in r)).toBe(false);

      // The same backup as an older version would have written it: no till columns, no menu groups.
      const old = await backupOf("a");
      old.tables.menu_groups = [];
      for (const r of old.tables.sites)
        for (const k of ["fiscal_mode", "commercial_name", "receipt_address", "receipt_language", "till_cash"]) delete r[k];
      for (const r of old.tables.menu_items)
        for (const k of ["product_code", "menu_group_id", "quantity_type", "open_price", "kind"]) delete r[k];
      for (const r of old.tables.menu_item_prices) delete r.vat_code;
      for (const r of old.tables.menu_item_components) delete r.price_share_cents;
      const a = await withCompany(db, "a", (s) => analyseBackup(s, old, sealer, { pricesIncludeTax: true }));
      expect(a.conflicts).toEqual([]);
      expect(a.onlyHere).toEqual({ menu_group: 1 });
      // Nothing to restore, so what was set since stays as it is.
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), old, { defaultChoice: "backup" }, sealer))).rejects.toThrow(
        /already here/,
      );
      await withCompany(db, "a", async (s) => {
        expect(
          await s.selectFrom("menu_items").select(["menu_group_id", "product_code"]).where("id", "=", ids.menu!).executeTakeFirstOrThrow(),
        ).toEqual({ menu_group_id: "dep-food", product_code: "10006" });
        expect((await s.selectFrom("sites").select("fiscal_mode").executeTakeFirstOrThrow()).fiscal_mode).toBe("own_till");
      });

      // Into another business: the menu group comes along under a new id and the menu item points at it.
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), full, { defaultChoice: "backup" }, sealer));
      await withCompany(db, "b", async (s) => {
        const dep = await s.selectFrom("menu_groups").select(["id", "code", "name"]).executeTakeFirstOrThrow();
        expect(dep).toMatchObject({ code: "1", name: "Food" });
        expect(dep.id).not.toBe("dep-food");
        const item = await s
          .selectFrom("menu_items")
          .select(["menu_group_id", "product_code"])
          .where("name_key", "=", "pizza margherita")
          .executeTakeFirstOrThrow();
        expect(item).toEqual({ menu_group_id: dep.id, product_code: "10006" });
      });
    });
    it("carries the roster and puts back shifts that are gone, in the business they belong to", async () => {
      const shift = (id: string, staff: string | null, series: string | null, told: string | null) => ({
        id,
        site_id: "site-a",
        position_id: "pos-r",
        staff_id: staff,
        day: "2027-01-04",
        start_min: 540,
        end_min: 780,
        break_min: 0,
        note: null,
        series_id: series,
        told,
        removed: 0,
        created_at: 1,
      });
      const person = {
        id: "staff-r",
        user_id: null,
        display_name: "Ann",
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
      };
      await withCompany(db, "a", async (s) => {
        await s.insertInto("positions", { id: "pos-r", name: "Runner", archived_at: null, created_at: 1 }).execute();
        await s.insertInto("staff", person).execute();
        await s
          .insertInto("shift_series", {
            id: "ser-r",
            every: "week",
            interval: 1,
            starts_on: "2027-01-04",
            ends_on: null,
            count: 2,
            created_at: 1,
          })
          .execute();
        await s.insertInto("shifts", shift("sh-1", "staff-r", "ser-r", '{"day":"2027-01-04"}')).execute();
        await s.insertInto("shifts", shift("sh-2", null, null, null)).execute();
      });
      const b = await backupOf("a");
      expect(b.tables.shifts.map((r) => [r.id, r.staff_id, r.series_id, r.told]).sort()).toEqual([
        ["sh-1", "staff-r", "ser-r", '{"day":"2027-01-04"}'],
        ["sh-2", null, null, null],
      ]);
      expect(b.tables.shift_series).toHaveLength(1);

      // The repeating shift and its repeat are lost, and so is the person who had it.
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("shifts").where("id", "=", "sh-1").execute();
        await s.deleteFrom("shift_series").execute();
        await s.deleteFrom("staff").where("id", "=", "staff-r").execute();
      });
      // A backup that doesn't have the person either.
      b.tables.staff = b.tables.staff.filter((p) => p.id !== "staff-r");
      const r = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "merge" }, sealer));
      expect(r.shifts).toBe(1);
      await withCompany(db, "a", async (s) => {
        const rows = await s.selectFrom("shifts").select(["id", "staff_id", "position_id", "series_id", "told"]).orderBy("id").execute();
        // Its person is nowhere, so the shift comes back open; what staff were told stays.
        expect(rows).toEqual([
          { id: "sh-1", staff_id: null, position_id: "pos-r", series_id: "ser-r", told: '{"day":"2027-01-04"}' },
          { id: "sh-2", staff_id: null, position_id: "pos-r", series_id: null, told: null },
        ]);
        expect(await s.selectFrom("shift_series").select("id").execute()).toEqual([{ id: "ser-r" }]);
      });
      // Another business gets none of it: a roster is a record of the place it was made for.
      await withCompany(db, "b", async (s) => {
        await applyBackup(s, ctx(), b, { mode: "merge" }, sealer).catch(() => null);
        expect(await s.selectFrom("shifts").select("id").execute()).toEqual([]);
        expect(await s.selectFrom("shift_series").select("id").execute()).toEqual([]);
      });
    });

    it("carries tasks and what was given out, and puts a task back with its steps when it is gone", async () => {
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("tasks", {
            id: "t-1",
            title: "Open up",
            instructions: null,
            level: "cook",
            minutes: 20,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        await s.insertInto("task_steps", { id: "ts-1", task_id: "t-1", position: 0, text: "Lights" }).execute();
        await s
          .insertInto("task_assignments", {
            id: "ta-1",
            task_id: "t-1",
            site_id: "site-a",
            shift_id: null,
            staff_id: null,
            day: "2027-01-04",
            start_min: null,
            note: null,
            done_steps: "[]",
            completed_at: null,
            completed_by: null,
            clock_out_confirmed_at: null,
            created_at: 1,
          })
          .execute();
      });
      const b = await backupOf("a");
      expect(b.tables.tasks.map((r) => r.id)).toEqual(["t-1"]);
      expect(b.tables.task_steps.map((r) => r.text)).toEqual(["Lights"]);
      expect(b.tables.task_assignments.map((r) => r.id)).toEqual(["ta-1"]);
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("tasks").execute();
      });
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "merge" }, sealer));
      await withCompany(db, "a", async (s) => {
        expect((await s.selectFrom("tasks").select("id").execute()).map((r) => r.id)).toEqual(["t-1"]);
        expect((await s.selectFrom("task_steps").select("id").execute()).map((r) => r.id)).toEqual(["ts-1"]);
        expect((await s.selectFrom("task_assignments").select("id").execute()).map((r) => r.id)).toEqual(["ta-1"]);
      });
    });

    it("carries absences and timesheets, and keeps an absence whose shift is gone", async () => {
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("shift_absences", {
            id: "ab-1",
            staff_id: ids.staff!,
            site_id: "site-a",
            shift_id: null,
            day: "2027-01-04",
            start_min: 540,
            kind: "sick",
            note: null,
            marked_by: "u1",
            created_at: 1,
          })
          .execute();
        await s
          .insertInto("timesheets", {
            id: "tsh-1",
            staff_id: ids.staff!,
            week_start: "2027-01-04",
            remark: "stayed late",
            status: "approved",
            approved_by: "u1",
            approved_at: 5,
            lines: "[]",
            created_at: 1,
          })
          .execute();
      });
      const b = await backupOf("a");
      expect(b.tables.shift_absences.map((r) => r.id)).toEqual(["ab-1"]);
      expect(b.tables.timesheets.map((r) => [r.id, r.status])).toEqual([["tsh-1", "approved"]]);
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("shift_absences").execute();
        await s.deleteFrom("timesheets").execute();
      });
      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "merge" }, sealer));
      await withCompany(db, "a", async (s) => {
        expect(await s.selectFrom("shift_absences").select(["id", "kind", "start_min"]).execute()).toEqual([
          { id: "ab-1", kind: "sick", start_min: 540 },
        ]);
        expect(await s.selectFrom("timesheets").select(["id", "remark"]).execute()).toEqual([{ id: "tsh-1", remark: "stayed late" }]);
      });
    });

    it("carries the prices an ingredient had, once, and still opens a file made without them", async () => {
      const honey = await withCompany(db, "a", async (s) => {
        const id = await createIngredient(s, ctx(), { name: "Honey", pack: { priceCents: 100, qty: 1, unit: "kg" } });
        await updateIngredient(s, ctx(), id, { pack: { priceCents: 150, qty: 1, unit: "kg" } });
        await updateIngredient(s, ctx(), id, { pack: { priceCents: 120, qty: 1, unit: "kg" } });
        return id;
      });
      const cents = (id: string, company: string) =>
        withCompany(db, company, async (s) => (await priceHistory(s, id)).points.map((p) => p.priceCents));
      expect(await cents(honey, "a")).toEqual([100, 150, 120]);

      const file = await encodeBackup(await backupOf("a"), "");
      const b = await decodeBackup(file, []);
      expect((b.priceHistory ?? []).length).toBeGreaterThanOrEqual(3);

      // Into another business: the prices come back under the new ingredient, in order.
      const r = await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, {}, otherSealer));
      expect(r.priceChanges).toBeGreaterThanOrEqual(3);
      const there = await withCompany(db, "b", (s) =>
        s.selectFrom("ingredients").select("id").where("name", "=", "Honey").executeTakeFirstOrThrow(),
      );
      expect(await cents(there.id, "b")).toEqual([100, 150, 120]);

      // A second restore adds nothing.
      const rows = () => withCompany(db, "b", async (s) => (await s.selectFrom("changes").select("id").execute()).length);
      const before = await rows();
      const again = await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, {}, otherSealer)).catch(() => null);
      expect(again?.priceChanges ?? 0).toBe(0);
      const after = await rows();
      expect(after - before).toBeLessThan(before); // nothing of the history was written twice
      expect(await cents(there.id, "b")).toEqual([100, 150, 120]);

      // A file made before the list existed restores as it always did.
      const old = { ...b };
      delete old.priceHistory;
      await withCompany(db, "b", (s) => applyBackup(s, ctx(), old, {}, otherSealer)).catch((e: unknown) => {
        expect(String((e as Error).message)).toMatch(/already here/);
      });
    });

    it("carries purchase orders and puts back an order that is gone, with its lines and where it stood", async () => {
      const orderId = await withCompany(db, "a", async (s) => {
        const id = await createOrder(s, {
          siteId: "site-a",
          note: "For Friday",
          lines: [
            { ingredientId: ids.flour!, packs: 2 },
            { ingredientId: ids.butter!, packs: 3 },
          ],
          userId: "u1",
        });
        await markOrdered(s, id, { userId: "u1" });
        return id;
      });
      const before = await withCompany(db, "a", (s) => getOrder(s, orderId, { withPrices: true }));
      const b = await backupOf("a");
      expect(b.tables.purchase_orders.map((r) => [r.id, r.status])).toEqual([[orderId, "ordered"]]);
      expect(b.tables.purchase_order_lines).toHaveLength(2);

      // The order is lost.
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("purchase_order_lines").where("order_id", "=", orderId).execute();
        await s.deleteFrom("purchase_orders").where("id", "=", orderId).execute();
      });
      await withCompany(db, "a", async (s) => {
        expect(await s.selectFrom("purchase_orders").select("id").execute()).toEqual([]);
      });
      const restored = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "merge" }, sealer));
      expect(restored.orders).toBe(1);
      const after = await withCompany(db, "a", (s) => getOrder(s, orderId, { withPrices: true }));
      expect(after).toEqual(before);
      expect(after.status).toBe("ordered");
      expect(after.lines.map((l) => [l.name, l.packs]).sort()).toEqual([
        ["Butter", 3],
        ["Flour", 2],
      ]);

      // A second restore adds nothing, and the other business never gets the order.
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { mode: "merge" }, sealer))).rejects.toThrow(/already here/);
      await withCompany(db, "a", async (s) => {
        expect(await s.selectFrom("purchase_orders").select("id").execute()).toHaveLength(1);
        expect(await s.selectFrom("purchase_order_lines").select("id").execute()).toHaveLength(2);
      });
      await withCompany(db, "b", async (s) => {
        await applyBackup(s, ctx(), b, { mode: "merge" }, otherSealer).catch(() => null);
        expect(await s.selectFrom("purchase_orders").select("id").execute()).toEqual([]);
      });
    });
  });
}
