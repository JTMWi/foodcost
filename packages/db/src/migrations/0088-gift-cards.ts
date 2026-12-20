import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Gift cards of the business's own till (till contract 0.8.0): `gift_cards` holds one row per card (only a hash of its code, and the
 * last four characters for people to tell cards apart), `gift_card_moves` the money on it: what was put on, what was used, what was
 * given back. The balance is the sum of the moves. A move that comes from a till event carries that event's id, so a resend is
 * recorded once. Money is whole cents.
 */
export const giftCards = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("gift_cards")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("code_hash", "text", (c) => c.notNull())
      .addColumn("last4", "text", (c) => c.notNull())
      .addColumn("site_id", "text")
      .addColumn("expires_at", "bigint")
      .addColumn("voided_at", "bigint")
      .addColumn("note", "text")
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("gift_cards_code").on("gift_cards").columns(["company_id", "code_hash"]).unique().execute();
    await db.schema
      .createTable("gift_card_moves")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("card_id", "text", (c) => c.notNull().references("gift_cards.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("amount_cents", "bigint", (c) => c.notNull())
      .addColumn("site_id", "text")
      .addColumn("event_id", "text")
      .addColumn("note", "text")
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("gift_card_moves_card").on("gift_card_moves").columns(["company_id", "card_id", "at"]).execute();
    await db.schema.createIndex("gift_card_moves_event").on("gift_card_moves").columns(["company_id", "event_id"]).unique().execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "gift_cards");
      await enableCompanyIsolation(db, "gift_card_moves");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("gift_card_moves").ifExists().execute();
    await db.schema.dropTable("gift_cards").ifExists().execute();
  },
});
