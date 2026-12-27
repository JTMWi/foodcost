import { migrations, type CompanyScope } from "@foodcost/db";
import { readZip, writeZip } from "@foodcost/importer";
import { InputError } from "@foodcost/kitchen";
import { decryptBackup, encryptBackup, isEncrypted } from "./crypt.ts";
import { narrowBundle, PARTS, tablesOf, type Part } from "./parts.ts";
import { BACKED_UP_SETTINGS, BACKUP_TABLES, COLUMNS, SCREEN_STATE, type BackupTable } from "./tables.ts";

/**
 * A backup in memory: every backed-up row of one company, pictures apart.
 * On disk it is a zip with backup.json, one entry per picture (images/<id>)
 * and one per picture of a task (task-media/<id>), encrypted when the company
 * set a passphrase.
 */
export type Row = Record<string, unknown>;
export interface BackupMeta {
  format: "foodcost-backup";
  /** 2: a backup of everything. 3: a backup of some parts, named in `parts`; a server from before parts refuses it. */
  version: 2 | 3;
  /** The parts this backup holds; left out for a backup of everything. */
  parts?: Part[];
  /** Number of database migrations when it was made; a backup from a newer app is refused. */
  schema: number;
  createdAt: number;
  company: { id: string; name: string; currency: string; pricesIncludeTax: boolean };
}
export interface Bundle {
  meta: BackupMeta;
  tables: Record<BackupTable, Row[]>;
  /** Picture bytes by image id; the images rows carry everything else. */
  pictures: Map<string, Buffer>;
  /** The pictures of tasks, by `task_media` id. Videos are never in a backup; older files have neither. */
  media: Map<string, Buffer>;
  /** The kept papers of suppliers, by `supplier_papers` id; older files have none. */
  papers: Map<string, Buffer>;
  /** The photos of rental bookings and damage, by `rental_files` id; older files have none. */
  rentalFiles: Map<string, Buffer>;
  /** Tables the file does not mention at all (it was made before they were in backups); left out for a backup just gathered. */
  absent?: BackupTable[];
  /**
   * What the change history says about ingredients (their prices over time). Optional: older files have none.
   * The rest of the change history stays with the server.
   */
  priceHistory?: Row[];
}

/** The columns of one history row that go into a backup. */
export const HISTORY_COLUMNS = ["id", "user_id", "source", "entity_id", "op", "label", "before", "after", "reverts", "at"] as const;

export const FORMAT = "foodcost-backup";
/** Largest backup file that can be uploaded for a restore. */
export const BACKUP_UPLOAD_MAX = 256 * 1024 * 1024;
export const SCHEMA = Object.keys(migrations("sqlite")).length;
const MAX_JSON = 512 * 1024 * 1024;

type Loose = { selectFrom(t: string): { select(cols: string[]): { execute(): Promise<Row[]> } } };

/** Reads a backup of everything, or of `parts` only (what the other parts hold is never read). */
export async function gatherBackup(
  scope: CompanyScope,
  company: BackupMeta["company"],
  now = Date.now(),
  parts: Part[] | null = null,
): Promise<Bundle> {
  const q = scope as unknown as Loose;
  const tables = {} as Record<BackupTable, Row[]>;
  const pictures = new Map<string, Buffer>();
  const media = new Map<string, Buffer>();
  const papers = new Map<string, Buffer>();
  const rentalFiles = new Map<string, Buffer>();
  const screens = new Set<string>();
  const wanted = new Set(tablesOf(parts));
  for (const t of BACKUP_TABLES) {
    if (!wanted.has(t)) {
      tables[t] = [];
      continue;
    }
    let rows =
      t === "task_media"
        ? // Pictures only, and a video's bytes are never read for a backup.
          ((await scope
            .selectFrom("task_media")
            .select([...COLUMNS.task_media] as never)
            .where("mime", "like", "image/%")
            .execute()) as Row[])
        : await q
            .selectFrom(t)
            .select([...COLUMNS[t]])
            .execute();
    if (t === "task_media")
      rows = rows.map(({ data, ...r }) => {
        media.set(String(r.id), Buffer.from(data as Uint8Array));
        return r;
      });
    // Screens that are paired now, without what they are doing; a till hub is never a screen and has no place in the file.
    if (t === "devices") {
      rows = rows.filter(isScreen).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !isScreenState(k))));
      for (const r of rows) screens.add(String(r.id));
    }
    if (t === "display_slides") rows = rows.filter((r) => screens.has(String(r.device_id)));
    if (t === "company_settings") rows = rows.filter((r) => BACKED_UP_SETTINGS.includes(String(r.key)));
    if (t === "rental_files")
      for (const f of (await scope.selectFrom("rental_files").select(["id", "data"]).execute()) as { id: string; data: Uint8Array }[])
        rentalFiles.set(String(f.id), Buffer.from(f.data));
    if (t === "supplier_papers")
      rows = rows.map(({ data, ...r }) => {
        papers.set(String(r.id), Buffer.from(data as Uint8Array));
        return r;
      });
    if (t === "images")
      rows = rows.map(({ data, ...r }) => {
        pictures.set(String(r.id), Buffer.from(data as Uint8Array));
        return r;
      });
    tables[t] = rows;
  }
  const history =
    !parts || parts.includes("inventory")
      ? await scope
          .selectFrom("changes")
          .select([...HISTORY_COLUMNS])
          .where("entity", "=", "ingredients")
          .orderBy("seq")
          .execute()
      : [];
  const priceHistory = history.map((r) => ({ ...r, at: Number(r.at) }));
  const all: Bundle = {
    meta: { format: FORMAT, version: 2, schema: SCHEMA, createdAt: now, company },
    tables,
    pictures,
    media,
    papers,
    rentalFiles,
    priceHistory,
  };
  return narrowBundle(all, parts);
}

