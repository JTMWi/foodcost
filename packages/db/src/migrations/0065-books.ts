import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Accounting, phase 1 (ADR 0035): the books of a business. Accounts (the chart), journals, financial years, and
 * entries with their lines. An entry is a draft until it is posted; from then on the database itself refuses any
 * change to it or to its lines, as it does for `events`: a mistake is put right with a new entry that reverses it.
 * A posted entry has a number that runs without gaps per journal and financial year (the unique index holds it).
 * Amounts are whole cents; a line is a debit or a credit, never both.
 */
const TABLES = ["ledger_accounts", "ledger_journals", "ledger_years", "ledger_entries", "ledger_lines"] as const;

export const books = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("ledger_accounts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_accounts_code").on("ledger_accounts").columns(["company_id", "code"]).unique().execute();

    await db.schema
      .createTable("ledger_journals")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_journals_code").on("ledger_journals").columns(["company_id", "code"]).unique().execute();

    await db.schema
      .createTable("ledger_years")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("start_date", "text", (c) => c.notNull())
      .addColumn("end_date", "text", (c) => c.notNull())
      .addColumn("closed_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_years_start").on("ledger_years").columns(["company_id", "start_date"]).unique().execute();

    await db.schema
      .createTable("ledger_entries")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("journal_id", "text", (c) => c.notNull().references("ledger_journals.id"))
      .addColumn("year_id", "text", (c) => c.notNull().references("ledger_years.id"))
      .addColumn("date", "text", (c) => c.notNull())
      .addColumn("number", "integer")
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("description", "text", (c) => c.notNull())
      .addColumn("reverses_id", "text")
      .addColumn("source", "text", (c) => c.notNull())
      .addColumn("source_id", "text")
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("posted_by", "text")
      .addColumn("posted_at", "bigint")
      .execute();
    // Drafts have no number, and both databases let any number of rows without one stand side by side.
    await db.schema
      .createIndex("ledger_entries_number")
      .on("ledger_entries")
      .columns(["company_id", "journal_id", "year_id", "number"])
      .unique()
      .execute();
    await db.schema.createIndex("ledger_entries_date").on("ledger_entries").columns(["company_id", "date"]).execute();

    await db.schema
      .createTable("ledger_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("entry_id", "text", (c) => c.notNull().references("ledger_entries.id"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("account_id", "text", (c) => c.notNull().references("ledger_accounts.id"))
      .addColumn("debit_cents", "bigint", (c) => c.notNull())
      .addColumn("credit_cents", "bigint", (c) => c.notNull())
      .addColumn("description", "text")
      .addColumn("vat_code", "text")
      .addColumn("site_id", "text")
      .execute();
    await db.schema.createIndex("ledger_lines_entry").on("ledger_lines").columns(["company_id", "entry_id"]).execute();
    await db.schema.createIndex("ledger_lines_account").on("ledger_lines").columns(["company_id", "account_id"]).execute();

    if (kind === "postgres") {
      for (const t of TABLES) await enableCompanyIsolation(db, t);
      await sql`create or replace function refuse_posted_entry() returns trigger language plpgsql as $$
        begin
          if old.status = 'posted' then raise exception 'a posted entry cannot be changed'; end if;
          if tg_op = 'DELETE' then return old; end if;
          return new;
        end $$`.execute(db);
      await sql`create trigger ledger_entries_locked before update or delete on ledger_entries
        for each row execute function refuse_posted_entry()`.execute(db);
      await sql`create or replace function refuse_posted_line() returns trigger language plpgsql as $$
        declare eid text;
        begin
          if tg_op = 'INSERT' then eid := new.entry_id; else eid := old.entry_id; end if;
          if exists (select 1 from ledger_entries where id = eid and status = 'posted') then
            raise exception 'the lines of a posted entry cannot be changed';
          end if;
          if tg_op = 'DELETE' then return old; end if;
          return new;
        end $$`.execute(db);
      await sql`create trigger ledger_lines_locked before insert or update or delete on ledger_lines
        for each row execute function refuse_posted_line()`.execute(db);
      return;
    }
    for (const op of ["update", "delete"])
      await sql`create trigger ${sql.raw(`ledger_entries_no_${op}`)} before ${sql.raw(op)} on ledger_entries
        when old.status = 'posted'
        begin select raise(abort, 'a posted entry cannot be changed'); end`.execute(db);
    for (const [op, row] of [
      ["insert", "new"],
      ["update", "old"],
      ["delete", "old"],
    ] as const)
      await sql`create trigger ${sql.raw(`ledger_lines_no_${op}`)} before ${sql.raw(op)} on ledger_lines
        when (select status from ledger_entries where id = ${sql.raw(row)}.entry_id) = 'posted'
        begin select raise(abort, 'the lines of a posted entry cannot be changed'); end`.execute(db);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
    if (kind === "postgres") {
      await sql`drop function if exists refuse_posted_entry()`.execute(db);
      await sql`drop function if exists refuse_posted_line()`.execute(db);
    }
  },
});
