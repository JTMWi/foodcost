import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { InputError } from "@foodcost/kitchen";
import { PART_LETTER, PARTS, type Part } from "./parts.ts";

/**
 * Backup files on the server: one folder per company under BACKUP_DIR, one
 * file per backup, named foodcost-<kind>-<yyyymmdd>-<hhmmss>.zip (".zip.enc"
 * when encrypted). A backup of parts is foodcost-part-<letters>-..., one letter per part (`PART_LETTER`): the
 * name only says what to expect, the file itself says what it holds. Names are checked against NAME_RE before any
 * path is built.
 */
export const NAME_RE = /^foodcost-(auto|manual|pre-restore|part-[a-z]{1,7})-\d{8}-\d{6}\.(zip|zip\.enc)$/;
export type BackupKind = "auto" | "manual" | "pre-restore" | "part";
export interface BackupFile {
  name: string;
  kind: BackupKind;
  /** For a backup of parts: the parts its name says it holds. */
  parts?: Part[];
  encrypted: boolean;
  size: number;
  at: number;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const stamp = (d: Date) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

function folder(root: string, companyId: string): string {
  if (!/^[\w-]{1,64}$/.test(companyId)) throw new Error("Bad company id for a backup folder.");
  return join(root, companyId);
}

export function checkName(name: unknown): string {
  const n = String(name ?? "");
  if (!NAME_RE.test(n)) throw new InputError("That isn't the name of a backup file.", "file");
  return n;
}

export function fileInfo(name: string, size: number, at: number): BackupFile {
  const m = NAME_RE.exec(name)!;
  const encrypted = m[2] === "zip.enc";
  if (!m[1]!.startsWith("part-")) return { name, kind: m[1] as BackupKind, encrypted, size, at };
  const letters = m[1]!.slice(5);
  return { name, kind: "part", parts: PARTS.filter((p) => letters.includes(PART_LETTER[p])), encrypted, size, at };
}

/** Newest first. */
export function listBackupFiles(root: string, companyId: string): BackupFile[] {
  const dir = folder(root, companyId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .map((f) => {
      const st = statSync(join(dir, f));
      return fileInfo(f, st.size, st.mtimeMs);
    })
    .sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
}

/** Writes through a temporary file, so a half-written backup never has a backup's name. */
export function writeBackupFile(
  root: string,
  companyId: string,
  kind: BackupKind,
  bytes: Buffer,
  encrypted: boolean,
  now = new Date(),
  parts: readonly Part[] | null = null,
): BackupFile {
  const dir = folder(root, companyId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let name = "";
  // Two backups in one second: use the next second's name.
  for (let n = 0; !name || existsSync(join(dir, name)); n++)
    name = `foodcost-${parts ? `part-${parts.map((p) => PART_LETTER[p]).join("")}` : kind}-${stamp(new Date(now.getTime() + n * 1000))}${encrypted ? ".zip.enc" : ".zip"}`;
  const p = join(dir, name);
  // Flushed to the disk before it gets its name: after a power cut the name never points at an empty file.
  const fd = openSync(`${p}.tmp`, "w", 0o600);
  try {
    for (let done = 0; done < bytes.length;) done += writeSync(fd, bytes, done);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(`${p}.tmp`, p);
  try {
    // The folder too, so the new name itself is on the disk. Not every file system allows it.
    const dfd = openSync(dir, "r");
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {
    /* the file itself is flushed */
  }
  return fileInfo(name, bytes.length, Date.now());
}

/** Removes a backup file that turned out bad; quiet when it is already gone. */
export function discardBackupFile(root: string, companyId: string, name: string): void {
  try {
    unlinkSync(join(folder(root, companyId), checkName(name)));
  } catch {
    /* already gone */
  }
}

export function readBackupFile(root: string, companyId: string, name: unknown): Buffer {
  const p = join(folder(root, companyId), checkName(name));
  if (!existsSync(p)) throw new InputError("That backup doesn't exist (any more).", "file");
  return readFileSync(p);
}

/** Keeps a file fetched from another location; refuses to overwrite one that is already here. */
export function saveFetchedFile(root: string, companyId: string, name: unknown, bytes: Buffer): BackupFile {
  const n = checkName(name);
  const dir = folder(root, companyId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, n);
  if (existsSync(p)) throw new InputError("That file is already on this server.", "file");
  writeFileSync(p, bytes, { mode: 0o600 });
  return fileInfo(n, bytes.length, Date.now());
}

export function deleteBackupFile(root: string, companyId: string, name: unknown): void {
  const p = join(folder(root, companyId), checkName(name));
  if (!existsSync(p)) throw new InputError("That backup doesn't exist (any more).", "file");
  unlinkSync(p);
}

/** Keeps the newest `keep` nightly backups and the newest 5 safety copies; manual backups and backups of parts stay until deleted. */
export function pruneBackupFiles(root: string, companyId: string, keep: number): string[] {
  const files = listBackupFiles(root, companyId);
  const drop = [
    ...files.filter((f) => f.kind === "auto").slice(Math.max(1, keep)),
    ...files.filter((f) => f.kind === "pre-restore").slice(5),
  ];
  for (const f of drop) {
    try {
      unlinkSync(join(folder(root, companyId), f.name));
    } catch {
      /* already gone */
    }
  }
  return drop.map((f) => f.name);
}
