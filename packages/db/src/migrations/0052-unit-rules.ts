import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { UNIT_COLUMNS, unitsAllowed } from "../units.ts";

/**
 * The database itself refuses a unit it does not know (architecture audit, 11 Dec 2026). Until now only the app's
 * code checked units, so a row written another way (a restored backup, a script, a bug) could hold "kgs" and quietly
 * drop out of costing and stock.
 *
 * PostgreSQL: a CHECK on each unit column. It is added NOT VALID, so a database that already holds a wrong unit still
 * starts, and validated right away when no row breaks it. SQLite cannot add a CHECK to a table that exists without
 * making the table again, so there the same rule is two triggers per column (insert, and update of that column).
 * Either way a wrong unit that was already there stays until someone corrects it; nothing is rewritten.
 */
const list = (values: string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));
const ruleName = (table: string, column: string) => `${table}_${column}_known`;

export const unitRules = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    for (const col of UNIT_COLUMNS) {
      const name = ruleName(col.table, col.column);
      const allowed = list(unitsAllowed(col));
      if (kind === "postgres") {
        await sql`alter table ${sql.ref(col.table)} add constraint ${sql.ref(name)}
          check (${sql.ref(col.column)} is null or ${sql.ref(col.column)} in (${allowed})) not valid`.execute(db);
        const bad = await sql<{ n: number }>`select count(*)::int as n from ${sql.ref(col.table)}
          where ${sql.ref(col.column)} is not null and ${sql.ref(col.column)} not in (${allowed})`.execute(db);
        if (!bad.rows[0]?.n) await sql`alter table ${sql.ref(col.table)} validate constraint ${sql.ref(name)}`.execute(db);
      } else {
        const message = sql.raw(`'${col.table}.${col.column} is not a unit the app knows'`);
        await sql`create trigger ${sql.ref(`${name}_insert`)} before insert on ${sql.ref(col.table)}
          when new.${sql.ref(col.column)} is not null and new.${sql.ref(col.column)} not in (${allowed})
          begin select raise(abort, ${message}); end`.execute(db);
        await sql`create trigger ${sql.ref(`${name}_update`)} before update of ${sql.ref(col.column)} on ${sql.ref(col.table)}
          when new.${sql.ref(col.column)} is not null and new.${sql.ref(col.column)} not in (${allowed})
          begin select raise(abort, ${message}); end`.execute(db);
      }
    }
  },
  async down(db: Kysely<any>) {
    for (const col of UNIT_COLUMNS) {
      const name = ruleName(col.table, col.column);
      if (kind === "postgres") await sql`alter table ${sql.ref(col.table)} drop constraint if exists ${sql.ref(name)}`.execute(db);
      else {
        await sql`drop trigger if exists ${sql.ref(`${name}_insert`)}`.execute(db);
        await sql`drop trigger if exists ${sql.ref(`${name}_update`)}`.execute(db);
      }
    }
  },
});
