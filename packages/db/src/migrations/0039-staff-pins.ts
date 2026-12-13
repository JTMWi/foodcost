import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The PIN kiosk (ADR 0029, phase 3). `staff_pins`: one row per person with a PIN, kept only as a salted PBKDF2 verifier, never the PIN.
 * The row also counts wrong tries and says until when the person is locked at every kiosk. `devices.queue_count` and `queue_oldest`
 * are what a kiosk last said about punches it holds unsent (offline use), shown in the back office.
 */
export const staffPins = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("staff_pins")
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("salt", "text", (c) => c.notNull())
      .addColumn("verifier", "text", (c) => c.notNull())
      .addColumn("iterations", "integer", (c) => c.notNull())
      .addColumn("digits", "integer", (c) => c.notNull())
      .addColumn("must_change", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("set_at", "bigint", (c) => c.notNull())
      .addColumn("failed_count", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("locked_until", "bigint")
      .addPrimaryKeyConstraint("staff_pins_pk", ["company_id", "staff_id"])
      .execute();
    await db.schema.alterTable("devices").addColumn("queue_count", "integer").execute();
    await db.schema.alterTable("devices").addColumn("queue_oldest", "bigint").execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "staff_pins");
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("devices").dropColumn("queue_oldest").execute();
    await db.schema.alterTable("devices").dropColumn("queue_count").execute();
    await db.schema.dropTable("staff_pins").ifExists().execute();
  },
});
