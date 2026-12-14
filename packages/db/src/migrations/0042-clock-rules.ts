import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Own-device clock-in rules (ADR 0029, phase 4): one JSON column on the site, like its opening hours. Null: no rule, so a signed-in
 * person may clock in from anywhere, as they could before. No secret is kept here (the NFC tag's key is a company setting).
 */
export const clockRules = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("sites").addColumn("clock_rules", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("sites").dropColumn("clock_rules").execute();
  },
});
