import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * The wait time screen (John, 1 Jan 2027): a kitchen order may be put on it (`board`), with a number the business day gives out one by
 * one (`board_number`) and, when the guest gave one, a first name (`board_name`). `handed_at` is when someone gave the order to the guest.
 * An order booked before this existed is on no board.
 */
export const waitBoard = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("kitchen_orders")
      .addColumn("board", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.alterTable("kitchen_orders").addColumn("board_number", "integer").execute();
    await db.schema.alterTable("kitchen_orders").addColumn("board_name", "text").execute();
    await db.schema.alterTable("kitchen_orders").addColumn("handed_at", "bigint").execute();
  },
  async down(db: Kysely<any>) {
    for (const c of ["handed_at", "board_name", "board_number", "board"])
      await db.schema.alterTable("kitchen_orders").dropColumn(c).execute();
  },
});
