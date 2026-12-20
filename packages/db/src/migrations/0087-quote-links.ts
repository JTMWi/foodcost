import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The customer's address for a quote (ADR 0038, phase Q2): one row per quote holding only a hash of the secret in the address, so a copy of
 * the database can't open anyone's quote. Making a new address replaces the row; removing it ends the address.
 */
export const quoteLinks = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("quote_links")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("quote_id", "text", (c) => c.notNull().references("quotes.id").onDelete("cascade"))
      .addColumn("secret_hash", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("quote_links_quote").on("quote_links").columns(["company_id", "quote_id"]).unique().execute();
    await db.schema.createIndex("quote_links_secret").on("quote_links").columns(["company_id", "secret_hash"]).unique().execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "quote_links");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("quote_links").ifExists().execute();
  },
});
