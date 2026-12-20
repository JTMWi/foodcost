import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The guest loyalty card (ADR 0040, phase 1): guests (`loyalty_guests`), the card each holds (`loyalty_cards`), what they agreed to
 * (`loyalty_consents`) and the points they earned and spent (`loyalty_ledger`). These tables are read only by the loyalty package.
 * A first name and an email are sealed; a card's code is kept sealed (so the guest's page can show it) with a hash to look it up by.
 * Erasing a guest keeps the row empty, so the ledger's counts stay but name nobody.
 */
const TABLES = ["loyalty_guests", "loyalty_cards", "loyalty_consents", "loyalty_ledger"] as const;

export const loyalty = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("loyalty_guests")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("first_name_sealed", "text")
      .addColumn("email_sealed", "text")
      .addColumn("joined_at", "bigint", (c) => c.notNull())
      .addColumn("last_activity_at", "bigint", (c) => c.notNull())
      .addColumn("closed_at", "bigint")
      .execute();
    await db.schema
      .createIndex("loyalty_guests_activity")
      .on("loyalty_guests")
      .columns(["company_id", "closed_at", "last_activity_at"])
      .execute();

    await db.schema
      .createTable("loyalty_cards")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id").onDelete("cascade"))
      .addColumn("code_hash", "text", (c) => c.notNull())
      .addColumn("code_sealed", "text", (c) => c.notNull())
      .addColumn("key_hash", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("loyalty_cards_code").on("loyalty_cards").columns(["company_id", "code_hash"]).unique().execute();
    await db.schema.createIndex("loyalty_cards_key").on("loyalty_cards").columns(["company_id", "key_hash"]).unique().execute();
    await db.schema.createIndex("loyalty_cards_guest").on("loyalty_cards").columns(["company_id", "guest_id"]).execute();

    await db.schema
      .createTable("loyalty_consents")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id").onDelete("cascade"))
      .addColumn("purpose", "text", (c) => c.notNull())
      .addColumn("given", "integer", (c) => c.notNull())
      .addColumn("text_version", "text", (c) => c.notNull())
      .addColumn("how", "text", (c) => c.notNull())
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("loyalty_consents_guest").on("loyalty_consents").columns(["company_id", "guest_id", "purpose"]).execute();

    await db.schema
      .createTable("loyalty_ledger")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("units", "integer", (c) => c.notNull())
      .addColumn("sale_id", "text")
      .addColumn("reward_id", "text")
      .addColumn("ref", "text")
      .addColumn("reason", "text")
      .addColumn("staff_id", "text")
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    // One entry per ref: a resend of a sale, a redemption or a reversal changes nothing (nulls are never equal, so no ref = no limit).
    await db.schema.createIndex("loyalty_ledger_ref").on("loyalty_ledger").columns(["company_id", "ref"]).unique().execute();
    await db.schema.createIndex("loyalty_ledger_guest").on("loyalty_ledger").columns(["company_id", "guest_id", "at"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
