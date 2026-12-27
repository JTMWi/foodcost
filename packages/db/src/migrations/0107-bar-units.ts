import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { ALL_UNIT_COLUMNS, UNIT_NAMES, unitsAllowed } from "../units.ts";

/**
 * Bar units: centilitre (`cl`) and decilitre (`dl`), the way drinks are poured and sold in Belgium. The unit rules of
 * migration 0052 (and the two later tables that copied them) were made from the shorter list, so each is made again from
 * `UNIT_NAMES`. Nothing is rewritten: a row keeps the unit it has. The rules are named as the earlier migrations named them.
 */
const NEW_UNITS = ["cl", "dl"];
// The two later tables named their rule after the column "unit"/"pack_unit" differently from 0052's pattern.
const ruleName = (table: string, column: string) =>
  table === "price_request_lines" || table === "price_request_answers" ? `${table}_unit_known` : `${table}_${column}_known`;

async function remake(db: Kysely<any>, kind: DbKind, names: readonly string[]) {
  for (const col of ALL_UNIT_COLUMNS) {
    const name = ruleName(col.table, col.column);
    const allowed = sql.raw(
      unitsAllowed(col)
        .filter((u) => names.includes(u) || u === "serving")
        .map((u) => `'${u}'`)
        .join(", "),
    );
    const message = sql.raw(`'${col.table}.${col.column} is not a unit the app knows'`);
    if (kind === "postgres") {
      await sql`alter table ${sql.ref(col.table)} drop constraint if exists ${sql.ref(name)}`.execute(db);
      await sql`alter table ${sql.ref(col.table)} add constraint ${sql.ref(name)}
        check (${sql.ref(col.column)} is null or ${sql.ref(col.column)} in (${allowed})) not valid`.execute(db);
      const bad = await sql<{ n: number }>`select count(*)::int as n from ${sql.ref(col.table)}
        where ${sql.ref(col.column)} is not null and ${sql.ref(col.column)} not in (${allowed})`.execute(db);
      if (!bad.rows[0]?.n) await sql`alter table ${sql.ref(col.table)} validate constraint ${sql.ref(name)}`.execute(db);
    } else {
      await sql`drop trigger if exists ${sql.ref(`${name}_insert`)}`.execute(db);
      await sql`drop trigger if exists ${sql.ref(`${name}_update`)}`.execute(db);
      await sql`create trigger ${sql.ref(`${name}_insert`)} before insert on ${sql.ref(col.table)}
        when new.${sql.ref(col.column)} is not null and new.${sql.ref(col.column)} not in (${allowed})
        begin select raise(abort, ${message}); end`.execute(db);
      await sql`create trigger ${sql.ref(`${name}_update`)} before update of ${sql.ref(col.column)} on ${sql.ref(col.table)}
        when new.${sql.ref(col.column)} is not null and new.${sql.ref(col.column)} not in (${allowed})
        begin select raise(abort, ${message}); end`.execute(db);
    }
  }
}

export const barUnits = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await remake(db, kind, UNIT_NAMES);
  },
  async down(db: Kysely<any>) {
    await remake(
      db,
      kind,
      UNIT_NAMES.filter((u) => !NEW_UNITS.includes(u)),
    );
  },
});
