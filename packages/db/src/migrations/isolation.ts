import { sql, type Kysely } from "kysely";
import type { DbKind } from "../connect.ts";

/**
 * PostgreSQL only: rows are visible and writable only when their company_id
 * matches the company set for the current transaction (see withCompany).
 * With no company set, current_setting returns NULL and nothing matches, so
 * a query that forgets the company sees nothing instead of everything.
 * FORCE applies the rule to the table owner as well.
 */
export async function enableCompanyIsolation(db: Kysely<any>, table: string): Promise<void> {
  const t = sql.table(table);
  await sql`alter table ${t} enable row level security`.execute(db);
  await sql`alter table ${t} force row level security`.execute(db);
  await sql`create policy company_isolation on ${t}
    using (company_id = current_setting('app.company_id', true))
    with check (company_id = current_setting('app.company_id', true))`.execute(db);
}

/** Refuses UPDATE and DELETE on a table, in both databases. */
export async function makeAppendOnly(db: Kysely<any>, kind: DbKind, table: string): Promise<void> {
  const t = sql.table(table);
  if (kind === "postgres") {
    await sql`create or replace function refuse_change() returns trigger language plpgsql as $$
      begin raise exception '% is append-only', tg_table_name; end $$`.execute(db);
    await sql`create trigger ${sql.raw(`${table}_append_only`)} before update or delete on ${t}
      for each row execute function refuse_change()`.execute(db);
    return;
  }
  for (const op of ["update", "delete"]) {
    await sql`create trigger ${sql.raw(`${table}_no_${op}`)} before ${sql.raw(op)} on ${t}
      begin select raise(abort, ${sql.lit(`${table} is append-only`)}); end`.execute(db);
  }
}
