import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The guest's confirmation of a big reward (ADR 0040, L4): `loyalty_programs.confirm_from` is the reward size (counted in the reward's own
 * unit) from which the guest must confirm on their own page, 0 = never; `loyalty_asks` is the short-lived ask a staff member makes and the
 * guest answers. An ask holds no personal data and is changed in place (waiting, confirmed, declined, cancelled, used).
 */
export const loyaltyConfirm = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("loyalty_programs")
      .addColumn("confirm_from", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .createTable("loyalty_asks")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("guest_id", "text", (c) => c.notNull().references("loyalty_guests.id"))
      .addColumn("reward_id", "text", (c) => c.notNull())
      .addColumn("site_id", "text")
      .addColumn("staff_user_id", "text")
      .addColumn("state", "text", (c) => c.notNull().defaultTo("waiting"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("expires_at", "bigint", (c) => c.notNull())
      .addColumn("answered_at", "bigint")
      .execute();
    await db.schema.createIndex("loyalty_asks_guest").on("loyalty_asks").columns(["company_id", "guest_id", "state"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "loyalty_asks");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("loyalty_asks").ifExists().execute();
    await db.schema.alterTable("loyalty_programs").dropColumn("confirm_from").execute();
  },
});
