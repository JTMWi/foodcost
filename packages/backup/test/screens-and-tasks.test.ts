import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, saveImage, saveMenuItem, saveRecipe } from "@foodcost/kitchen";
import { readZip, writeZip } from "@foodcost/importer";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup, type Bundle } from "../src/index.ts";

/*
 * What a business made for its screens and tasks travels in the backup file: menus on screens, schedules, the screens with their
 * pictures, the logo, the pictures of tasks, and planned production. Rows are written as the app writes them; ids are checked by hand.
 */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const png = (fill: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(fill)]);
const VIDEO = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, ...new Array(40).fill(1)]);
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `s${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });
const box = (id: string, itemId: string) => ({ id, kind: "price", itemId, text: "", x: 0.1, y: 0.1, w: 0.2, h: 0.1, size: 0.05 });

for (const target of TARGETS) {
  describe(`screens, menus and tasks in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const site = (c: string, id: string, name: string) =>
      admin.kysely
        .insertInto("sites")
        .values({
          id,
          company_id: c,
          name,
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          clock_rules: null,
          archived_at: null,
          created_at: 1,
        })
        .execute();
    const dish = async (s: CompanyScope) => {
      const flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 3000, qty: 25, unit: "kg" } });
      const recipe = await saveRecipe(s, ctx(), { name: "Pizza", servings: 1, lines: [{ ingredientId: flour, qty: 200, unit: "g" }] });
      const item = await saveMenuItem(s, ctx(), {
        name: "Pizza margherita",
        prices: [{ channel: "dine_in", priceCents: 1200, vatPercent: 12 }],
        components: [{ recipeId: recipe, qty: 1 }],
      });
      return { recipe, item };
    };
    const screen = (s: CompanyScope, id: string, over: Record<string, unknown>) =>
      s
        .insertInto("devices", {
          id,
          site_id: "site-a",
          kind: "other",
          name: id,
          created_at: 5,
          last_seen_at: 777,
          revoked_at: null,
          mode: "menu",
          config: null,
          queue_count: 3,
          queue_oldest: 700,
          ...over,
        } as never)
        .execute();

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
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
        await site(c, `site-${c}`, "Main");
      }
      await site("a", "site-a2", "Annex");
      await withCompany(db, "a", async (s) => {
        const made = await dish(s);
        ids.recipe = made.recipe;
        ids.dish = made.item;
        ids.art = await saveImage(s, png(1), { userId: "u1" });
        ids.slidePicture = await saveImage(s, png(2), { userId: "u1" });
        ids.logo = await saveImage(s, png(3), { userId: "u1" });
        ids.closed = await saveImage(s, png(4), { userId: "u1" });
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
            layout: JSON.stringify({ bars: "#000000", boxes: [box("b1", ids.dish)] }),
            layout_before: JSON.stringify({ bars: "#000000", boxes: [] }),
            created_at: 2,
            updated_at: 2,
          })
          .execute();
        await s
          .insertInto("menu_schedules", {
            id: "schedule-1",
            name: "Week",
            entries: JSON.stringify([{ menuId: "menu-1", days: [1, 2], windows: "11:00-14:00" }]),
            outside: JSON.stringify({
              kind: "picture",
              notice: "",
              menuId: "menu-1",
              picture: { imageId: ids.closed, width: 8, height: 8 },
            }),
            created_at: 3,
            updated_at: 3,
          })
          .execute();
        await screen(s, "tv-menu", { config: JSON.stringify({ channel: "dine_in", menuId: null, scheduleId: "schedule-1", menuIds: [] }) });
        await screen(s, "tv-pictures", { mode: "pictures", config: "{}" });
        await screen(s, "tv-removed", { revoked_at: 900 });
        await screen(s, "till-hub", { kind: "pos", mode: null });
        await s
          .insertInto("display_slides", {
            id: "slide-1",
            device_id: "tv-pictures",
            image_id: ids.slidePicture,
            seconds: 12,
            fit: "whole",
            show_from: null,
            show_until: "2027-01-31",
            sort: 1,
            created_at: 6,
          })
          .execute();
        await s.insertInto("company_settings", { key: "menus.logo", value: ids.logo, updated_at: 1 }).execute();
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
        for (const [id, mime, data] of [
          ["media-picture", "image/png", png(5)],
          ["media-video", "video/mp4", VIDEO],
        ] as const)
          await s.insertInto("task_media", { id, task_id: "task-1", name: id, mime, size: data.length, data, created_at: 8 }).execute();
        await s
          .insertInto("production_plans", {
            id: "plan-1",
            recipe_id: ids.recipe,
            site_id: "site-a",
            day: "2026-12-20",
            servings: 40,
            status: "open",
            note: "For the weekend",
            created_at: 9,
            created_by: "u1",
            closed_at: null,
            staff_id: null,
            assignment_id: null,
            task_parts: JSON.stringify([{ from: 0, to: 0, staffId: "nobody", day: "2026-12-20", start: null, assignmentId: "nothing" }]),
          })
          .execute();
        await s
          .insertInto("production_plan_shares", {
            id: "share-1",
            plan_id: "plan-1",
            site_id: "site-a2",
            servings: 10,
            sent_at: null,
            sent_by: null,
            created_at: 9,
          })
          .execute();
      });
      for (const device of ["tv-menu", "tv-pictures", "till-hub"])
        await admin.kysely
          .insertInto("device_tokens")
          .values({ token_hash: `hash-${device}`, prefix: "fcd_x", company_id: "a", device_id: device, created_at: 5, revoked_at: null })
          .execute();
    }, 60_000);
    afterAll(async () => {
      await close?.();
    });

    const fileOf = async (c: string) => encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c))), "");
    const backupOf = async (c: string): Promise<Bundle> => decodeBackup(await fileOf(c), []);
    const rows = (c: string, table: string) =>
      withCompany(db, c, (s) =>
        (s as unknown as { selectFrom(t: string): { selectAll(): { execute(): Promise<Record<string, unknown>[]> } } })
          .selectFrom(table)
          .selectAll()
          .execute(),
      );
    const tokens = () => admin.kysely.selectFrom("device_tokens").select(["device_id", "revoked_at"]).orderBy("device_id").execute();

    it("puts menus, schedules, screens, slides, the logo and task pictures in the file, and no till, token or video", async () => {
      const bytes = await fileOf("a");
      const b = await decodeBackup(bytes, []);
      expect(b.tables.menus.map((r) => r.name)).toEqual(["Lunch board"]);
      expect(b.tables.menu_schedules.map((r) => r.name)).toEqual(["Week"]);
      // The two screens that are paired: not the removed one, not the till hub.
      expect(b.tables.devices.map((r) => r.id).sort()).toEqual(["tv-menu", "tv-pictures"]);
      expect(Object.keys(b.tables.devices[0]!).sort()).toEqual(["config", "created_at", "id", "kind", "mode", "name", "site_id"]);
      expect(b.tables.display_slides.map((r) => r.id)).toEqual(["slide-1"]);
      expect(b.tables.company_settings.map((r) => r.key)).toContain("menus.logo");
      expect(b.tables.task_media.map((r) => r.id)).toEqual(["media-picture"]);
      expect([...b.media.keys()]).toEqual(["media-picture"]);
      expect(b.media.get("media-picture")!.equals(Buffer.from(png(5)))).toBe(true);
      expect(b.absent).toEqual([]);
      const entries = readZip(bytes, { maxEntry: 1 << 24, maxTotal: 1 << 26 });
      expect(entries.map((e) => e.name).filter((x) => x.startsWith("task-media/"))).toEqual(["task-media/media-picture"]);
      const json = entries.find((e) => e.name === "backup.json")!.data.toString("utf8");
      expect(json).not.toMatch(/token|hash-tv|last_seen_at|revoked_at|queue_count/);
      // Nothing differs from what is here.
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {}, notes: [] });
    });

    it("brings back what was deleted: a screen comes back listed and without a token", async () => {
      const b = await backupOf("a");
      await withCompany(db, "a", async (s) => {
        await s.deleteFrom("display_slides").execute();
        await s.deleteFrom("devices").where("id", "=", "tv-pictures").execute();
        await s.deleteFrom("menu_schedules").execute();
        await s.deleteFrom("menus").execute();
        await s.deleteFrom("company_settings").where("key", "=", "menus.logo").execute();
        await s.deleteFrom("task_media").where("id", "=", "media-picture").execute();
        await s.deleteFrom("production_plan_shares").execute();
        await s.deleteFrom("production_plans").execute();
        await s.deleteFrom("images").where("id", "in", [ids.art!, ids.slidePicture!, ids.logo!, ids.closed!]).execute();
      });
      await admin.kysely.deleteFrom("device_tokens").where("device_id", "=", "tv-pictures").execute();
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a.onlyBackup).toEqual({ screenMenu: 1, schedule: 1, screen: 1, setting: 1 });
      expect(a.newPictures).toBe(4);
      expect(a.notes.join(" ")).toMatch(/listed as not paired/);

      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer));
      expect(done.added).toEqual({ screenMenu: 1, schedule: 1, screen: 1, setting: 1 });
      // Four pictures of screens and menus, and the one of the task.
      expect(done.pictures).toBe(5);
      expect(done.plans).toBe(1);

      const menu = (await rows("a", "menus"))[0]!;
      expect(menu).toMatchObject({ id: "menu-1", image_id: ids.art, picture_w: 1920, kind: "picture" });
      expect(JSON.parse(String(menu.layout)).boxes[0].itemId).toBe(ids.dish);
      const schedule = (await rows("a", "menu_schedules"))[0]!;
      expect(JSON.parse(String(schedule.entries))).toEqual([{ menuId: "menu-1", days: [1, 2], windows: "11:00-14:00" }]);
      expect(JSON.parse(String(schedule.outside)).picture.imageId).toBe(ids.closed);
      const tv = (await rows("a", "devices")).find((r) => r.id === "tv-pictures")!;
      expect(tv).toMatchObject({
        kind: "other",
        mode: "pictures",
        site_id: "site-a",
        revoked_at: null,
        last_seen_at: null,
        queue_count: null,
      });
      expect(await rows("a", "display_slides")).toMatchObject([{ id: "slide-1", device_id: "tv-pictures", image_id: ids.slidePicture }]);
      // No token was made for it: it shows nothing until a screen is paired onto it.
      expect((await tokens()).map((t) => t.device_id)).toEqual(["till-hub", "tv-menu"]);
      expect((await rows("a", "company_settings")).find((r) => r.key === "menus.logo")!.value).toBe(ids.logo);

      const media = await rows("a", "task_media");
      expect(media.map((r) => [r.id, r.mime]).sort()).toEqual([
        ["media-picture", "image/png"],
        ["media-video", "video/mp4"],
      ]);
      const plan = (await rows("a", "production_plans"))[0]!;
      expect(plan).toMatchObject({ id: "plan-1", recipe_id: ids.recipe, site_id: "site-a", day: "2026-12-20", status: "open" });
      expect(Number(plan.servings)).toBe(40);
      // The person and the task its part named are not here: the part comes back given to nobody.
      expect(JSON.parse(String(plan.task_parts))).toEqual([
        { from: 0, to: 0, staffId: null, day: "2026-12-20", start: null, assignmentId: null },
      ]);
      expect(await rows("a", "production_plan_shares")).toMatchObject([{ id: "share-1", plan_id: "plan-1", site_id: "site-a2" }]);

      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
    });

    it("offers the backup's version of a changed menu and of a removed screen, and keeps a paired screen paired", async () => {
      const b = await backupOf("a");
      await withCompany(db, "a", async (s) => {
        await s.updateTable("menus").set({ name: "Lunch", layout: '{"boxes":[]}' }).where("id", "=", "menu-1").execute();
        await s.updateTable("devices").set({ revoked_at: 950 }).where("id", "=", "tv-menu").execute();
        await s.updateTable("display_slides").set({ seconds: 30 }).where("id", "=", "slide-1").execute();
      });
      const a = await withCompany(db, "a", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a.conflicts.map((c) => [c.kind, c.name]).sort()).toEqual([
        ["screen", "tv-menu"],
        ["screen", "tv-pictures"],
        ["screenMenu", "Lunch board"],
      ]);
      expect(a.conflicts.find((c) => c.name === "tv-pictures")!.diff).toBe("pictures differ");
      // Kept as it is here unless chosen.
      const kept = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { choices: { "screenMenu:menu-1": "backup" } }, sealer));
      expect(kept).toMatchObject({ replaced: { screenMenu: 1 }, kept: 2 });
      expect((await rows("a", "menus"))[0]).toMatchObject({ name: "Lunch board" });
      expect((await rows("a", "devices")).find((r) => r.id === "tv-menu")!.revoked_at).not.toBeNull();

      await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      const devices = await rows("a", "devices");
      // Back on the list; what it was doing when it was removed is not touched.
      expect(devices.find((r) => r.id === "tv-menu")).toMatchObject({ revoked_at: null });
      expect(Number(devices.find((r) => r.id === "tv-menu")!.last_seen_at)).toBe(777);
      // The removed screen the backup does not have, and the till hub, are left alone.
      expect(Number(devices.find((r) => r.id === "tv-removed")!.revoked_at)).toBe(900);
      expect(devices.find((r) => r.id === "till-hub")).toMatchObject({ kind: "pos" });
      expect((await rows("a", "display_slides")).map((r) => Number(r.seconds))).toEqual([12]);
      expect((await tokens()).map((t) => t.device_id)).toEqual(["till-hub", "tv-menu"]);
    });

    it("rewrites every id for another business, and leaves out what points nowhere", async () => {
      const b = await backupOf("a");
      // A hand-changed file: a box for a dish nobody has, a schedule line for a menu nobody has, a till hub, a slide without a picture.
      const menu = b.tables.menus[0]!;
      menu.layout = JSON.stringify({ bars: "#000000", boxes: [box("b1", ids.dish!), box("b2", "no-such-dish")] });
      const schedule = b.tables.menu_schedules[0]!;
      schedule.entries = JSON.stringify([
        { menuId: "menu-1", days: [1, 2], windows: "11:00-14:00" },
        { menuId: "someone-elses-menu", days: [3], windows: "11:00-14:00" },
      ]);
      b.tables.devices.push({ id: "till-hub", site_id: "site-a", kind: "pos", name: "Till", created_at: 1, mode: null, config: null });
      b.tables.display_slides.push({ ...b.tables.display_slides[0]!, id: "slide-2", image_id: "no-such-picture" });

      const theirDish = await withCompany(db, "b", async (s) => (await dish(s)).item);
      const a = await withCompany(db, "b", (s) => analyseBackup(s, b, sealer, { pricesIncludeTax: true }));
      expect(a.info.sameBusiness).toBe(false);
      expect(a.notes.join(" ")).toMatch(/1 line of the schedule “Week” names a menu that did not come along/);
      const done = await withCompany(db, "b", (s) => applyBackup(s, ctx(), b, { defaultChoice: "backup" }, sealer));
      expect(done.added).toMatchObject({ screenMenu: 1, schedule: 1, screen: 2 });
      expect(done.plans).toBe(0);
      expect(done.skipped.join(" ")).toMatch(/1 part of “tv-pictures” were left out|schedule “Week”/);

      const pictures = await rows("b", "images");
      const menuHere = (await rows("b", "menus"))[0]!;
      expect(menuHere.id).not.toBe("menu-1");
      expect(pictures.map((r) => r.id)).toContain(menuHere.image_id);
      expect(menuHere.image_id).not.toBe(ids.art);
      // The box follows the dish with the same name here; the other names no dish.
      expect(JSON.parse(String(menuHere.layout)).boxes.map((x: { itemId: string }) => x.itemId)).toEqual([theirDish, "gone"]);
      const scheduleHere = (await rows("b", "menu_schedules"))[0]!;
      expect(JSON.parse(String(scheduleHere.entries))).toEqual([{ menuId: menuHere.id, days: [1, 2], windows: "11:00-14:00" }]);
      const outside = JSON.parse(String(scheduleHere.outside));
      expect(outside.menuId).toBe(menuHere.id);
      expect(pictures.map((r) => r.id)).toContain(outside.picture.imageId);

      const devices = await rows("b", "devices");
      expect(devices.map((r) => [r.name, r.kind, r.site_id]).sort()).toEqual([
        ["tv-menu", "other", "site-b"],
        ["tv-pictures", "other", "site-b"],
      ]);
      expect(devices.some((r) => r.id === "tv-menu" || r.id === "till-hub")).toBe(false);
      expect(JSON.parse(String(devices.find((r) => r.name === "tv-menu")!.config)).scheduleId).toBe(scheduleHere.id);
      const slides = await rows("b", "display_slides");
      expect(slides).toHaveLength(1);
      expect(slides[0]!.device_id).toBe(devices.find((r) => r.name === "tv-pictures")!.id);
      expect(pictures.map((r) => r.id)).toContain(slides[0]!.image_id);
      expect((await tokens()).some((t) => devices.some((d) => d.id === t.device_id))).toBe(false);
      // Records of the other business stay there.
      expect(await rows("b", "tasks")).toEqual([]);
      expect(await rows("b", "task_media")).toEqual([]);
      expect(await rows("b", "production_plans")).toEqual([]);
      const logo = (await rows("b", "company_settings")).find((r) => r.key === "menus.logo")!;
      expect(pictures.map((r) => r.id)).toContain(logo.value);
    });

    it("does not remove menus, schedules or the logo when a file from before they were in backups replaces everything", async () => {
      await withCompany(db, "a", (s) => createIngredient(s, ctx(), { name: "Salt" }));
      const entries = readZip(await fileOf("a"), { maxEntry: 1 << 24, maxTotal: 1 << 26 });
      const json = JSON.parse(entries.find((e) => e.name === "backup.json")!.data.toString("utf8")) as {
        tables: Record<string, Record<string, unknown>[]>;
      };
      for (const t of ["menus", "menu_schedules", "devices", "display_slides", "task_media"]) delete json.tables[t];
      json.tables.company_settings = json.tables.company_settings!.filter((r) => r.key !== "menus.logo");
      json.tables.ingredients = json.tables.ingredients!.filter((r) => r.name !== "Salt");
      const old = await decodeBackup(
        writeZip(
          entries.map((e) => (e.name === "backup.json" ? { name: e.name, data: Buffer.from(JSON.stringify(json)) } : e)),
          new Date(1),
        ),
        [],
      );
      expect(old.absent).toEqual(["menus", "menu_schedules", "devices", "display_slides", "task_media"]);
      const a = await withCompany(db, "a", (s) => analyseBackup(s, old, sealer, { pricesIncludeTax: true }));
      expect(a.onlyHere).toEqual({ ingredient: 1 });
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), old, { mode: "replace" }, sealer));
      expect(done.removed).toEqual({ ingredient: 1 });
      expect((await rows("a", "menus")).map((r) => r.id)).toEqual(["menu-1"]);
      expect((await rows("a", "menu_schedules")).map((r) => r.id)).toEqual(["schedule-1"]);
      expect((await rows("a", "company_settings")).some((r) => r.key === "menus.logo")).toBe(true);
      expect((await rows("a", "devices")).filter((r) => r.revoked_at == null).length).toBe(3);
    });
  });
}
