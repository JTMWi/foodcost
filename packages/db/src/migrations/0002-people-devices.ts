import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

export const peopleAndDevices = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("staff")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("user_id", "text")
      .addColumn("display_name", "text", (c) => c.notNull())
      .addColumn("legal_name", "text")
      .addColumn("email", "text")
      .addColumn("phone", "text")
      .addColumn("birth_date", "text")
      .addColumn("nationality", "text")
      .addColumn("national_number_sealed", "text")
      .addColumn("iban_sealed", "text")
      .addColumn("address_sealed", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("staff_company").on("staff").column("company_id").execute();
    await db.schema.createIndex("staff_user").on("staff").columns(["company_id", "user_id"]).unique().execute();

    await db.schema
      .createTable("employment_contracts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.references("sites.id"))
      .addColumn("joint_committee", "text")
      .addColumn("worker_type", "text", (c) => c.notNull().check(sql`worker_type in ('OTH', 'FLX', 'STU', 'EXT')`))
      .addColumn("starts_on", "text", (c) => c.notNull())
      .addColumn("ends_on", "text")
      .addColumn("weekly_minutes", "integer")
      .addColumn("hourly_wage_cents", "integer")
      .addColumn("function_class", "text")
      .addColumn("written", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("flexi_agreement_signed_on", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addCheckConstraint("contract_dates", sql`ends_on is null or ends_on >= starts_on`)
      .execute();
    await db.schema.createIndex("contracts_staff").on("employment_contracts").columns(["company_id", "staff_id", "starts_on"]).execute();

    await db.schema
      .createTable("dimona_declarations")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id"))
      .addColumn("contract_id", "text", (c) => c.notNull().references("employment_contracts.id"))
      .addColumn("kind", "text", (c) => c.notNull().check(sql`kind in ('in', 'out', 'update', 'cancel', 'daily')`))
      .addColumn("payload", "text", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull().check(sql`status in ('pending', 'sent', 'A', 'W', 'B', 'S', 'error')`))
      .addColumn("rsz_declaration_id", "text")
      .addColumn("period_id", "text")
      .addColumn("answer", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("sent_at", "bigint")
      .addColumn("answered_at", "bigint")
      .execute();
    await db.schema.createIndex("dimona_contract").on("dimona_declarations").columns(["company_id", "contract_id", "created_at"]).execute();
    await db.schema.createIndex("dimona_open").on("dimona_declarations").columns(["company_id", "status"]).execute();

    await db.schema
      .createTable("devices")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull().check(sql`kind in ('kds', 'pos', 'terminal', 'other')`))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("last_seen_at", "bigint")
      .addColumn("revoked_at", "bigint")
      .execute();
    await db.schema.createIndex("devices_site").on("devices").columns(["company_id", "site_id"]).execute();

    await db.schema
      .createTable("device_tokens")
      .addColumn("token_hash", "text", (c) => c.primaryKey())
      .addColumn("prefix", "text", (c) => c.notNull())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("device_id", "text", (c) => c.notNull().references("devices.id").onDelete("cascade"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("revoked_at", "bigint")
      .execute();

    if (kind === "postgres")
      for (const t of ["staff", "employment_contracts", "dimona_declarations", "devices"]) await enableCompanyIsolation(db, t);
  },

  async down(db: Kysely<any>) {
    for (const t of ["device_tokens", "devices", "dimona_declarations", "employment_contracts", "staff"])
      await db.schema.dropTable(t).ifExists().execute();
  },
});
