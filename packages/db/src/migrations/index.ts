import { Migrator, type Migration, type MigrationResultSet } from "kysely/migration";
import type { Db, DbKind } from "../connect.ts";
import { foundation } from "./0001-foundation.ts";
import { staffAndDevices } from "./0002-staff-devices.ts";

/** Migrations in order. Names sort, so keep the number prefix. Never edit one that has shipped: add a new one. */
export function migrations(kind: DbKind): Record<string, Migration> {
  return {
    "0001-foundation": foundation(kind),
    "0002-staff-devices": staffAndDevices(kind),
  };
}

export async function migrateToLatest(db: Db): Promise<MigrationResultSet> {
  const migrator = new Migrator({
    db: db.kysely,
    provider: { getMigrations: async () => migrations(db.kind) },
  });
  const result = await migrator.migrateToLatest();
  if (result.error) throw result.error instanceof Error ? result.error : new Error(String(result.error));
  return result;
}
