import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Open bottles and kegs (ADR 0045, step 2). A count can be an estimate ("about half a bottle"): the place's level then says so until
 * the next exact count (`stock_levels.estimated`, 0/1). An item can say how much one glass or measure is (`serving_size`, in the item's
 * unit) and how much of a keg or open bottle is lost to foam, spills and the last dregs (`loss_percent`), so the screens can say how
 * many drinks are left. Both are optional; an item that sets neither works as before.
 */
export const openContainers = (kind: DbKind): Migration => {
  const real = kind === "postgres" ? "double precision" : "real";
  return {
    async up(db: Kysely<any>) {
      await db.schema.alterTable("stock_items").addColumn("serving_size", real).execute();
      await db.schema.alterTable("stock_items").addColumn("loss_percent", real).execute();
      await db.schema
        .alterTable("stock_levels")
        .addColumn("estimated", "integer", (c) => c.notNull().defaultTo(0))
        .execute();
    },
    async down(db: Kysely<any>) {
      await db.schema.alterTable("stock_levels").dropColumn("estimated").execute();
      await db.schema.alterTable("stock_items").dropColumn("loss_percent").execute();
      await db.schema.alterTable("stock_items").dropColumn("serving_size").execute();
    },
  };
};
