import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { listServerCopies, listUpgradeCopies, writeServerCopy, writeUpgradeCopy } from "@foodcost/backup";
import { allOrNothing, connect, migrateTo, migrations, pendingMigrations, type Db } from "@foodcost/db";
import { UpgradeError, upgradeDatabase } from "../src/upgrade.ts";

/*
 * What the server does to the database when a new version starts: a copy first (SQLite, when there is data
 * and something to change), then the update, and a refusal that says what to do when either can't be done.
 */
const dir = mkdtempSync(join(tmpdir(), "fc-upgrade-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
/** A database file and a backup folder of its own. */
function fresh() {
  const home = join(dir, `case-${++n}`);
  const db = connect({ kind: "sqlite", path: join(dir, `case-${n}.db`) });
  const said: [string, unknown][] = [];
  const opts = { backupDir: home, withoutCopy: false, log: (m: string, d?: unknown) => void said.push([m, d]) };
  return { db, home, said, opts };
}
/** An install that stopped at 0017 and holds one business. */
async function older(db: Db) {
  await migrateTo(db, "0017-recipe-yield");
  await db.kysely
    .insertInto("companies")
    .values({ id: "c1", name: "Bistro", slug: "bistro", country: "BE", currency: "EUR", prices_include_tax: 1 } as never)
    .execute();
}
const serverFiles = (home: string) => (existsSync(join(home, "server")) ? readdirSync(join(home, "server")).sort() : []);
const real = migrations("sqlite");
/** A migration that adds a column and then fails. */
const broken = allOrNothing("sqlite", {
  "9999-extra": {
    async up(k) {
      await k.schema.alterTable("companies").addColumn("half_done", "text").execute();
      await k.insertInto("no_such_table").values({ a: 1 }).execute();
    },
  },
});

describe("updating the database at start", () => {
  it("makes no copy of a new, empty database", async () => {
    const { db, home, opts } = fresh();
    const done = await upgradeDatabase(db, opts);
    expect(done.copy).toBeNull();
    expect(done.applied).toEqual(Object.keys(real));
    expect(serverFiles(home)).toEqual([]);
    // And none when there is nothing to do.
    expect(await upgradeDatabase(db, opts)).toEqual({ applied: [], copy: null });
    expect(serverFiles(home)).toEqual([]);
    await db.close();
  });

  it("copies an older database before changing it: the copy opens, passes SQLite's check and is the old version", async () => {
    const { db, home, said, opts } = fresh();
    await older(db);
    const done = await upgradeDatabase(db, { ...opts, now: new Date(2026, 11, 11, 22, 5, 9) });
    expect(done.applied).toEqual([
      "0018-prep-stock",
      "0019-shifts-base",
      "0020-roster",
      "0021-checks",
      "0022-shift-form",
      "0023-tasks",
      "0024-recipe-tasks",
      "0025-recipe-task-parts",
      "0026-clock-and-timesheets",
      "0027-mail-outbox",
      "0028-swaps-and-calendar",
      "0029-company-roles",
      "0030-role-plan-reach",
      "0031-allergen-check",
      "0032-person-settings",
      "0033-food-lookups",
      "0034-screens",
      "0035-ingredient-packs",
      "0036-menu-display",
      "0037-production-plans",
      "0038-plan-person",
      "0039-staff-pins",
      "0040-allergen-proposal",
      "0041-vendor-lead-time",
      "0042-clock-rules",
      "0043-plan-shares",
      "0044-display-slides",
      "0045-built-menus",
      "0046-picture-menus",
      "0047-menu-layout-before",
      "0048-plan-task-parts",
      "0049-task-department",
      "0050-production-requests",
      "0051-order-group",
      "0052-unit-rules",
      "0053-dish-stations",
      "0054-vendor-conditions",
      "0055-kitchen-orders",
      "0056-supplier-papers",
      "0057-order-corrections",
      "0058-pin-lock-count",
      "0059-push",
      "0060-menu-fonts",
      "0061-order-deadline",
      "0062-serving-instructions",
      "0063-position-colour",
      "0064-announcements",
      "0065-books",
      "0066-bills",
      "0067-sales",
      "0068-bank",
      "0069-vat-returns",
      "0070-parked-orders",
      "0071-floor-plan",
      "0072-floor-shapes",
      "0073-floor-furniture",
      "0074-staff-managers",
      "0075-floor-kitchen",
      "0076-invitation-mail",
      "0077-role-plans-team",
      "0078-announcement-audience",
      "0079-floor-colours",
      "0080-floor-chairs",
      "0081-vendor-order-email",
      "0082-ingredient-yield",
      "0083-task-repeats",
      "0084-shelf-order",
      "0085-order-kind",
      "0086-quotes",
      "0087-quote-links",
      "0088-gift-cards",
      "0089-timed-prices",
      "0090-barcode-packs",
      "0091-quote-work",
      "0092-quote-invoices",
      "0093-price-requests",
      "0094-loyalty",
      "0095-price-request-answers",
      "0096-price-request-use",
      "0097-online-orders",
      "0098-invitation-people",
      "0099-till-registered",
      "0100-loyalty-birthday",
      "0101-loyalty-confirm",
      "0102-quote-terms",
      "0103-loyalty-optin",
      "0104-menu-groups",
      "0105-loyalty-mailings",
      "0106-rental-items",
      "0107-bar-units",
      "0108-menu-group-target",
      "0109-open-containers",
      "0110-rental-bookings",
      "0111-rental-handover",
      "0112-rental-invoice",
      "0113-menu-dish-ids",
      "0114-cookbooks",
      "0115-menu-daily-limit",
      "0116-meal-plan",
      "0117-meal-plan-made",
      "0118-shopping-lists",
      "0119-partners",
      "0120-partner-tokens",
      "0121-wait-board",
      "0122-food-safety",
    ]);
    expect(done.copy).toBe(join(home, "server", "foodcost-before-upgrade-20261211-220509.db"));
    expect(serverFiles(home)).toEqual(["foodcost-before-upgrade-20261211-220509.db"]);
    expect(statSync(done.copy!).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, "server")).mode & 0o077).toBe(0);
    expect(said).toContainEqual([
      "upgrade copy",
      {
        file: done.copy,
        steps: [
          "0018-prep-stock",
          "0019-shifts-base",
          "0020-roster",
          "0021-checks",
          "0022-shift-form",
          "0023-tasks",
          "0024-recipe-tasks",
          "0025-recipe-task-parts",
          "0026-clock-and-timesheets",
          "0027-mail-outbox",
          "0028-swaps-and-calendar",
          "0029-company-roles",
          "0030-role-plan-reach",
          "0031-allergen-check",
          "0032-person-settings",
          "0033-food-lookups",
          "0034-screens",
          "0035-ingredient-packs",
          "0036-menu-display",
          "0037-production-plans",
          "0038-plan-person",
          "0039-staff-pins",
          "0040-allergen-proposal",
          "0041-vendor-lead-time",
          "0042-clock-rules",
          "0043-plan-shares",
          "0044-display-slides",
          "0045-built-menus",
          "0046-picture-menus",
          "0047-menu-layout-before",
          "0048-plan-task-parts",
          "0049-task-department",
          "0050-production-requests",
          "0051-order-group",
          "0052-unit-rules",
          "0053-dish-stations",
          "0054-vendor-conditions",
          "0055-kitchen-orders",
          "0056-supplier-papers",
          "0057-order-corrections",
          "0058-pin-lock-count",
          "0059-push",
          "0060-menu-fonts",
          "0061-order-deadline",
          "0062-serving-instructions",
          "0063-position-colour",
          "0064-announcements",
          "0065-books",
          "0066-bills",
          "0067-sales",
          "0068-bank",
          "0069-vat-returns",
          "0070-parked-orders",
          "0071-floor-plan",
          "0072-floor-shapes",
          "0073-floor-furniture",
          "0074-staff-managers",
          "0075-floor-kitchen",
          "0076-invitation-mail",
          "0077-role-plans-team",
          "0078-announcement-audience",
          "0079-floor-colours",
          "0080-floor-chairs",
          "0081-vendor-order-email",
          "0082-ingredient-yield",
          "0083-task-repeats",
          "0084-shelf-order",
          "0085-order-kind",
          "0086-quotes",
          "0087-quote-links",
          "0088-gift-cards",
          "0089-timed-prices",
          "0090-barcode-packs",
          "0091-quote-work",
          "0092-quote-invoices",
          "0093-price-requests",
          "0094-loyalty",
          "0095-price-request-answers",
          "0096-price-request-use",
          "0097-online-orders",
          "0098-invitation-people",
          "0099-till-registered",
          "0100-loyalty-birthday",
          "0101-loyalty-confirm",
          "0102-quote-terms",
          "0103-loyalty-optin",
          "0104-menu-groups",
          "0105-loyalty-mailings",
          "0106-rental-items",
          "0107-bar-units",
          "0108-menu-group-target",
          "0109-open-containers",
          "0110-rental-bookings",
          "0111-rental-handover",
          "0112-rental-invoice",
          "0113-menu-dish-ids",
          "0114-cookbooks",
          "0115-menu-daily-limit",
          "0116-meal-plan",
          "0117-meal-plan-made",
          "0118-shopping-lists",
          "0119-partners",
          "0120-partner-tokens",
          "0121-wait-board",
          "0122-food-safety",
        ],
      },
    ]);

    const copy = new DatabaseSync(done.copy!, { readOnly: true });
    try {
      expect(copy.prepare("pragma quick_check").all()).toEqual([{ quick_check: "ok" }]);
      const applied = (copy.prepare("select name from kysely_migration order by name").all() as { name: string }[]).map((r) => r.name);
      expect(applied).toEqual(Object.keys(real).slice(0, 17));
      expect(copy.prepare("select name from companies").all()).toEqual([{ name: "Bistro" }]);
    } finally {
      copy.close();
    }
    // The live database moved on and kept its data.
    expect((await pendingMigrations(db)).pending).toEqual([]);
    expect(await db.kysely.selectFrom("companies").select("name").execute()).toEqual([{ name: "Bistro" }]);
    await db.close();
  });

  it("keeps the newest three upgrade copies, apart from the nightly copies and their pruning", async () => {
    const { db, home } = fresh();
    await older(db);
    await writeServerCopy(db, home, 5, new Date(2026, 0, 1, 2, 30, 0));
    await writeServerCopy(db, home, 5, new Date(2026, 0, 2, 2, 30, 0));
    for (const day of [3, 4, 5]) await writeUpgradeCopy(db, home, new Date(2026, 0, day, 9, 0, 0));
    expect(serverFiles(home)).toHaveLength(5);

    await writeUpgradeCopy(db, home, new Date(2026, 0, 6, 9, 0, 0));
    expect(listUpgradeCopies(home).map((c) => c.name)).toEqual([
      "foodcost-before-upgrade-20260106-090000.db",
      "foodcost-before-upgrade-20260105-090000.db",
      "foodcost-before-upgrade-20260104-090000.db",
    ]);
    expect(listServerCopies(home).map((c) => c.name)).toEqual(["foodcost-server-20260102-023000.db", "foodcost-server-20260101-023000.db"]);

    // The nightly copy keeps one of its own and leaves the upgrade copies alone.
    await writeServerCopy(db, home, 1, new Date(2026, 0, 7, 2, 30, 0));
    expect(serverFiles(home)).toEqual([
      "foodcost-before-upgrade-20260104-090000.db",
      "foodcost-before-upgrade-20260105-090000.db",
      "foodcost-before-upgrade-20260106-090000.db",
      "foodcost-server-20260107-023000.db",
    ]);
    await db.close();
  });

  it("does not update when the copy can't be written, and says why, where, and how to go on without one", async () => {
    const { db, home, said, opts } = fresh();
    await older(db);
    // The backup folder can't be made: something that is not a folder has its name.
    writeFileSync(home, "in the way");
    const refused = await upgradeDatabase(db, opts).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(UpgradeError);
    const message = (refused as Error).message;
    expect(message).toContain("105 steps");
    expect(message).toContain(join(home, "server"));
    expect(message).toMatch(/ENOTDIR|EEXIST|not a directory/);
    expect(message).toContain("Nothing was changed");
    expect(message).toContain("UPGRADE_WITHOUT_COPY=1");
    // No migration ran.
    expect((await pendingMigrations(db)).pending).toEqual([
      "0018-prep-stock",
      "0019-shifts-base",
      "0020-roster",
      "0021-checks",
      "0022-shift-form",
      "0023-tasks",
      "0024-recipe-tasks",
      "0025-recipe-task-parts",
      "0026-clock-and-timesheets",
      "0027-mail-outbox",
      "0028-swaps-and-calendar",
      "0029-company-roles",
      "0030-role-plan-reach",
      "0031-allergen-check",
      "0032-person-settings",
      "0033-food-lookups",
      "0034-screens",
      "0035-ingredient-packs",
      "0036-menu-display",
      "0037-production-plans",
      "0038-plan-person",
      "0039-staff-pins",
      "0040-allergen-proposal",
      "0041-vendor-lead-time",
      "0042-clock-rules",
      "0043-plan-shares",
      "0044-display-slides",
      "0045-built-menus",
      "0046-picture-menus",
      "0047-menu-layout-before",
      "0048-plan-task-parts",
      "0049-task-department",
      "0050-production-requests",
      "0051-order-group",
      "0052-unit-rules",
      "0053-dish-stations",
      "0054-vendor-conditions",
      "0055-kitchen-orders",
      "0056-supplier-papers",
      "0057-order-corrections",
      "0058-pin-lock-count",
      "0059-push",
      "0060-menu-fonts",
      "0061-order-deadline",
      "0062-serving-instructions",
      "0063-position-colour",
      "0064-announcements",
      "0065-books",
      "0066-bills",
      "0067-sales",
      "0068-bank",
      "0069-vat-returns",
      "0070-parked-orders",
      "0071-floor-plan",
      "0072-floor-shapes",
      "0073-floor-furniture",
      "0074-staff-managers",
      "0075-floor-kitchen",
      "0076-invitation-mail",
      "0077-role-plans-team",
      "0078-announcement-audience",
      "0079-floor-colours",
      "0080-floor-chairs",
      "0081-vendor-order-email",
      "0082-ingredient-yield",
      "0083-task-repeats",
      "0084-shelf-order",
      "0085-order-kind",
      "0086-quotes",
      "0087-quote-links",
      "0088-gift-cards",
      "0089-timed-prices",
      "0090-barcode-packs",
      "0091-quote-work",
      "0092-quote-invoices",
      "0093-price-requests",
      "0094-loyalty",
      "0095-price-request-answers",
      "0096-price-request-use",
      "0097-online-orders",
      "0098-invitation-people",
      "0099-till-registered",
      "0100-loyalty-birthday",
      "0101-loyalty-confirm",
      "0102-quote-terms",
      "0103-loyalty-optin",
      "0104-menu-groups",
      "0105-loyalty-mailings",
      "0106-rental-items",
      "0107-bar-units",
      "0108-menu-group-target",
      "0109-open-containers",
      "0110-rental-bookings",
      "0111-rental-handover",
      "0112-rental-invoice",
      "0113-menu-dish-ids",
      "0114-cookbooks",
      "0115-menu-daily-limit",
      "0116-meal-plan",
      "0117-meal-plan-made",
      "0118-shopping-lists",
      "0119-partners",
      "0120-partner-tokens",
      "0121-wait-board",
      "0122-food-safety",
    ]);

    // With the override it goes on, and says in the log that there is no copy.
    const done = await upgradeDatabase(db, { ...opts, withoutCopy: true });
    expect(done).toEqual({
      applied: [
        "0018-prep-stock",
        "0019-shifts-base",
        "0020-roster",
        "0021-checks",
        "0022-shift-form",
        "0023-tasks",
        "0024-recipe-tasks",
        "0025-recipe-task-parts",
        "0026-clock-and-timesheets",
        "0027-mail-outbox",
        "0028-swaps-and-calendar",
        "0029-company-roles",
        "0030-role-plan-reach",
        "0031-allergen-check",
        "0032-person-settings",
        "0033-food-lookups",
        "0034-screens",
        "0035-ingredient-packs",
        "0036-menu-display",
        "0037-production-plans",
        "0038-plan-person",
        "0039-staff-pins",
        "0040-allergen-proposal",
        "0041-vendor-lead-time",
        "0042-clock-rules",
        "0043-plan-shares",
        "0044-display-slides",
        "0045-built-menus",
        "0046-picture-menus",
        "0047-menu-layout-before",
        "0048-plan-task-parts",
        "0049-task-department",
        "0050-production-requests",
        "0051-order-group",
        "0052-unit-rules",
        "0053-dish-stations",
        "0054-vendor-conditions",
        "0055-kitchen-orders",
        "0056-supplier-papers",
        "0057-order-corrections",
        "0058-pin-lock-count",
        "0059-push",
        "0060-menu-fonts",
        "0061-order-deadline",
        "0062-serving-instructions",
        "0063-position-colour",
        "0064-announcements",
        "0065-books",
        "0066-bills",
        "0067-sales",
        "0068-bank",
        "0069-vat-returns",
        "0070-parked-orders",
        "0071-floor-plan",
        "0072-floor-shapes",
        "0073-floor-furniture",
        "0074-staff-managers",
        "0075-floor-kitchen",
        "0076-invitation-mail",
        "0077-role-plans-team",
        "0078-announcement-audience",
        "0079-floor-colours",
        "0080-floor-chairs",
        "0081-vendor-order-email",
        "0082-ingredient-yield",
        "0083-task-repeats",
        "0084-shelf-order",
        "0085-order-kind",
        "0086-quotes",
        "0087-quote-links",
        "0088-gift-cards",
        "0089-timed-prices",
        "0090-barcode-packs",
        "0091-quote-work",
        "0092-quote-invoices",
        "0093-price-requests",
        "0094-loyalty",
        "0095-price-request-answers",
        "0096-price-request-use",
        "0097-online-orders",
        "0098-invitation-people",
        "0099-till-registered",
        "0100-loyalty-birthday",
        "0101-loyalty-confirm",
        "0102-quote-terms",
        "0103-loyalty-optin",
        "0104-menu-groups",
        "0105-loyalty-mailings",
        "0106-rental-items",
        "0107-bar-units",
        "0108-menu-group-target",
        "0109-open-containers",
        "0110-rental-bookings",
        "0111-rental-handover",
        "0112-rental-invoice",
        "0113-menu-dish-ids",
        "0114-cookbooks",
        "0115-menu-daily-limit",
        "0116-meal-plan",
        "0117-meal-plan-made",
        "0118-shopping-lists",
        "0119-partners",
        "0120-partner-tokens",
        "0121-wait-board",
        "0122-food-safety",
      ],
      copy: null,
    });
    expect(said.find(([m]) => m === "warning")?.[1]).toContain("UPGRADE_WITHOUT_COPY");
    await db.close();
  });

  it("names the step that failed, says nothing of it was kept, and where the copy is", async () => {
    const { db, home, opts } = fresh();
    await older(db);
    await upgradeDatabase(db, opts);
    const set = { ...real, ...broken };
    const refused = await upgradeDatabase(db, { ...opts, migrations: set, now: new Date(2026, 11, 12, 8, 0, 0) }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(UpgradeError);
    const message = (refused as Error).message;
    const copy = join(home, "server", "foodcost-before-upgrade-20261212-080000.db");
    expect(message).toContain('"9999-extra"');
    expect(message).toContain("no_such_table");
    expect(message).toContain("Nothing of that step was kept");
    expect(message).toContain(copy);
    expect(existsSync(copy)).toBe(true);
    const cols = (await db.kysely.introspection.getTables()).find((t) => t.name === "companies")!.columns.map((c) => c.name);
    expect(cols).not.toContain("half_done");
    await db.close();
  });

  it("refuses a database that a newer version has used, in words, and changes nothing", async () => {
    const { db, home, opts } = fresh();
    await upgradeDatabase(db, opts);
    const earlier = { ...real };
    delete earlier["0019-shifts-base"];
    const refused = await upgradeDatabase(db, { ...opts, migrations: earlier }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(UpgradeError);
    expect((refused as Error).message).toContain("newer version");
    expect((refused as Error).message).toContain('"0019-shifts-base"');
    expect((refused as Error).message).not.toContain("corrupted");
    expect(serverFiles(home)).toEqual([]);
    await db.close();
  });
});
