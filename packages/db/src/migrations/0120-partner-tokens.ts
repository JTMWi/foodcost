import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Partners calling in, phase 5 (ADR 0049): `partner_tokens` is a key an owner made for one partner at one site, so the partner can put an
 * order in the kitchen. Only a hash of the token is kept; the token is shown once. `scopes` is a JSON list (today only `orders.create`),
 * and the three limits are the token's own: orders in an hour, lines in an order, days ahead an order may be wanted.
 * `partner_orders` is one row per order a partner booked, named by the kitchen order's id; the reference the partner gave makes a resend
 * a no-op, and the rows count the orders of the last hour.
 */
const TABLES = ["partner_tokens", "partner_orders"] as const;

export const partnerTokens = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("partner_tokens")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("partner_id", "text", (c) => c.notNull().references("partners.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("label", "text", (c) => c.notNull())
      .addColumn("token_hash", "text", (c) => c.notNull().unique())
      .addColumn("last_chars", "text", (c) => c.notNull())
      .addColumn("scopes", "text", (c) => c.notNull())
      .addColumn("orders_per_hour", "integer", (c) => c.notNull())
      .addColumn("lines_max", "integer", (c) => c.notNull())
      .addColumn("ahead_days", "integer", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("last_used_at", "bigint")
      .addColumn("revoked_at", "bigint")
      .execute();
    await db.schema.createIndex("partner_tokens_partner").on("partner_tokens").columns(["company_id", "partner_id"]).execute();

    await db.schema
      .createTable("partner_orders")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("token_id", "text", (c) => c.notNull().references("partner_tokens.id").onDelete("cascade"))
      .addColumn("reference", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("partner_orders_token").on("partner_orders").columns(["token_id", "created_at"]).execute();
    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
