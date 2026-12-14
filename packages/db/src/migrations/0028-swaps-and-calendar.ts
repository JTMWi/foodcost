import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Shift swaps and calendar feeds (ADR 0026).
 * - shift_swaps: a person offers a shift they were told to give away (to anyone who can do it, or to a named
 *   colleague) or to swap for a colleague's shift. A colleague says yes, a planner answers. Offers end at the shift's
 *   start. status: open, taken (a colleague said yes, a planner has to answer), approved, refused, withdrawn, expired.
 * - calendar_feeds: one private calendar address per person. Only a hash of the secret is kept; making a new
 *   address replaces the old one.
 */
const TABLES = ["shift_swaps", "calendar_feeds"];

export const swapsAndCalendar = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("shift_swaps")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("shift_id", "text", (c) => c.notNull().references("shifts.id").onDelete("cascade"))
      .addColumn("from_staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("to_staff_id", "text", (c) => c.references("staff.id").onDelete("cascade"))
      .addColumn("swap_shift_id", "text", (c) => c.references("shifts.id").onDelete("cascade"))
      .addColumn("taker_staff_id", "text", (c) => c.references("staff.id").onDelete("cascade"))
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("answer", "text")
      .addColumn("decided_by", "text")
      .addColumn("decided_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("shift_swaps_open").on("shift_swaps").columns(["company_id", "status"]).execute();
    await db.schema.createIndex("shift_swaps_shift").on("shift_swaps").column("shift_id").execute();

    await db.schema
      .createTable("calendar_feeds")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("secret_hash", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addUniqueConstraint("calendar_feeds_person", ["staff_id"])
      .addUniqueConstraint("calendar_feeds_secret", ["secret_hash"])
      .execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
