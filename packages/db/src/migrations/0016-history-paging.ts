import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/** The change history is listed one save (batch) at a time: this index finds a save's rows and the newest saves. */
export const historyPaging = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.createIndex("changes_batch").on("changes").columns(["company_id", "batch_id", "seq"]).execute();
    // Trimming old history (see pruneChanges) looks for rows by age.
    await db.schema.createIndex("changes_at").on("changes").columns(["company_id", "at"]).execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.dropIndex("changes_at").ifExists().execute();
    await db.schema.dropIndex("changes_batch").ifExists().execute();
  },
});
