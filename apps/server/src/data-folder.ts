import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Whether the server can write in its data folder, checked before the database is opened: SQLite's own
 * complaint ("unable to open database file", error 14) says nothing about why. Null when it can; otherwise
 * what to tell whoever started the server. The usual cause is a folder from the host (`./data:/data`) that
 * belongs to root, while the server in the image runs as an ordinary user.
 */
export function dataFolderProblem(dir: string): string | null {
  const probe = resolve(dir, `.write-test-${process.pid}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(probe, "");
    rmSync(probe, { force: true });
    return null;
  } catch (e) {
    const uid = process.getuid?.();
    const gid = process.getgid?.();
    const who = uid === undefined ? "" : ` (user ${uid})`;
    const fix =
      uid === undefined
        ? "Give the account that runs the server the right to write there."
        : `On the machine that runs it, give the folder to that user, for example: sudo chown -R ${uid}:${gid ?? uid} ./data  Then start the server again.`;
    return `The data folder ${dir} can't be written by the server${who}: ${(e as Error).message}. The database, the settings file and the backups are kept there. ${fix}`;
  }
}
