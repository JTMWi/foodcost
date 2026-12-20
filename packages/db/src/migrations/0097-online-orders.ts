import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Orders from guests on the web (ADR 0042, phase 3 of kiosk, scale and online sales): `online_pages` is the public address of a site's
 * ordering page (one per site, `code` is the secret part of the address, `enabled` switches it, `lead_minutes` is the least notice
 * before pickup), and `guest_orders` is what a guest sent: who, when they want it, and the kitchen order it became (`kitchen_order_id`
 * is plain data, as the order is the kitchen's). `pay_status` says how it is paid; only `at_pickup` exists before online payment.
 */
const TABLES = ["online_pages", "guest_orders"] as const;

export const onlineOrders = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("online_pages")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("enabled", "integer", (c) => c.notNull())
      .addColumn("lead_minutes", "integer", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("online_pages_site").on("online_pages").columns(["company_id", "site_id"]).unique().execute();
    await db.schema.createIndex("online_pages_code").on("online_pages").columns(["company_id", "code"]).unique().execute();

    await db.schema
      .createTable("guest_orders")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("page_id", "text", (c) => c.notNull().references("online_pages.id"))
      .addColumn("kitchen_order_id", "text", (c) => c.notNull())
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("phone", "text")
      .addColumn("note", "text")
      .addColumn("ready_at", "bigint", (c) => c.notNull())
      .addColumn("pay_status", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("guest_orders_code").on("guest_orders").columns(["company_id", "code"]).unique().execute();
    await db.schema.createIndex("guest_orders_kitchen").on("guest_orders").columns(["company_id", "kitchen_order_id"]).execute();
    await db.schema.createIndex("guest_orders_created").on("guest_orders").columns(["company_id", "created_at"]).execute();
    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
