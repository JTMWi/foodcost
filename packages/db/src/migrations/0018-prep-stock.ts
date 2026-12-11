import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Stock of what the kitchen makes itself (ADR 0016).
 * - recipes.prep_ingredient_id: the price-list row that stands for this recipe in stock. Such a row
 *   has kind "prep": it is counted, moved and thrown away like anything else in stock, but it is not
 *   bought, has no price of its own (it is worth what its recipe costs) and never goes into a recipe.
 *   Stock items keep pointing at an ingredient, so nothing about counting changes.
 * - recipes.yield_qty was a 4-byte number on PostgreSQL; every other amount is 8 bytes.
 */
export const prepStock = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("recipes").addColumn("prep_ingredient_id", "text").execute();
    await db.schema.createIndex("recipes_prep_ingredient").on("recipes").columns(["company_id", "prep_ingredient_id"]).execute();
    if (kind === "postgres") await sql`alter table recipes alter column yield_qty type double precision`.execute(db);
  },
  async down(db: Kysely<any>) {
    await db.schema.dropIndex("recipes_prep_ingredient").ifExists().execute();
    await db.schema.alterTable("recipes").dropColumn("prep_ingredient_id").execute();
  },
});
