import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The second step of agreeing to special offers (ADR 0040, promotions): the guest asks for them on the card page, a mail goes to the
 * address on the card, and the agreement counts only when the guest opens the link in it and presses the button. A row holds only the hash
 * of that link's secret, so a database reader cannot confirm for anyone; it lives seven days and is deleted when the guest is erased.
 */
export const loyaltyOptin = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("loyalty_optins")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("token_hash", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("expires_at", "bigint", (c) => c.notNull())
      .addColumn("confirmed_at", "bigint")
      .execute();
    await db.schema.createIndex("loyalty_optins_guest").on("loyalty_optins").columns(["company_id", "guest_id"]).execute();
    await db.schema.createIndex("loyalty_optins_token").on("loyalty_optins").columns(["token_hash"]).unique().execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "loyalty_optins");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("loyalty_optins").ifExists().execute();
  },
});