const isScreenState = (column: string) => (SCREEN_STATE as readonly string[]).includes(column);
/** A device row that is a screen someone could still be looking at: not a till hub or terminal, and not removed. */
const isScreen = (r: Row) => (r.kind === "kds" || r.kind === "other") && r.revoked_at == null;

export function countRows(b: Bundle) {
  const t = b.tables;
  return {
    ingredients: t.ingredients.length,
    recipes: t.recipes.length,
    menuItems: t.menu_items.length,
    vendors: t.vendors.length,
    pictures: b.pictures.size,
    staff: t.staff.length,
    events: t.events.length,
    priceChanges: b.priceHistory?.length ?? 0,
  };
}

export async function encodeBackup(b: Bundle, passphrase: string): Promise<Buffer> {
  const entries: { name: string; data: Buffer }[] = [
    { name: "backup.json", data: Buffer.from(JSON.stringify({ ...b.meta, tables: writtenTables(b), priceHistory: b.priceHistory ?? [] })) },
  ];
  for (const [id, data] of b.pictures) entries.push({ name: `images/${id}`, data });
  for (const [id, data] of b.media) entries.push({ name: `task-media/${id}`, data });
  for (const [id, data] of b.papers) entries.push({ name: `supplier-papers/${id}`, data });
  for (const [id, data] of b.rentalFiles) entries.push({ name: `rental-files/${id}`, data });
  const zip = writeZip(entries, new Date(b.meta.createdAt));
  return passphrase ? encryptBackup(zip, passphrase) : zip;
}

/** A backup of parts does not mention the tables of the other parts at all, so nothing reads them as "empty there". */
function writtenTables(b: Bundle): Partial<Record<BackupTable, Row[]>> {
  if (!b.meta.parts) return b.tables;
  return Object.fromEntries(BACKUP_TABLES.filter((t) => !b.absent?.includes(t)).map((t) => [t, b.tables[t]]));
}

/** Refuses with a message the person can act on; `needsPassphrase` says to ask for one. */
export class BackupOpenError extends InputError {
  readonly needsPassphrase: boolean;
  constructor(message: string, needsPassphrase = false) {
    super(message, needsPassphrase ? "passphrase" : "file");
    this.needsPassphrase = needsPassphrase;
  }
}

