import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

export const history = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("changes")
      .addColumn("seq", kind === "postgres" ? "bigserial" : "integer", (c) =>
        kind === "postgres" ? c.primaryKey() : c.primaryKey().autoIncrement(),
      )
      .addColumn("id", "text", (c) => c.notNull().unique())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("batch_id", "text", (c) => c.notNull())
      .addColumn("user_id", "text")
      .addColumn("source", "text", (c) => c.notNull().check(sql`source in ('app', 'import', 'device', 'undo', 'system')`))
      .addColumn("entity", "text", (c) => c.notNull())
      .addColumn("entity_id", "text", (c) => c.notNull())
      .addColumn("op", "text", (c) => c.notNull().check(sql`op in ('create', 'update', 'delete')`))
      .addColumn("label", "text", (c) => c.notNull())
      .addColumn("before", "text")
      .addColumn("after", "text")
      .addColumn("reverts", "text")
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("changes_company_seq").on("changes").columns(["company_id", "seq"]).execute();
    await db.schema.createIndex("changes_entity").on("changes").columns(["company_id", "entity", "entity_id", "seq"]).execute();
    await db.schema.createIndex("changes_reverts").on("changes").columns(["company_id", "reverts"]).execute();

    // History may be trimmed after the retention period, but never rewritten.
    if (kind === "postgres") {
      await sql`create or replace function refuse_change() returns trigger language plpgsql as $$
        begin raise exception '% is append-only', tg_table_name; end $$`.execute(db);
      await sql`create trigger changes_no_update before update on changes for each row execute function refuse_change()`.execute(db);
      await enableCompanyIsolation(db, "changes");
    } else {
      await sql`create trigger changes_no_update before update on changes
        begin select raise(abort, 'changes is append-only'); end`.execute(db);
    }
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("changes").ifExists().execute();
  },
});
