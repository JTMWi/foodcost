import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation, makeAppendOnly } from "./isolation.ts";

/**
 * Guest loyalty (ADR 0040, phase 1). One program per business (`loyalty_programs`), a reward list, and the guests: `loyalty_guests` holds
 * the few things a guest chose to give (first name, email, birth date, all sealed), `loyalty_cards` the random code of the card in a phone
 * and only a hash of the key of the guest's own page, `loyalty_consents` what the guest agreed to (append-only), and `loyalty_ledger` every
 * change of points and stamps (append-only; the balance is the sum). The ledger holds a sale's id and never what was bought.
 * `menu_item_id` columns are plain data: no foreign key into the menu, so the part stays apart from food costing.
 */
const TABLES = [
  "loyalty_programs",
  "loyalty_program_items",
  "loyalty_rewards",
  "loyalty_guests",
  "loyalty_cards",
  "loyalty_consents",
  "loyalty_ledger",
] as const;

export const loyalty = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("loyalty_programs")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => own(c).unique())
      .addColumn("earn_basis", "text", (c) => c.notNull().defaultTo("euro"))
      .addColumn("points_per_unit", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("items_scope", "text", (c) => c.notNull().defaultTo("all"))
      .addColumn("stamps_on", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("stamp_min_cents", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("stamp_goal", "integer", (c) => c.notNull().defaultTo(10))
      .addColumn("expire_months", "integer", (c) => c.notNull().defaultTo(24))
      .addColumn("first_name_mode", "text", (c) => c.notNull().defaultTo("optional"))
      .addColumn("email_mode", "text", (c) => c.notNull().defaultTo("optional"))
      .addColumn("birth_date_mode", "text", (c) => c.notNull().defaultTo("off"))
      .addColumn("share_sites", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();

    await db.schema
      .createTable("loyalty_program_items")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("menu_item_id", "text", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("loyalty_program_items_item")
      .on("loyalty_program_items")
      .columns(["company_id", "menu_item_id"])
      .unique()
      .execute();

    await db.schema
      .createTable("loyalty_rewards")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("menu_item_id", "text")
      .addColumn("percent", "integer")
      .addColumn("cost", "integer", (c) => c.notNull())
      .addColumn("unit", "text", (c) => c.notNull().defaultTo("points"))
      .addColumn("active", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();

    await db.schema
      .createTable("loyalty_guests")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("first_name", "text")
      .addColumn("email", "text")
      .addColumn("birth_date", "text")
      .addColumn("joined_at", "bigint", (c) => c.notNull())
      .addColumn("last_activity_at", "bigint", (c) => c.notNull())
      .addColumn("closed_at", "bigint")
      .addColumn("closed_why", "text")
      .execute();
    await db.schema.createIndex("loyalty_guests_activity").on("loyalty_guests").columns(["company_id", "last_activity_at"]).execute();

    await db.schema
      .createTable("loyalty_cards")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("code", "text", (c) => c.notNull().unique())
      .addColumn("key_hash", "text", (c) => c.notNull())
      .addColumn("state", "text", (c) => c.notNull().defaultTo("live"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("replaced_at", "bigint")
      .execute();
    await db.schema.createIndex("loyalty_cards_guest").on("loyalty_cards").columns(["company_id", "guest_id"]).execute();

    await db.schema
      .createTable("loyalty_consents")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("purpose", "text", (c) => c.notNull())
      .addColumn("text_version", "integer", (c) => c.notNull())
      .addColumn("given", "integer", (c) => c.notNull())
      .addColumn("how", "text", (c) => c.notNull())
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("loyalty_consents_guest").on("loyalty_consents").columns(["company_id", "guest_id", "at"]).execute();

    await db.schema
      .createTable("loyalty_ledger")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("points", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("stamps", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("sale_id", "text")
      .addColumn("site_id", "text")
      .addColumn("day", "text")
      .addColumn("reward_id", "text")
      .addColumn("staff_user_id", "text")
      .addColumn("note", "text")
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("loyalty_ledger_guest").on("loyalty_ledger").columns(["company_id", "guest_id", "at"]).execute();
    // A sale earns once, and a stamp is given once a day: a resend or a second scan changes nothing.
    await db.schema
      .createIndex("loyalty_ledger_sale")
      .on("loyalty_ledger")
      .columns(["company_id", "guest_id", "kind", "sale_id"])
      .unique()
      .execute();
    await db.schema
      .createIndex("loyalty_ledger_day")
      .on("loyalty_ledger")
      .columns(["company_id", "guest_id", "kind", "day"])
      .unique()
      .execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
    await makeAppendOnly(db, kind, "loyalty_consents");
    await makeAppendOnly(db, kind, "loyalty_ledger");
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
