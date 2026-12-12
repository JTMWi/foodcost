import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * What the checks of shift planning need to know (plan phase 3, ADR 0020):
 * - staff_documents: a paper about a person that covers dates: a student contract, an enrolment certificate, a
 *   flexi-job framework agreement, the RSZ's OK for a flexi-job in a quarter, or any other contract. The checks
 *   only need the kind and the dates; the paper itself is optional.
 * - staff_files: the uploaded paper of a document, its bytes sealed with the server's key.
 * - student_years: per student and year, the hours already used with other employers (typed over from
 *   Student@work) and whether hours past the yearly limit are accepted at ordinary contributions.
 * - shifts.override: who let a blocked shift through, when, why and for which checks (JSON).
 * - dimona_declarations: the table was made for declarations the app files itself; until it does, a row is a
 *   declaration a person filed by hand. `line_key` names the line of the list it answers, `staff_id` whose it is.
 */
const TABLES = ["staff_documents", "staff_files", "student_years"];

export const checks = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("staff_documents")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("valid_from", "text", (c) => c.notNull())
      .addColumn("valid_to", "text")
      .addColumn("note", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("staff_documents_staff").on("staff_documents").columns(["company_id", "staff_id", "kind"]).execute();

    await db.schema
      .createTable("staff_files")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("document_id", "text", (c) => c.notNull().references("staff_documents.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("mime", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("data", kind === "postgres" ? "bytea" : "blob", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("staff_files_document").on("staff_files").columns(["company_id", "document_id"]).execute();

    await db.schema
      .createTable("student_years")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("year", "integer", (c) => c.notNull())
      .addColumn("hours_elsewhere", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("ordinary", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .addUniqueConstraint("student_years_one", ["staff_id", "year"])
      .execute();
    await db.schema.createIndex("student_years_company").on("student_years").column("company_id").execute();

    await db.schema.alterTable("shifts").addColumn("override", "text").execute();
    await db.schema.alterTable("dimona_declarations").addColumn("line_key", "text").execute();
    await db.schema.alterTable("dimona_declarations").addColumn("staff_id", "text").execute();
    await db.schema.alterTable("dimona_declarations").addColumn("filed_by", "text").execute();
    await db.schema.createIndex("dimona_line").on("dimona_declarations").columns(["company_id", "line_key"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    await db.schema.dropIndex("dimona_line").ifExists().execute();
    for (const col of ["filed_by", "staff_id", "line_key"]) await db.schema.alterTable("dimona_declarations").dropColumn(col).execute();
    await db.schema.alterTable("shifts").dropColumn("override").execute();
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
