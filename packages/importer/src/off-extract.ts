import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Transform } from "node:stream";
import { createGunzip } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { safeStream } from "./fetch.ts";

/**
 * A stored extract of Open Food Facts (John, 16 Dec): the products sold in Belgium and France, kept in one SQLite file
 * in the server's data folder and shared by every business. Barcode lookups and allergen suggestions read it first and
 * ask the live service only for a code that is not in it. Off until an owner switches it on (server setting
 * `OFF_EXTRACT`). A record holds only what the screens read, the allergen lists stay suggestions (never "contains none"),
 * and the file is built beside the old one and swapped in whole, so a failed run changes nothing.
 * The data is Open Food Facts', under the Open Database Licence: credit "Open Food Facts contributors".
 */
export const OFF_DUMP_URL = () => process.env.OFF_DUMP_URL || "https://static.openfoodfacts.org/data/openfoodfacts-products.jsonl.gz";
/** Countries kept. */
export const OFF_COUNTRIES = ["en:belgium", "en:france"];
/** The file is built again when it is older than this. */
export const EXTRACT_MAX_AGE_MS = 28 * 86_400_000;
const LIMITS = { decompressedBytes: 60 * 1024 ** 3, totalMs: 4 * 3600_000 };

type Json = Record<string, unknown>;

/** What a stored record holds: the fields the screens and the allergen mapping read, in Open Food Facts' own names. */
const KEEP_TEXT = ["product_name", "generic_name", "brands", "quantity", "product_quantity_unit", "image_front_small_url"] as const;
const KEEP_LISTS = ["allergens_tags", "traces_tags", "ingredients_analysis_tags"] as const;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 60) : []);

/** True for a record sold in a kept country. */
export const wantedCountry = (record: Json): boolean => strings(record.countries_tags).some((c) => OFF_COUNTRIES.includes(c));

/** The stored form of a dump record, or null when it has no usable code or name. */
export function trimRecord(record: Json): { code: string; data: Json } | null {
  const code = String(record.code ?? "").trim();
  if (!/^\d{4,20}$/.test(code)) return null;
  const data: Json = {};
  for (const k of KEEP_TEXT) {
    const v = record[k];
    if (typeof v === "string" && v.trim()) data[k] = v.slice(0, 300);
  }
  const quantity = record.product_quantity;
  if (typeof quantity === "string" || typeof quantity === "number") data.product_quantity = quantity;
  // Only the first category is ever read.
  if (typeof record.categories === "string" && record.categories.trim())
    data.categories = record.categories.split(",")[0]!.trim().slice(0, 120);
  for (const k of KEEP_LISTS) {
    const list = strings(record[k]);
    if (list.length) data[k] = list;
  }
  if (!data.product_name && !data.generic_name) return null;
  return { code, data };
}

export interface BuildResult {
  /** Lines read from the dump. */
  scanned: number;
  /** Products stored. */
  count: number;
}

/** Writes the extract from the dump's lines (one JSON record each) to `file`, through a temporary file renamed at the end. */
export async function buildExtract(lines: AsyncIterable<string>, file: string, now = Date.now()): Promise<BuildResult> {
  const tmp = `${file}.tmp`;
  for (const f of [tmp, `${tmp}-journal`]) rmSync(f, { force: true });
  const db = new DatabaseSync(tmp);
  let scanned = 0;
  let count = 0;
  try {
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
    db.exec("CREATE TABLE off_products (code TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;");
    db.exec("CREATE TABLE off_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;");
    const put = db.prepare("INSERT OR REPLACE INTO off_products (code, data) VALUES (?, ?)");
    db.exec("BEGIN");
    for await (const line of lines) {
      scanned++;
      // A cheap look before parsing the whole record.
      if (!OFF_COUNTRIES.some((c) => line.includes(`"${c}"`))) continue;
      let record: Json;
      try {
        record = JSON.parse(line) as Json;
      } catch {
        continue;
      }
      if (!wantedCountry(record)) continue;
      const kept = trimRecord(record);
      if (!kept) continue;
      put.run(kept.code, JSON.stringify(kept.data));
      count++;
      if (count % 5000 === 0) db.exec("COMMIT; BEGIN");
    }
    db.exec("COMMIT");
    db.prepare("INSERT INTO off_meta (key, value) VALUES ('builtAt', ?), ('count', ?)").run(String(now), String(count));
    db.close();
  } catch (e) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    rmSync(tmp, { force: true });
    throw e;
  }
  closeExtract();
  renameSync(tmp, file);
  return { scanned, count };
}

/* ---------- reading ---------- */
let current: { file: string; db: DatabaseSync | null } | null = null;

