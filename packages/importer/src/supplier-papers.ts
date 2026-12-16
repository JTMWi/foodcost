import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import { sniffInvoice } from "./invoice-read.ts";
import { cleanFilename } from "./invoices.ts";

/**
 * Kept papers of a supplier (supplier statistics, phase 4): a copy of a delivery note, contract, price list or credit note,
 * kept as it came and never read for prices. The type is read from the bytes: a PDF, a photo, a CSV or an Excel file.
 * A paper is kept until a person removes it.
 */
export const PAPER_KINDS = ["delivery_note", "contract", "price_list", "credit_note", "other"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];
export const PAPER_MAX_BYTES = 12 * 1024 * 1024;
/** Per supplier, so a list stays a list. */
export const PAPERS_PER_SUPPLIER = 500;

export interface SupplierPaper {
  id: string;
  vendorId: string;
  kind: PaperKind;
  filename: string;
  mime: string;
  size: number;
  /** ISO date on the paper, when someone typed it. */
  date: string | null;
  note: string | null;
  createdAt: number;
  createdBy: string | null;
}

const text = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max) || null;

/** Checks a paper before anything is written: the bytes say what it is. */
export function preparePaper(input: { bytes: Uint8Array; filename: unknown; kind: unknown; date?: unknown; note?: unknown }) {
  if (!input.bytes.byteLength) throw new InputError("Choose the file first.", "file");
  if (input.bytes.byteLength > PAPER_MAX_BYTES) throw new InputError("That file is larger than 12 MB.", "file");
  const sniffed = sniffInvoice(input.bytes);
  if (!sniffed) throw new InputError("Use a PDF, a photo (JPG, PNG, WebP), a CSV file or an Excel (.xlsx) file.", "file");
  const kind = PAPER_KINDS.find((k) => k === input.kind);
  if (!kind) throw new InputError("Choose what kind of paper it is.", "kind");
  const date = text(input.date, 10);
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) {
    throw new InputError("Give the date as year-month-day, or leave it empty.", "date");
  }
  return {
    bytes: input.bytes,
    mime: sniffed.mime,
    filename: cleanFilename(input.filename || "paper"),
    kind,
    date,
    note: text(input.note, 300),
  };
}

export async function addPaper(
  scope: CompanyScope,
  vendorId: string,
  paper: ReturnType<typeof preparePaper>,
  by: { userId: string | null; now?: number },
): Promise<string> {
  const vendor = await scope.selectFrom("vendors").select("id").where("id", "=", vendorId).executeTakeFirst();
  if (!vendor) throw new InputError("That vendor no longer exists.", "vendorId");
  const have = await scope.selectFrom("supplier_papers").select("id").where("vendor_id", "=", vendorId).execute();
  if (have.length >= PAPERS_PER_SUPPLIER) {
    throw new InputError(`A supplier keeps ${PAPERS_PER_SUPPLIER} papers at most. Remove one you no longer need first.`, "file", {
      key: "A supplier keeps {{PAPERS_PER_SUPPLIER}} papers at most. Remove one you no longer need first.",
      values: { PAPERS_PER_SUPPLIER },
    });
  }
  const id = crypto.randomUUID();
  await scope
    .insertInto("supplier_papers", {
      id,
      vendor_id: vendorId,
      kind: paper.kind,
      filename: paper.filename,
      mime: paper.mime,
      size: paper.bytes.byteLength,
      data: paper.bytes,
      paper_date: paper.date,
      note: paper.note,
      created_by: by.userId,
      created_at: by.now ?? Date.now(),
    })
    .execute();
  return id;
}

/** A supplier's papers, newest first; never the bytes. */
export async function listPapers(scope: CompanyScope, vendorId: string): Promise<SupplierPaper[]> {
  const rows = await scope
    .selectFrom("supplier_papers")
    .select(["id", "vendor_id", "kind", "filename", "mime", "size", "paper_date", "note", "created_at", "created_by"])
    .where("vendor_id", "=", vendorId)
    .orderBy("created_at", "desc")
    .orderBy("id")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    vendorId: r.vendor_id,
    kind: (PAPER_KINDS.find((k) => k === r.kind) ?? "other") as PaperKind,
    filename: r.filename,
    mime: r.mime,
    size: r.size,
    date: r.paper_date,
    note: r.note,
    createdAt: Number(r.created_at),
    createdBy: r.created_by,
  }));
}

export async function paperFile(scope: CompanyScope, id: string) {
  const r = await scope.selectFrom("supplier_papers").select(["filename", "mime", "data"]).where("id", "=", id).executeTakeFirst();
  return r && r.data?.byteLength ? r : null;
}

export async function removePaper(scope: CompanyScope, id: string): Promise<boolean> {
  const r = await scope.deleteFrom("supplier_papers").where("id", "=", id).executeTakeFirst();
  return Number(r.numDeletedRows ?? 0) > 0;
}
