import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import {
  allOrNothing,
  connect,
  migrateTo,
  migrateToLatest,
  MigrationFailedError,
  migrations,
  NewerDatabaseError,
  pendingMigrations,
  type Db,
} from "../src/index.ts";
import { TARGETS } from "../src/testing.ts";
import { UNIT_NAMES } from "../src/units.ts";

// The typed schema is the newest one; these tests write to older shapes of it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- an older schema has no type
const any = (db: Db) => db.kysely as Kysely<any>;
const columns = async (db: Db, table: string) =>
  (await db.kysely.introspection.getTables()).find((t) => t.name === table)!.columns.map((c) => c.name);

/** Adds a column, then fails: the shape of a migration that breaks half-way. */
const broken: Migration = {
  async up(db) {
    await db.schema.alterTable("companies").addColumn("half_done", "text").execute();
    await sql`insert into no_such_table values (1)`.execute(db);
  },
};
const corrected: Migration = {
  async up(db) {
    await db.schema.alterTable("companies").addColumn("half_done", "text").execute();
    await db.schema.alterTable("companies").addColumn("second_half", "text").execute();
  },
};

describe("pendingMigrations", () => {
  it("says an empty database is new, and changes nothing in it", async () => {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    const state = await pendingMigrations(db);
    expect(state.isNew).toBe(true);
    expect(state.pending).toEqual(Object.keys(migrations("sqlite")));
    expect(state.unknown).toEqual([]);
    expect(await db.kysely.introspection.getTables({ withInternalKyselyTables: true })).toEqual([]);
    await db.close();
  });

  it("keeps shifts and templates through 0022: the end is shown, the shift is open to requests, the template is a week", async () => {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    await migrateTo(db, "0021-checks");
    const raw = any(db);
    const at = 1_765_000_000_000;
    await raw
      .insertInto("companies")
      .values({ id: "up", name: "Upgrade", slug: "up", country: "BE", currency: "EUR", prices_include_tax: 1 })
      .execute();
    await raw
      .insertInto("sites")
      .values({ id: "s1", company_id: "up", name: "Main", time_zone: "Europe/Brussels", created_at: at })
      .execute();
    await raw
      .insertInto("shifts")
      .values({ id: "x1", company_id: "up", site_id: "s1", day: "2027-01-04", start_min: 540, end_min: 780, created_at: at })
      .execute();
    await raw
      .insertInto("roster_templates")
      .values({ id: "t1", company_id: "up", site_id: "s1", name: "Winter", shifts: "[]", created_at: at })
      .execute();
    await migrateToLatest(db);
    expect(await db.kysely.selectFrom("shifts").select(["id", "start_min", "end_min", "hide_end", "available"]).execute()).toEqual([
      { id: "x1", start_min: 540, end_min: 780, hide_end: 0, available: 1 },
    ]);
    expect(await db.kysely.selectFrom("roster_templates").select(["id", "name", "kind"]).execute()).toEqual([
      { id: "t1", name: "Winter", kind: "week" },
    ]);
    await db.close();
  });

  it("lists what an older database still needs", async () => {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    await migrateTo(db, "0017-recipe-yield");
    expect(await pendingMigrations(db)).toEqual({
      pending: [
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
      isNew: false,
      unknown: [],
    });
    await migrateToLatest(db);
    expect(await pendingMigrations(db)).toEqual({ pending: [], isNew: false, unknown: [] });
    await db.close();
  });

  it("recognises a database that is newer than the code, and says so instead of Kysely's own error", async () => {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    await migrateToLatest(db);
    const older = { ...migrations("sqlite") };
    delete older["0019-shifts-base"];
    expect((await pendingMigrations(db, older)).unknown).toEqual(["0019-shifts-base"]);
    const refused = await migrateToLatest(db, older).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(NewerDatabaseError);
    expect((refused as Error).message).toContain("newer version");
    expect((refused as Error).message).toContain("0019-shifts-base");
    await db.close();
  });
});

describe("SQLite migrations inside a transaction", () => {
  it("applies every migration we have, and leaves foreign keys on and unbroken", async () => {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    const done = await migrateToLatest(db);
    expect(done.results!.map((r) => [r.migrationName, r.status])).toEqual(Object.keys(migrations("sqlite")).map((n) => [n, "Success"]));
    expect((await sql<{ foreign_keys: number }>`pragma foreign_keys`.execute(db.kysely)).rows).toEqual([{ foreign_keys: 1 }]);
    expect((await sql`pragma foreign_key_check`.execute(db.kysely)).rows).toEqual([]);
    await db.close();
  });

  it("without the wrapper a failed migration leaves its first statement behind (why the wrapper exists)", async () => {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    await migrateToLatest(db);
    const bare = { ...migrations("sqlite"), "9999-broken": broken };
    await expect(migrateToLatest(db, bare)).rejects.toBeInstanceOf(MigrationFailedError);
    expect(await columns(db, "companies")).toContain("half_done");
    await db.close();
  });
});

for (const target of TARGETS) {
  describe(`migrations on ${target.name}`, () => {
    let admin: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ admin, close } = await target.open());
    });
    afterAll(() => close());

    it("a migration that fails half-way leaves nothing behind, is not recorded, and a corrected one then applies", async () => {
      const real = migrations(admin.kind);
      const failed = await migrateToLatest(admin, { ...real, ...allOrNothing(admin.kind, { "9999-broken": broken }) }).catch(
        (e: unknown) => e,
      );
      expect(failed).toBeInstanceOf(MigrationFailedError);
      expect((failed as MigrationFailedError).migration).toBe("9999-broken");
      expect((failed as Error).message).toContain('"9999-broken"');
      expect(await columns(admin, "companies")).not.toContain("half_done");
      const fixed = { ...real, ...allOrNothing(admin.kind, { "9999-broken": corrected }) };
      expect((await pendingMigrations(admin, fixed)).pending).toEqual(["9999-broken"]);

      await migrateToLatest(admin, fixed);
      expect(await columns(admin, "companies")).toEqual(expect.arrayContaining(["half_done", "second_half"]));
      expect((await pendingMigrations(admin, fixed)).pending).toEqual([]);
      // Back to the real list for the next test.
      await any(admin).schema.alterTable("companies").dropColumn("half_done").execute();
      await any(admin).schema.alterTable("companies").dropColumn("second_half").execute();
      await any(admin).deleteFrom("kysely_migration").where("name", "=", "9999-broken").execute();
    });

    /**
     * An upgrade with data in it. The database is taken back to 0014,
     * rows go into the tables that later migrations touch, and after the upgrade the rows are checked by hand.
     * A new migration that changes a table adds its table's row and its expectation here.
     */
    it("keeps the rows of an older database through the upgrade", async () => {
      await migrateTo(admin, "0014-till-ready");
      const db = any(admin);
      const at = 1_765_000_000_000;
      await db
        .insertInto("companies")
        .values({ id: "up", name: "Upgrade", slug: "up", country: "BE", currency: "EUR", prices_include_tax: 1 })
        .execute();
      await db
        .insertInto("sites")
        .values({ id: "s1", company_id: "up", name: "Main", time_zone: "Europe/Brussels", created_at: at })
        .execute();
      await db
        .insertInto("ingredients")
        .values({
          id: "i1",
          company_id: "up",
          name: "Flour",
          name_key: "flour",
          pack_price_cents: 120,
          pack_qty: 1,
          pack_unit: "kg",
          created_at: at,
          updated_at: at,
        })
        .execute();
      await db.insertInto("vendors").values({ id: "v1", company_id: "up", name: "Mill", created_at: at }).execute();
      await db
        .insertInto("barcodes")
        .values({ id: "bc1", company_id: "up", code: "5410000000011", ingredient_id: "i1", label: null, internal: 0, created_at: at })
        .execute();
      await db
        .insertInto("recipes")
        .values({ id: "r1", company_id: "up", name: "Bread", servings: 8, steps: "Knead.", created_at: at, updated_at: at })
        .execute();
      await db
        .insertInto("changes")
        .values({
          id: "c1",
          company_id: "up",
          batch_id: "b1",
          user_id: "u1",
          source: "app",
          entity: "recipes",
          entity_id: "r1",
          op: "create",
          label: "Bread",
          after: "{}",
          at,
        })
        .execute();
      await db.insertInto("staff").values({ id: "p1", company_id: "up", display_name: "Ann", created_at: at }).execute();
      await db
        .insertInto("devices")
        .values({ id: "d1", company_id: "up", site_id: "s1", kind: "kds", name: "Pass", created_at: at })
        .execute();
      await db.insertInto("departments").values({ id: "g1", company_id: "up", code: "1", name: "Food", created_at: at }).execute();
      await db
        .insertInto("menu_items")
        .values({ id: "mi1", company_id: "up", name: "Soup", name_key: "soup", department_id: "g1", created_at: at, updated_at: at })
        .execute();
      await db
        .insertInto("changes")
        .values({
          id: "ch1",
          company_id: "up",
          batch_id: "b1",
          source: "app",
          entity: "departments",
          entity_id: "g1",
          op: "update",
          label: "Department Food",
          before: '{"name":"Meals"}',
          after: '{"name":"Food"}',
          at,
        })
        .execute();
      await db
        .insertInto("employment_contracts")
        .values({
          id: "e1",
          company_id: "up",
          staff_id: "p1",
          site_id: "s1",
          worker_type: "FLX",
          starts_on: "2026-01-01",
          weekly_minutes: 600,
          hourly_wage_cents: 1250,
          created_at: at,
        })
        .execute();
      await db.insertInto("sign_in_failures").values({ email: "ann@example.com", failures: 3, first_at: at }).execute();
      await db
        .insertInto("dimona_declarations")
        .values({ id: "d1", company_id: "up", contract_id: "e1", kind: "in", payload: "{}", status: "pending", created_at: at })
        .execute();

      await migrateToLatest(admin);

      // 0104: what a till called a department is a menu group: the row and the dish that names it follow.
      expect(await db.selectFrom("menu_groups").select(["id", "code", "name"]).where("company_id", "=", "up").execute()).toEqual([
        { id: "g1", code: "1", name: "Food" },
      ]);
      expect(await db.selectFrom("menu_items").select(["id", "menu_group_id"]).where("id", "=", "mi1").execute()).toEqual([
        { id: "mi1", menu_group_id: "g1" },
      ]);
      // History is append-only, so the old line keeps its old table name; an undo reads it as the new one.
      expect(await db.selectFrom("changes").select(["entity"]).where("id", "=", "ch1").execute()).toEqual([{ entity: "departments" }]);

      // 0090: a code that was there says nothing about a pack or a supplier, so it stays on the ingredient's own pack.
      expect(
        await db.selectFrom("barcodes").select(["id", "code", "pack_id", "vendor_id"]).where("company_id", "=", "up").execute(),
      ).toEqual([{ id: "bc1", code: "5410000000011", pack_id: null, vendor_id: null }]);

      // 0017 and 0018: the recipe is as it was, with nothing said about what it makes or its stock row.
      expect(
        await db
          .selectFrom("recipes")
          .select(["id", "name", "servings", "steps", "yield_qty", "yield_unit", "prep_ingredient_id"])
          .where("company_id", "=", "up")
          .execute(),
      ).toEqual([{ id: "r1", name: "Bread", servings: 8, steps: "Knead.", yield_qty: null, yield_unit: null, prep_ingredient_id: null }]);
      expect(
        await db
          .selectFrom("ingredients")
          .select([
            "id",
            "name",
            "pack_price_cents",
            "pack_qty",
            "pack_unit",
            "kind",
            "allergens_by",
            "allergens_at",
            "allergens_source",
            "allergens_recheck_at",
            "allergens_proposed_by",
            "allergens_proposed_at",
            "shelf_life_days",
            "yield_percent",
          ])
          .where("company_id", "=", "up")
          .execute(),
      ).toEqual([
        // 0031: nobody is recorded as having checked the allergens of an ingredient that existed before.
        {
          id: "i1",
          name: "Flour",
          pack_price_cents: 120,
          pack_qty: 1,
          pack_unit: "kg",
          kind: "food",
          allergens_by: null,
          allergens_at: null,
          allergens_source: null,
          // 0033: nothing asks for a re-check of an ingredient that existed before.
          allergens_recheck_at: null,
          // 0040: nobody has proposed anything for an ingredient that existed before.
          allergens_proposed_by: null,
          allergens_proposed_at: null,
          // 0054: nobody said how long an ingredient that existed before keeps.
          shelf_life_days: null,
          // 0082: nobody said what an ingredient that existed before usually yields.
          yield_percent: null,
        },
      ]);
      // 0041 and 0054: a supplier that existed before has no lead time and no delivery conditions.
      expect(
        await db
          .selectFrom("vendors")
          .select([
            "id",
            "name",
            "lead_time_days",
            "min_order_cents",
            "delivery_cost_cents",
            "free_delivery_cents",
            "delivery_days",
            "order_deadline",
            "order_days_before",
            "order_by_minute",
            "payment_days",
            "order_email",
          ])
          .where("company_id", "=", "up")
          .execute(),
      ).toEqual([
        {
          id: "v1",
          name: "Mill",
          lead_time_days: null,
          min_order_cents: null,
          delivery_cost_cents: null,
          free_delivery_cents: null,
          delivery_days: null,
          order_deadline: null,
          // 0061: nor a deadline in numbers.
          order_days_before: null,
          order_by_minute: null,
          payment_days: null,
          // 0081: no order address until one is typed.
          order_email: null,
        },
      ]);
      // 0056: no paper of a supplier is kept before anyone keeps one.
      expect(await db.selectFrom("supplier_papers").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0035: an ingredient that existed before has no other pack sizes.
      expect(await db.selectFrom("ingredient_packs").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0055: nobody has booked an order for the kitchen before anyone does.
      expect(await db.selectFrom("kitchen_orders").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("kitchen_order_lines").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("kitchen_order_notices").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0114: no cookbook is made for a business that had recipes before; they are simply in none.
      expect(await db.selectFrom("cookbooks").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("cookbook_recipes").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0115: no meal is planned for a business that existed before.
      expect(await db.selectFrom("meal_slots").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("meal_plan_entries").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0118: no shopping list is saved for a business that existed before.
      expect(await db.selectFrom("shopping_lists").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("shopping_list_lines").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0119: no partner is told anything before the owner adds one.
      expect(await db.selectFrom("partners").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("partner_deliveries").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0120: no partner holds a key before the owner makes one.
      expect(await db.selectFrom("partner_tokens").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("partner_orders").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0122: nothing was measured before the temperature checks existed.
      expect(await db.selectFrom("temp_points").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("temp_readings").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("temp_issues").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0121: an order booked before the wait time screen is on no board.
      // 0053: a dish that existed before has no station at any site.
      expect(await db.selectFrom("menu_item_stations").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0050: no site has asked another for a batch before anyone does.
      expect(await db.selectFrom("production_requests").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0049: a task given before departments existed has none.
      // 0048: a plan has no tasks split into parts before anyone asks.
      // 0038: nothing is given to anyone, so there are no plans to carry the new columns.
      // 0037: no plan to make anything exists before anyone makes one.
      expect(await db.selectFrom("production_plans").select("id").where("company_id", "=", "up").execute()).toEqual([]);
      // 0016 only adds indexes: the saved change is still there.
      expect(
        await db
          .selectFrom("changes")
          .select(["id", "batch_id", "entity_id", "label"])
          .where("company_id", "=", "up")
          .where("id", "=", "c1")
          .execute(),
      ).toEqual([{ id: "c1", batch_id: "b1", entity_id: "r1", label: "Bread" }]);
      // 0019: a contract is neither through an agency nor a changing roster until someone says so; a site has no hours yet.
      expect(
        await db
          .selectFrom("employment_contracts")
          .select(["id", "worker_type", "weekly_minutes", "hourly_wage_cents", "via_agency", "variable_roster"])
          .where("company_id", "=", "up")
          .execute(),
      ).toEqual([{ id: "e1", worker_type: "FLX", weekly_minutes: 600, hourly_wage_cents: 1250, via_agency: 0, variable_roster: 0 }]);
      expect(await db.selectFrom("sites").select(["id", "name", "opening_hours"]).where("company_id", "=", "up").execute()).toEqual([
        { id: "s1", name: "Main", opening_hours: null },
      ]);
      expect(await db.selectFrom("staff").select(["id", "display_name"]).where("company_id", "=", "up").execute()).toEqual([
        { id: "p1", display_name: "Ann" },
      ]);
      // 0020: a site shows colleagues' shifts to staff until a manager switches that off; the roster tables start empty.
      expect(await db.selectFrom("sites").select(["id", "staff_see_colleagues"]).where("company_id", "=", "up").execute()).toEqual([
        { id: "s1", staff_see_colleagues: 1 },
      ]);
      for (const table of [
        "shifts",
        "shift_series",
        "staffing_needs",
        "availability",
        "time_off",
        "shift_requests",
        "shift_absences",
        "timesheets",
        "mail_outbox",
        "invitation_mail",
        "invitation_people",
        "push_subscriptions",
        "push_outbox",
        "menu_fonts",
        "menu_font_files",
        "shift_swaps",
        "calendar_feeds",
        "announcements",
        "ledger_accounts",
        "ledger_journals",
        "ledger_years",
        "ledger_entries",
        "ledger_lines",
        "ledger_bills",
        "ledger_bill_payments",
        "ledger_supplier_details",
        "ledger_customers",
        "ledger_sales",
        "ledger_sale_receipts",
        "ledger_bank_lines",
        "ledger_cash_counts",
        "ledger_vat_returns",
        "staff_managers",
        "floor_zones",
        "floor_tables",
        "floor_walls",
        "floor_items",
        "floor_marks",
        "company_roles",
        "device_pairings",
      ])
        expect(await db.selectFrom(table).selectAll().execute(), table).toEqual([]);
      // 0042: a site that was there has no clock rule, so its people clock in from anywhere as before.
      expect(
        (await db.selectFrom("sites").select("clock_rules").where("company_id", "=", "up").execute()).every((r) => r.clock_rules === null),
      ).toBe(true);
      // 0039: nobody has a PIN yet, and a screen that was there has told nothing about unsent punches.
      // 0058: the table counts locks in a row, from 0.
      expect(await db.selectFrom("staff_pins").select(["staff_id", "lock_count"]).where("company_id", "=", "up").execute()).toEqual([]);
      expect(await db.selectFrom("devices").select(["id", "queue_count", "queue_oldest"]).where("company_id", "=", "up").execute()).toEqual(
        [{ id: "d1", queue_count: null, queue_oldest: null }],
      );
      // 0034: a screen that was there keeps its kind and has no mode or options; no pairing is waiting.
      expect(await db.selectFrom("devices").select(["id", "kind", "mode", "config"]).where("company_id", "=", "up").execute()).toEqual([
        { id: "d1", kind: "kds", mode: null, config: null },
      ]);
      // 0036: a dish that was there has no description for guests, shows on menu displays and is not sold out.
      expect(
        await db
          .selectFrom("menu_items")
          .select([
            "id",
            "customer_description",
            "hidden_from_display",
            "sold_out",
            "daily_limit",
            "course",
            "plate_minutes",
            "addons",
            "serving_instructions",
            "serving_photos",
          ])
          .where("company_id", "=", "up")
          .execute(),
        // 0055: a dish that was there has no course and no minutes to plate. 0057: and no add-ons.
        // 0062: and nothing about how it is served.
      ).toEqual([
        {
          id: "mi1",
          customer_description: null,
          hidden_from_display: 0,
          sold_out: 0,
          daily_limit: null,
          course: null,
          plate_minutes: null,
          addons: null,
          serving_instructions: null,
          serving_photos: null,
        },
      ]);
      // 0021: a declaration that was there keeps its fields and answers no line; the new tables start empty.
      expect(
        await db
          .selectFrom("dimona_declarations")
          .select(["id", "contract_id", "kind", "status", "line_key", "staff_id", "filed_by"])
          .execute(),
      ).toEqual([{ id: "d1", contract_id: "e1", kind: "in", status: "pending", line_key: null, staff_id: null, filed_by: null }]);
      // 0063: positions came later than this database; the table is there with its colour column, and empty.
      expect(await db.selectFrom("positions").select(["id", "color"]).execute()).toEqual([]);
      for (const table of ["staff_documents", "staff_files", "student_years"])
        expect(await db.selectFrom(table).selectAll().execute(), table).toEqual([]);
      // 0015 makes the table again, empty, on purpose: a lock in force at the upgrade is lifted.
      expect(await db.selectFrom("sign_in_failures").selectAll().execute()).toEqual([]);
    });

    it("keeps a built menu through 0046 and 0047: it stays a built menu, with no picture, no boxes and no earlier layout", async () => {
      await migrateTo(admin, "0045-built-menus");
      const db = any(admin);
      await db
        .insertInto("menus")
        .values({
          id: "bm1",
          company_id: "up",
          name: "Lunch",
          channel: "dine_in",
          categories: "[]",
          look: "{}",
          created_at: 1,
          updated_at: 1,
        })
        .execute();
      await migrateToLatest(admin);
      expect(
        await db
          .selectFrom("menus")
          .select(["id", "name", "kind", "image_id", "picture_w", "picture_h", "layout", "layout_before"])
          .execute(),
      ).toEqual([
        { id: "bm1", name: "Lunch", kind: "built", image_id: null, picture_w: null, picture_h: null, layout: "{}", layout_before: null },
      ]);
    });

    it("refuses a unit it does not know from 0052 on, and leaves a wrong one that was already there", async () => {
      await migrateTo(admin, "0051-order-group");
      const db = any(admin);
      const ingredient = (id: string, pack_unit: string | null) => ({
        id,
        company_id: "up",
        name: id,
        name_key: id,
        pack_price_cents: 100,
        pack_qty: 1,
        pack_unit,
        created_at: 1,
        updated_at: 1,
      });
      // Before the rule the database took anything: "kgs" is a typo nobody caught.
      await db.insertInto("ingredients").values(ingredient("u-typo", "kgs")).execute();
      await db.insertInto("ingredients").values(ingredient("u-right", "fl oz")).execute();
      await migrateToLatest(admin);
      const units = async () =>
        Object.fromEntries(
          (
            (await db.selectFrom("ingredients").select(["id", "pack_unit"]).where("id", "like", "u-%").execute()) as {
              id: string;
              pack_unit: string | null;
            }[]
          ).map((r) => [r.id, r.pack_unit]),
        );
      expect(await units()).toEqual({ "u-typo": "kgs", "u-right": "fl oz" });

      await expect(db.insertInto("ingredients").values(ingredient("u-new", "kgs")).execute()).rejects.toThrow();
      await expect(db.insertInto("ingredients").values(ingredient("u-new", "KG")).execute()).rejects.toThrow();
      await expect(db.updateTable("ingredients").set({ pack_unit: "litre" }).where("id", "=", "u-right").execute()).rejects.toThrow();
      // A share of a recipe is only a unit where a line or a dish's part takes one.
      await expect(db.insertInto("ingredients").values(ingredient("u-new", "serving")).execute()).rejects.toThrow();
      await expect(db.updateTable("recipes").set({ yield_unit: "serving" }).where("id", "=", "r1").execute()).rejects.toThrow();
      const line = (id: string, unit: string) => ({
        id,
        company_id: "up",
        recipe_id: "r1",
        position: 0,
        ingredient_id: "u-right",
        qty: 1,
        unit,
      });
      await expect(db.insertInto("recipe_lines").values(line("l-bad", "portion")).execute()).rejects.toThrow();
      await db.insertInto("recipe_lines").values(line("l-serving", "serving")).execute();
      await db.insertInto("recipe_lines").values(line("l-tbsp", "tbsp")).execute();

      // Every unit of the list, no unit at all, and putting the typo right are all fine.
      await db.insertInto("ingredients").values(ingredient("u-none", null)).execute();
      for (const unit of UNIT_NAMES) await db.updateTable("ingredients").set({ pack_unit: unit }).where("id", "=", "u-right").execute();
      await db.updateTable("ingredients").set({ pack_unit: "kg" }).where("id", "=", "u-typo").execute();
      expect(await units()).toEqual({ "u-typo": "kg", "u-right": "each", "u-none": null });
    });
  });
}