/** Where the extract is read from; null switches reading off (the live service only). */
export function setOffExtract(file: string | null): void {
  closeExtract();
  current = file ? { file, db: null } : null;
}
function closeExtract() {
  try {
    current?.db?.close();
  } catch {
    /* already closed */
  }
  if (current) current.db = null;
}
function open(): DatabaseSync | null {
  if (!current) return null;
  if (current.db) return current.db;
  if (!existsSync(current.file)) return null;
  try {
    current.db = new DatabaseSync(current.file, { readOnly: true });
  } catch {
    return null;
  }
  return current.db;
}

/** The stored record for a code, or null when the extract is off, not built yet or does not hold the code. */
export function lookupExtract(code: string): Json | null {
  const db = open();
  if (!db) return null;
  try {
    const row = db.prepare("SELECT data FROM off_products WHERE code = ?").get(code) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Json) : null;
  } catch {
    return null;
  }
}

/* ---------- the job ---------- */
export interface ExtractStatus {
  on: boolean;
  running: boolean;
  /** When the file in use was built (ms), and how many products it holds. */
  builtAt: number | null;
  count: number | null;
  /** The last failed run: when and why. The file in use stays. */
  failedAt: number | null;
  error: string | null;
}
const state = { running: false };
const statusFile = (file: string) => `${file}.status.json`;
const readJson = (f: string): Json => {
  try {
    return JSON.parse(readFileSync(f, "utf8")) as Json;
  } catch {
    return {};
  }
};

export function extractStatus(): ExtractStatus {
  if (!current) return { on: false, running: false, builtAt: null, count: null, failedAt: null, error: null };
  const s = readJson(statusFile(current.file));
  return {
    on: true,
    running: state.running,
    builtAt: typeof s.builtAt === "number" ? s.builtAt : null,
    count: typeof s.count === "number" ? s.count : null,
    failedAt: typeof s.failedAt === "number" ? s.failedAt : null,
    error: typeof s.error === "string" ? s.error : null,
  };
}

/**
 * Builds the extract when there is none or it is old. Never throws: a failure is written to the status file and logged,
 * and the old file stays in use. `force` builds even a fresh one (tests).
 */
export async function runExtractJob(
  opts: { now?: number; force?: boolean; log?: (event: string, data?: unknown) => void } = {},
): Promise<void> {
  if (!current || state.running) return;
  const file = current.file;
  const now = opts.now ?? Date.now();
  const old = readJson(statusFile(file));
  if (!opts.force && existsSync(file) && typeof old.builtAt === "number" && now - old.builtAt < EXTRACT_MAX_AGE_MS) return;
  state.running = true;
  const stop: { fn?: (why?: Error) => void } = {};
  const timer = setTimeout(() => stop.fn?.(new Error("It took longer than four hours.")), LIMITS.totalMs);
  try {
    const got = await safeStream(OFF_DUMP_URL(), { headers: { Accept: "*/*" } });
    stop.fn = got.stop;
    if (got.status !== 200) {
      got.stream.resume();
      throw new Error(`The download answered HTTP ${got.status}.`);
    }
    let bytes = 0;
    const count = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytes += chunk.length;
        if (bytes > LIMITS.decompressedBytes) return cb(new Error("The file was larger than expected."));
        cb(null, chunk);
      },
    });
    const gunzip = createGunzip();
    // A broken download must never look like a short one: the lines end, then the first error is thrown.
    const failure: { error: Error | null } = { error: null };
    const fail = (e: Error) => {
      failure.error ??= e;
      count.destroy(e);
    };
    got.stream.on("error", (e) => gunzip.destroy(e));
    gunzip.on("error", fail);
    count.on("error", fail);
    const rl = createInterface({ input: got.stream.pipe(gunzip).pipe(count), crlfDelay: Infinity });
    const checked = (async function* () {
      for await (const line of rl) yield line;
      if (failure.error) throw failure.error;
    })();
    const built = await buildExtract(checked, file, now);
    if (built.count === 0) throw new Error("The download held no Belgian or French products.");
    writeFileSync(statusFile(file), JSON.stringify({ builtAt: now, count: built.count }));
    opts.log?.("off-extract", { count: built.count, scanned: built.scanned });
  } catch (e) {
    const error = String((e as Error).message ?? e).slice(0, 300);
    writeFileSync(statusFile(file), JSON.stringify({ ...old, failedAt: now, error }));
    opts.log?.("warning", `The Open Food Facts extract could not be built: ${error}`);
  } finally {
    clearTimeout(timer);
    state.running = false;
  }
}
