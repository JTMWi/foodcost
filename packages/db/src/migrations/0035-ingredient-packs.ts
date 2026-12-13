import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Other pack sizes of an ingredient (ADR 0030): flour per 1 kg, 5 kg or 10 kg. The pack on the ingredient itself stays the first pack
 * and keeps pricing recipes; these rows are for ordering, which then picks the packs that cover a need with the least over.
 */
export const ingredientPacks = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("ingredient_packs")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("ingredient_id", "text", (c) => c.notNull().references("ingredients.id").onDelete("cascade"))
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("unit", "text", (c) => c.notNull())
      .addColumn("price_cents", "integer")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ingredient_packs_ingredient").on("ingredient_packs").columns(["company_id", "ingredient_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "ingredient_packs");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("ingredient_packs").ifExists().execute();
  },
});