/** Opens a backup file: tries each passphrase given (the typed one first) when it is encrypted. */
export async function decodeBackup(input: Uint8Array, passphrases: string[]): Promise<Bundle> {
  let buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (isEncrypted(buf)) {
    const tries = passphrases.filter(Boolean);
    if (!tries.length) throw new BackupOpenError("This backup is encrypted. Enter its passphrase.", true);
    let opened: Buffer | null = null;
    for (const p of tries) {
      try {
        opened = await decryptBackup(buf, p);
        break;
      } catch {
        /* next */
      }
    }
    if (!opened) throw new BackupOpenError("That passphrase doesn't open this backup.", true);
    buf = opened;
  }
  if (buf[0] === 0x1f && buf[1] === 0x8b) throw new BackupOpenError(OLD_APP);
  let entries;
  try {
    entries = readZip(buf, { maxEntry: MAX_JSON, maxTotal: MAX_JSON + BACKUP_UPLOAD_MAX });
  } catch {
    throw new BackupOpenError("That isn't a foodcost backup file (it can't be unpacked).");
  }
  const json = entries.find((e) => e.name === "backup.json");
  let raw: Row;
  try {
    raw = JSON.parse(json!.data.toString("utf8")) as Row;
  } catch {
    throw new BackupOpenError("That isn't a foodcost backup file.");
  }
  if (raw.format !== FORMAT) throw new BackupOpenError("That isn't a foodcost backup file.");
  if (raw.version === 1) throw new BackupOpenError(OLD_APP);
  if ((raw.version !== 2 && raw.version !== 3) || typeof raw.schema !== "number" || raw.schema > SCHEMA)
    throw new BackupOpenError("That backup comes from a newer version of foodcost. Update this server first, then restore it.");
  // A backup of parts says which; only what belongs to them is read from it, whatever else the file holds.
  let parts: Part[] | null = null;
  if (raw.version === 3) {
    const named: unknown[] = Array.isArray(raw.parts) ? raw.parts : [];
    parts = PARTS.filter((p) => named.includes(p));
    if (!parts.length || parts.length !== named.length) throw new BackupOpenError("That backup file is damaged.");
  }
  const tables = (raw.tables ?? {}) as Record<string, unknown>;
  // A file made before migration 0102 calls menu groups "departments" (the table and the column of a dish): read them under their new names.
  if (!("menu_groups" in tables) && Array.isArray(tables.departments)) tables.menu_groups = tables.departments;
  if (Array.isArray(tables.menu_items))
    tables.menu_items = (tables.menu_items as unknown[]).map((r) =>
      r && typeof r === "object" && "department_id" in r && !("menu_group_id" in r)
        ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k === "department_id" ? "menu_group_id" : k, v]))
        : r,
    );
  const out = {} as Record<BackupTable, Row[]>;
  for (const t of BACKUP_TABLES) {
    const rows = tables[t] ?? [];
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== "object" || Array.isArray(r)))
      throw new BackupOpenError("That backup file is damaged.");
    // Only the columns this version knows; a column added since the backup takes its default.
    out[t] = (rows as Row[]).map((r) =>
      Object.fromEntries(COLUMNS[t].filter((k) => k in r && k !== "data" && !(t === "devices" && isScreenState(k))).map((k) => [k, r[k]])),
    );
  }
  // Whatever a file says, a device that comes out of it is a screen, and never one that was removed.
  out.devices = out.devices.filter((r) => r.kind === "kds" || r.kind === "other");
  const screens = new Set(out.devices.map((r) => String(r.id)));
  out.display_slides = out.display_slides.filter((r) => screens.has(String(r.device_id)));
  const history = raw.priceHistory ?? [];
  if (!Array.isArray(history) || history.some((r) => !r || typeof r !== "object" || Array.isArray(r)))
    throw new BackupOpenError("That backup file is damaged.");
  const priceHistory = (history as Row[]).map((r) => Object.fromEntries(HISTORY_COLUMNS.filter((k) => k in r).map((k) => [k, r[k]])));
  const pictures = new Map<string, Buffer>();
  const media = new Map<string, Buffer>();
  const papers = new Map<string, Buffer>();
  const rentalFiles = new Map<string, Buffer>();
  for (const e of entries) {
    if (e.name.startsWith("images/")) pictures.set(e.name.slice(7), e.data);
    else if (e.name.startsWith("task-media/")) media.set(e.name.slice(11), e.data);
    else if (e.name.startsWith("supplier-papers/")) papers.set(e.name.slice(16), e.data);
    else if (e.name.startsWith("rental-files/")) rentalFiles.set(e.name.slice(13), e.data);
  }
  out.images = out.images.filter((r) => pictures.has(String(r.id)));
  out.task_media = out.task_media.filter((r) => media.has(String(r.id)));
  out.supplier_papers = out.supplier_papers.filter((r) => papers.has(String(r.id)));
  out.rental_files = out.rental_files.filter((r) => rentalFiles.has(String(r.id)));
  const company = (raw.company ?? {}) as Row;
  const whole: Bundle = {
    meta: {
      format: FORMAT,
      version: 2,
      schema: raw.schema,
      createdAt: Number(raw.createdAt) || 0,
      company: {
        id: String(company.id ?? ""),
        name: String(company.name ?? ""),
        currency: String(company.currency ?? ""),
        pricesIncludeTax: !!company.pricesIncludeTax,
      },
    },
    tables: out,
    pictures,
    media,
    papers,
    rentalFiles,
    absent: BACKUP_TABLES.filter((t) => !(t in tables)),
    priceHistory,
  };
  return narrowBundle(whole, parts);
}

const OLD_APP =
  "This backup was made by the old foodcost app. Its data comes over when the app switches to the new version; it can't be restored here.";
