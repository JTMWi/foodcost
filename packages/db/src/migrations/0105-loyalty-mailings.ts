import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Special offers by mail (ADR 0040, promotions). A mailing is the words staff wrote and how many guests it went to. A send is one guest's
 * stop link for that mailing: only the hash of its secret is kept, so a database reader cannot stop offers for anyone, and the row says
 * who got the mailing so it is never sent twice to the same guest. A send is deleted when the guest's card is closed; neither table holds
 * an address, a name or anything else about the guest.
 */
export const loyaltyMailings = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("loyalty_mailings")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("subject", "text", (c) => c.notNull())
      .addColumn("body", "text", (c) => c.notNull())
      .addColumn("language", "text", (c) => c.notNull())
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("recipients", "integer", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("loyalty_mailings_made").on("loyalty_mailings").columns(["company_id", "created_at"]).execute();
    await db.schema
      .createTable("loyalty_mail_sends")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("mailing_id", "text", (c) => c.notNull().references("loyalty_mailings.id"))
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("token_hash", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("loyalty_mail_sends_once").on("loyalty_mail_sends").columns(["mailing_id", "guest_id"]).unique().execute();
    await db.schema.createIndex("loyalty_mail_sends_token").on("loyalty_mail_sends").columns(["token_hash"]).unique().execute();
    await db.schema.createIndex("loyalty_mail_sends_guest").on("loyalty_mail_sends").columns(["company_id", "guest_id"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "loyalty_mailings");
      await enableCompanyIsolation(db, "loyalty_mail_sends");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("loyalty_mail_sends").ifExists().execute();
    await db.schema.dropTable("loyalty_mailings").ifExists().execute();
  },
});
