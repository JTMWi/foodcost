import { readSheet } from "read-excel-file/node";
import { readZip } from "./zip.ts";

/**
 * Reads the first sheet of an Excel (.xlsx) file as rows of text, through
 * `read-excel-file` (ADR 0014). This file is the only one that imports it.
 */
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 200;
const pad = (n: number) => String(n).padStart(2, "0");

/** A cell as the text the line reader expects: numbers as written, dates as yyyy-mm-dd. */
function text(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  return String(v);
}

export async function parseXlsx(buf: Uint8Array): Promise<string[][]> {
  // Our own zip reader first: it refuses a file that unpacks to more than its limits, before the library unpacks it.
  const names = new Set(readZip(buf).map((e) => e.name));
  if (!names.has("xl/workbook.xml")) throw new Error("That file isn't an Excel workbook.");
  let rows: unknown[][];
  try {
    rows = await readSheet(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength));
  } catch (e) {
    // The library's own words are for programmers; a workbook it can't follow is simply not a complete one.
    throw new Error(
      "That Excel file couldn't be read: it isn't a complete workbook. Open it in Excel and save it again, or export a CSV.",
      {
        cause: e,
      },
    );
  }
  if (rows.length > MAX_ROWS) throw new Error(`That sheet has more than ${MAX_ROWS} rows.`);
  const out: string[][] = [];
  for (const r of rows) {
    const row = r.slice(0, MAX_COLUMNS).map(text);
    // Rows are as wide as their last filled cell, as before.
    while (row.length && !row[row.length - 1]!.trim()) row.pop();
    if (row.length) out.push(row);
  }
  return out;
}
