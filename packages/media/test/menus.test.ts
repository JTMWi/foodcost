import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  getMenu,
  listMenus,
  listSchedules,
  logoId,
  logoPicture,
  removeLogo,
  removeMenu,
  removeSchedule,
  saveMenu,
  saveSchedule,
  setLogo,
  FONTS,
} from "../src/index.ts";

/* Built menus, schedules and the logo (ADR 0029, phase 6), on every database the tests run on. */
const png = (n = 1) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, n, ...new Array(40).fill(n)]);
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, ...new Array(40).fill(1)]);

for (const target of TARGETS) {
  describe(`built menus on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof target.open>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    beforeAll(async () => {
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
        await admin.kysely
          .insertInto("sites")
          .values({
            id: `main-${id}`,
            company_id: id,
            name: "main",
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
    }, 60_000);
    afterAll(async () => close());

    it("saves a menu with its look, lists it back, and changes only what is sent", async () => {
      const made = await a((s) => saveMenu(s, null, { name: " Lunch ", look: { style: "cards", theme: "dark", headingFont: "lora" } }));
      expect(made).toMatchObject({
        name: "Lunch",
        channel: "dine_in",
        categories: [],
        look: { style: "cards", theme: "dark", headingFont: "lora" },
      });
      const changed = await a((s) => saveMenu(s, made.id, { categories: ["Starters", "Starters", " Mains "], look: { brand: "#f5d38a" } }));
      expect(changed).toMatchObject({
        name: "Lunch",
        categories: ["Starters", "Mains"],
        look: { style: "cards", theme: "dark", headingFont: "lora", brand: "#f5d38a" },
      });
      expect((await a((s) => listMenus(s))).map((m) => m.name)).toEqual(["Lunch"]);
      expect(await a((s) => getMenu(s, made.id))).toEqual(changed);
    });

    it("refuses a nameless menu, an unreadable colour, an unknown font and another business's menu", async () => {
      await expect(a((s) => saveMenu(s, null, { name: "  " }))).rejects.toThrow(/name of 1 to 60/);
      await expect(a((s) => saveMenu(s, null, { name: "X", look: { brand: "#fafafa" } }))).rejects.toThrow(/hard to read/);
      await expect(a((s) => saveMenu(s, null, { name: "X", look: { bodyFont: "wingdings" } }))).rejects.toThrow(/from the list/);
      await expect(a((s) => saveMenu(s, null, { name: "X", channel: "drive_thru" }))).rejects.toThrow(/dine in, takeaway or delivery/);
      const mine = (await a((s) => listMenus(s)))[0]!;
      await expect(b((s) => saveMenu(s, mine.id, { name: "Stolen" }))).rejects.toThrow(/isn't here any more/);
      expect(await b((s) => listMenus(s))).toEqual([]);
    });

    it("keeps a schedule only for your own menus, and won't remove a menu a schedule uses", async () => {
      const lunch = (await a((s) => listMenus(s)))[0]!;
      const dinner = await a((s) => saveMenu(s, null, { name: "Dinner" }));
      const plan = await a((s) =>
        saveSchedule(s, null, {
          name: "Week",
          entries: [
            { menuId: lunch.id, days: ["mon", "tue"], windows: "11:30-14:30" },
            { menuId: dinner.id, days: ["mon", "tue"], windows: "18:00-23:00" },
          ],
          outside: { kind: "notice", notice: "Closed" },
        }),
      );
      expect((await a((s) => listSchedules(s)))[0]).toEqual(plan);
      await expect(
        a((s) => saveSchedule(s, null, { name: "Other", entries: [{ menuId: lunch.id, days: ["mon"], windows: "" }] })),
      ).resolves.toBeTruthy();
      await expect(
        b((s) => saveSchedule(s, null, { name: "Steal", entries: [{ menuId: lunch.id, days: ["mon"], windows: "" }] })),
      ).rejects.toThrow(/choose one of your menus/);
      await expect(a((s) => removeMenu(s, dinner.id))).rejects.toThrow(/still used by the schedule "Week"/);
      expect(await a((s) => removeSchedule(s, plan.id))).toBe(true);
      const others = await a((s) => listSchedules(s));
      for (const o of others) await a((s) => removeSchedule(s, o.id));
      expect(await a((s) => removeMenu(s, dinner.id))).toBe(true);
    });

    it("won't remove a menu a screen shows, and a schedule a screen follows", async () => {
      const lunch = (await a((s) => listMenus(s)))[0]!;
      await admin.kysely
        .insertInto("devices")
        .values({
          id: "tv-a",
          company_id: "a",
          site_id: "main-a",
          kind: "other",
          name: "Window TV",
          created_at: 1,
          last_seen_at: null,
          revoked_at: null,
          mode: "menu",
          config: JSON.stringify({ menuId: lunch.id }),
          queue_count: null,
          queue_oldest: null,
        })
        .execute();
      await expect(a((s) => removeMenu(s, lunch.id))).rejects.toThrow(/still used by the screen "Window TV"/);
      const plan = await a((s) => saveSchedule(s, null, { name: "Followed", entries: [{ menuId: lunch.id, days: ["mon"], windows: "" }] }));
      await admin.kysely
        .updateTable("devices")
        .set({ config: JSON.stringify({ scheduleId: plan.id }) })
        .where("id", "=", "tv-a")
        .execute();
      await expect(a((s) => removeSchedule(s, plan.id))).rejects.toThrow(/still used by the screen "Window TV"/);
      await admin.kysely.updateTable("devices").set({ revoked_at: 9 }).where("id", "=", "tv-a").execute();
      expect(await a((s) => removeSchedule(s, plan.id))).toBe(true);
      expect(await a((s) => removeMenu(s, lunch.id))).toBe(true);
    });

    it("keeps one logo, PNG or JPG up to 2 MB, and replaces it", async () => {
      expect(await a((s) => logoId(s))).toBeNull();
      const first = await a((s) => setLogo(s, png(), null));
      expect(await a((s) => logoId(s))).toBe(first);
      const second = await a((s) => setLogo(s, jpg, null));
      expect(second).not.toBe(first);
      expect(await a((s) => logoPicture(s))).toMatchObject({ mime: "image/jpeg" });
      // Another business has none.
      expect(await b((s) => logoPicture(s))).toBeNull();
      await expect(a((s) => setLogo(s, new TextEncoder().encode("<svg onload=alert(1)></svg>"), null))).rejects.toThrow(/PNG or JPG/);
      const big = new Uint8Array(2 * 1024 * 1024 + 1);
      big.set(png());
      await expect(a((s) => setLogo(s, big, null))).rejects.toThrow(/too large.*2 MB/);
      await a((s) => removeLogo(s));
      expect(await a((s) => logoId(s))).toBeNull();
    });
  });
}

describe("the fonts copied at build time", () => {
  it("has every family's files, a faces sheet and its open licence text", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    execFileSync(process.execPath, [join(root, "scripts", "copy-fonts.mjs")], { stdio: "pipe" });
    const out = join(root, "apps", "screen", "public", "fonts");
    for (const f of FONTS) {
      const dir = join(out, f.id);
      expect(readFileSync(join(dir, "LICENSE.txt"), "utf8"), f.id).toMatch(/SIL OPEN FONT LICENSE/i);
      const css = readFileSync(join(dir, "faces.css"), "utf8");
      expect(css, f.id).toContain(`font-family:"${f.name}"`);
      expect(css, f.id).toMatch(/font-weight:400/);
      const files = [...css.matchAll(/url\("\.\/([^"]+\.woff2)"\)/g)].map((m) => m[1]!);
      expect(files.length, f.id).toBeGreaterThanOrEqual(1);
      for (const file of files) expect(existsSync(join(dir, file)), `${f.id}/${file}`).toBe(true);
    }
  });
});
