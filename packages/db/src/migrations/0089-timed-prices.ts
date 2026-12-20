import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Timed prices of a dish, such as a happy hour (till contract 0.9.0): a price for one channel on some days between two minutes of the
 * day. They are only what the next menu version is made from: the version itself is the record, and it is never changed. `price_cents`
 * follows the dish's own prices (net while the business does not enter prices with tax); the VAT of the usual price of that channel applies.
 */
export const timedPrices = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("menu_timed_prices")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("menu_item_id", "text", (c) => c.notNull().references("menu_items.id").onDelete("cascade"))
      .addColumn("label", "text", (c) => c.notNull())
      .addColumn("channel", "text", (c) => c.notNull())
      .addColumn("days", "text", (c) => c.notNull())
      .addColumn("from_minute", "integer", (c) => c.notNull())
      .addColumn("until_minute", "integer", (c) => c.notNull())
      .addColumn("price_cents", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("menu_timed_prices_item").on("menu_timed_prices").columns(["company_id", "menu_item_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "menu_timed_prices");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("menu_timed_prices").ifExists().execute();
  },
});
