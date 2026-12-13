import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * What was looked up about a product in an outside food database (ADR 0028, phase 3), kept so a lookup works again when the
 * service is down or limited, and so a changed record can be seen. Only ever a suggestion: a person saves what they accept.
 * Also `ingredients.allergens_recheck_at`: set when a refreshed record lists an allergen the saved list lacks; it keeps the
 * saved list as it is and asks a person to look, and is cleared when the list changes or the person says it was checked.
 */
export const foodLookups = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("food_lookups")
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("source", "text", (c) => c.notNull())
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("fetched_at", "bigint", (c) => c.notNull())
      .addColumn("payload", "text", (c) => c.notNull())
      .addPrimaryKeyConstraint("food_lookups_pk", ["company_id", "source", "code"])
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "food_lookups");
    await db.schema.alterTable("ingredients").addColumn("allergens_recheck_at", "bigint").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").dropColumn("allergens_recheck_at").execute();
    await db.schema.dropTable("food_lookups").ifExists().execute();
  },
});
