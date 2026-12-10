import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * What a registered (GKS 2.0) till needs from foodcost (ADR 0010, 0011). Foodcost itself holds
 * no fiscal records: a till keeps those.
 * - sites.fiscal_mode: "none", "external_till" (a registered till we bought) or "own_till" (the
 *   foodcost till). Sites that had has_registered_till = 1 start as "external_till".
 * - sites.commercial_name / receipt_address / receipt_language: printed on every receipt.
 *   sites.till_cash: 0 switches cash off on the foodcost till.
 * - companies.vat_number: sent to the till next to the enterprise number.
 * - departments: every product a till sells names one (code + name).
 * - menu_items.product_code (the number a till knows the product by; the person sets it),
 *   department_id, quantity_type, open_price (priced at the till), kind (dish, voucher, deposit).
 * - menu_item_prices.vat_code: A, B, C, D or X when it can't be told from the percentage.
 * - menu_item_components.price_share_cents: how much of a menu's price belongs to this part, for
 *   menus with mixed VAT rates.
 * - menu_versions: the numbered menu a till imports. A published version is never changed.
 */
export const tillReady = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");

    await db.schema
      .alterTable("sites")
      .addColumn("fiscal_mode", "text", (c) =>
        c
          .notNull()
          .defaultTo("none")
          .check(sql`fiscal_mode in ('none', 'external_till', 'own_till')`),
      )
      .execute();
    await db.schema.alterTable("sites").addColumn("commercial_name", "text").execute();
    await db.schema.alterTable("sites").addColumn("receipt_address", "text").execute();
    await db.schema
      .alterTable("sites")
      .addColumn("receipt_language", "text", (c) => c.check(sql`receipt_language in ('nl', 'fr', 'de')`))
      .execute();
    await db.schema
      .alterTable("sites")
      .addColumn("till_cash", "integer", (c) => c.notNull().defaultTo(1))
      .execute();
    await db.updateTable("sites").set({ fiscal_mode: "external_till" }).where("has_registered_till", "=", 1).execute();

    await db.schema.alterTable("companies").addColumn("vat_number", "text").execute();

    await db.schema
      .createTable("departments")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("departments_code").on("departments").columns(["company_id", "code"]).unique().execute();

    await db.schema.alterTable("menu_items").addColumn("product_code", "text").execute();
    await db.schema
      .alterTable("menu_items")
      .addColumn("department_id", "text", (c) => c.references("departments.id").onDelete("set null"))
      .execute();
    await db.schema
      .alterTable("menu_items")
      .addColumn("quantity_type", "text", (c) =>
        c
          .notNull()
          .defaultTo("piece")
          .check(sql`quantity_type in ('piece', 'weight_g', 'volume_ml')`),
      )
      .execute();
    await db.schema
      .alterTable("menu_items")
      .addColumn("open_price", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .alterTable("menu_items")
      .addColumn("kind", "text", (c) =>
        c
          .notNull()
          .defaultTo("dish")
          .check(sql`kind in ('dish', 'voucher_multi', 'voucher_single', 'deposit', 'other')`),
      )
      .execute();
    // Two products never share a code; products without one are left alone (nulls don't clash).
    await db.schema.createIndex("menu_items_product_code").on("menu_items").columns(["company_id", "product_code"]).unique().execute();

    await db.schema
      .alterTable("menu_item_prices")
      .addColumn("vat_code", "text", (c) => c.check(sql`vat_code in ('A', 'B', 'C', 'D', 'X')`))
      .execute();
    await db.schema.alterTable("menu_item_components").addColumn("price_share_cents", "integer").execute();

    await db.schema
      .createTable("menu_versions")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("number", "integer", (c) => c.notNull())
      .addColumn("snapshot", "text", (c) => c.notNull())
      .addColumn("sha256", "text", (c) => c.notNull())
      .addColumn("published_at", "bigint", (c) => c.notNull())
      .addColumn("published_by", "text")
      .execute();
    await db.schema.createIndex("menu_versions_number").on("menu_versions").columns(["company_id", "site_id", "number"]).unique().execute();

    if (kind === "postgres") {
      await enableCompanyIsolation(db, "departments");
      await enableCompanyIsolation(db, "menu_versions");
    }
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("menu_versions").ifExists().execute();
    await db.schema.alterTable("menu_item_components").dropColumn("price_share_cents").execute();
    await db.schema.alterTable("menu_item_prices").dropColumn("vat_code").execute();
    await db.schema.dropIndex("menu_items_product_code").ifExists().execute();
    for (const c of ["kind", "open_price", "quantity_type", "department_id", "product_code"])
      await db.schema.alterTable("menu_items").dropColumn(c).execute();
    await db.schema.dropTable("departments").ifExists().execute();
    await db.schema.alterTable("companies").dropColumn("vat_number").execute();
    for (const c of ["till_cash", "receipt_language", "receipt_address", "commercial_name", "fiscal_mode"])
      await db.schema.alterTable("sites").dropColumn(c).execute();
  },
});
