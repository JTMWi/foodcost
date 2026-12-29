import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Partner hooks, phase 1 (ADR 0049): `partners` is an outside program the business chose to tell about what happens (an order sent, a dish
 * ready, a sale closed). `secret_sealed` signs every message; `previous_secret_sealed` stays valid until `previous_until` after a new
 * secret was made. `events` is a JSON list of event names, `site_ids` a JSON list of sites or null for all. `partner_deliveries` is the
 * queue and the log in one: a message waiting to go, or how it went; the body is what was sent, with no personal data.
 * `partners.hooks` (phase 3) is a JSON list of the questions a till may ask this partner: `{ id, kind, label, mustAnswer }`; null = none.
 */
const TABLES = ["partners", "partner_deliveries"] as const;

export const partners = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("partners")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("url", "text", (c) => c.notNull())
      .addColumn("secret_sealed", "text", (c) => c.notNull())
      .addColumn("previous_secret_sealed", "text")
      .addColumn("previous_until", "bigint")
      .addColumn("events", "text", (c) => c.notNull())
      .addColumn("site_ids", "text")
      .addColumn("hooks", "text")
      .addColumn("enabled", "integer", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("partners_company").on("partners").columns(["company_id", "created_at"]).execute();

    await db.schema
      .createTable("partner_deliveries")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("partner_id", "text", (c) => c.notNull().references("partners.id").onDelete("cascade"))
      .addColumn("event", "text", (c) => c.notNull())
      .addColumn("event_id", "text", (c) => c.notNull())
      .addColumn("body", "text", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("attempts", "integer", (c) => c.notNull())
      .addColumn("next_try_at", "bigint", (c) => c.notNull())
      .addColumn("last_status", "integer")
      .addColumn("last_error", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("sent_at", "bigint")
      .addUniqueConstraint("partner_deliveries_one", ["company_id", "partner_id", "event_id"])
      .execute();
    await db.schema.createIndex("partner_deliveries_due").on("partner_deliveries").columns(["status", "next_try_at"]).execute();
    await db.schema
      .createIndex("partner_deliveries_partner")
      .on("partner_deliveries")
      .columns(["company_id", "partner_id", "created_at"])
      .execute();
    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
