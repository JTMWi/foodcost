import { join } from "node:path";
import { writeUpgradeCopy } from "@foodcost/backup";
import { migrateToLatest, MigrationFailedError, pendingMigrations, type Db } from "@foodcost/db";

/**
 * Updating the database when a new version starts. Before anything is changed, a SQLite database that already
 * holds data is copied whole to BACKUP_DIR/server (foodcost-before-upgrade-<date>-<time>.db, the newest three
 * are kept): the way back when an update goes wrong. A copy that can't be written stops the start, unless
 * UPGRADE_WITHOUT_COPY=1 says to go on without one. On PostgreSQL the database's own tool makes the copy
 * (`pg_dump`), from outside the app, and a failed update there leaves nothing behind at all.
 *
 * Every refusal is an UpgradeError whose message is written for whoever runs the server: what happened,
 * what was and wasn't changed, and what to do.
 */
export class UpgradeError extends Error {}

export interface UpgradeOptions {
  /** BACKUP_DIR. */
  backupDir: string;
  /** UPGRADE_WITHOUT_COPY=1: update even when the copy can't be written. */
  withoutCopy: boolean;
  log: (message: string, detail?: unknown) => void;
  now?: Date;
  /** For tests: the migrations to run instead of the app's own. */
  migrations?: Parameters<typeof migrateToLatest>[1];
}

export async function upgradeDatabase(db: Db, opts: UpgradeOptions): Promise<{ applied: string[]; copy: string | null }> {
  const folder = join(opts.backupDir, "server");
  const state = await pendingMigrations(db, opts.migrations);
  if (state.unknown.length)
    throw new UpgradeError(
      `This database was last used by a newer version of the app: it has the update step "${state.unknown[0]}", which this version ` +
        "does not know. Nothing was changed. Start the newer version again (its image tag), or, to really go back, stop the server and " +
        `put back the copy that was made before that update (foodcost-before-upgrade-... in ${folder}; see README.md, "Updating").`,
    );
  if (!state.pending.length) return { applied: [], copy: null };

  let copy: string | null = null;
  if (db.kind === "sqlite" && !state.isNew) {
    try {
      copy = (await writeUpgradeCopy(db, opts.backupDir, opts.now))!.path;
      opts.log("upgrade copy", { file: copy, steps: state.pending });
    } catch (e) {
      const why = (e as Error).message;
      if (!opts.withoutCopy)
        throw new UpgradeError(
          `The database needs an update (${state.pending.length} ${state.pending.length === 1 ? "step" : "steps"}), and the copy that is ` +
            `kept first could not be written to ${folder}: ${why}. Nothing was changed. Free up space there or make the folder writable, ` +
            "and start again. To update without a copy this once, start with UPGRADE_WITHOUT_COPY=1.",
        );
      opts.log(
        "warning",
        `No copy of the database could be kept before this update (${why}); going on because UPGRADE_WITHOUT_COPY is set.`,
      );
    }
  }

  try {
    await migrateToLatest(db, opts.migrations);
  } catch (e) {
    if (!(e instanceof MigrationFailedError)) throw e;
    const kept =
      db.kind === "sqlite"
        ? "Nothing of that step was kept; steps before it are in place, so starting this version again goes on from there."
        : "Nothing of this update was kept: the database is as it was.";
    const back = copy
      ? ` The database as it was before the update is in ${copy} (README.md, "Updating", says how to put it back).`
      : db.kind === "sqlite"
        ? " No copy was made before this update."
        : "";
    throw new UpgradeError(
      `${e.message}. ${kept}${back} Report this with the message above; the previous version still works with a database from before the update.`,
    );
  }
  return { applied: state.pending, copy };
}
