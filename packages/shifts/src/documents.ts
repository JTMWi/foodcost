import {
  createRow,
  deleteRow,
  DOCUMENT_KINDS,
  InputError,
  updateRow,
  type ChangeContext,
  type CompanyScope,
  type DocumentKind,
  type Sealer,
} from "@foodcost/db";
import { quarterDays } from "./checks.ts";
import { dayOf, isDay } from "./time.ts";

/*
 * Papers about a person (plan phase 3): a student contract, an enrolment certificate, a flexi-job framework
 * agreement, the RSZ's OK for a flexi-job in a quarter, any other contract. The checks read the kind and the
 * dates. The paper itself may be uploaded: its bytes are sealed with the server's key, its type is read from the
 * bytes, and only people with HR access list, add or open one (the routes decide; this file does the work).
 */
export { DOCUMENT_KINDS, type DocumentKind };
export interface DocumentView {
  id: string;
  staffId: string;
  kind: DocumentKind;
  from: string;
  to: string | null;
  note: string | null;
  /** The uploaded paper, if there is one. */
  file: { id: string; name: string; mime: string; size: number } | null;
}
export interface DocumentInput {
  kind?: unknown;
  from?: unknown;
  to?: unknown;
  /** For the RSZ's OK: "2027-Q1" fills in the first and last day of that quarter. */
  quarter?: unknown;
  note?: unknown;
}
const LABEL: Record<DocumentKind, string> = {
  student_contract: "Student contract",
  enrolment: "Enrolment certificate",
  flexi_framework: "Flexi-job framework agreement",
  flexi_ok: "RSZ's OK for a flexi-job",
  contract: "Contract",
  other: "Document",
};
export const documentLabel = (kind: DocumentKind): string => LABEL[kind];

async function person(scope: CompanyScope, staffId: string) {
  const p = await scope.selectFrom("staff").select(["id", "display_name"]).where("id", "=", staffId).executeTakeFirst();
  if (!p) throw new InputError("That person isn't in the list any more.", "staffId");
  return p;
}
function clean(input: DocumentInput, before?: { kind: DocumentKind; valid_from: string; valid_to: string | null; note: string | null }) {
  const kind = input.kind === undefined && before ? before.kind : (String(input.kind ?? "") as DocumentKind);
  if (!DOCUMENT_KINDS.includes(kind)) throw new InputError("Choose what kind of document this is.", "kind");
  let from = input.from === undefined && before ? before.valid_from : null;
  let to = input.to === undefined && before ? before.valid_to : null;
  if (input.quarter != null && input.quarter !== "") {
    const quarter = String(input.quarter);
    if (!/^\d{4}-Q[1-4]$/.test(quarter)) throw new InputError("Give the quarter as a year and a quarter, such as 2027-Q1.", "quarter");
    ({ from, to } = quarterDays(quarter));
  } else {
    if (input.from !== undefined) from = dayOf(input.from, "from");
    if (input.to !== undefined) to = input.to == null || input.to === "" ? null : dayOf(input.to, "to");
  }
  if (!from || !isDay(from)) throw new InputError("Give the first day the document covers.", "from");
  if (to !== null && to < from) throw new InputError("The last day is before the first day.", "to");
  // A student contract and the RSZ's OK always end: the first runs for a term, the second for a quarter.
  if ((kind === "flexi_ok" || kind === "student_contract") && to === null)
    throw new InputError(kind === "flexi_ok" ? "Give the quarter the OK is for." : "Give the last day of the student contract.", "to");
  let note = input.note === undefined && before ? before.note : null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string") throw new InputError("Give the note as text.", "note");
    note = input.note.trim().slice(0, 500) || null;
  }
  return { kind, valid_from: from, valid_to: to, note };
}

const COLUMNS = ["id", "staff_id", "kind", "valid_from", "valid_to", "note"] as const;
export async function listDocuments(scope: CompanyScope, staffId?: string | null): Promise<DocumentView[]> {
  let q = scope.selectFrom("staff_documents").select(COLUMNS);
  if (staffId) q = q.where("staff_id", "=", staffId);
  const rows = await q.execute();
  const files = rows.length ? await scope.selectFrom("staff_files").select(["id", "document_id", "name", "mime", "size"]).execute() : [];
  return rows
    .map((r) => {
      const f = files.find((x) => x.document_id === r.id);
      return {
        id: r.id,
        staffId: r.staff_id,
        kind: r.kind,
        from: r.valid_from,
        to: r.valid_to,
        note: r.note,
        file: f ? { id: f.id, name: f.name, mime: f.mime, size: Number(f.size) } : null,
      };
    })
    .sort((a, b) => b.from.localeCompare(a.from) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
const one = async (scope: CompanyScope, id: string) => (await listDocuments(scope)).find((d) => d.id === id)!;
async function rowOf(scope: CompanyScope, staffId: string, id: string) {
  const row = await scope
    .selectFrom("staff_documents")
    .select(COLUMNS)
    .where("id", "=", id)
    .where("staff_id", "=", staffId)
    .executeTakeFirst();
  if (!row) throw new InputError("That document isn't there any more.", "id");
  return row;
}

export async function addDocument(scope: CompanyScope, ctx: ChangeContext, staffId: string, input: DocumentInput): Promise<DocumentView> {
  const p = await person(scope, staffId);
  const values = clean(input);
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "staff_documents",
    { id, staff_id: staffId, ...values, created_at: ctx.now ?? Date.now() },
    `${LABEL[values.kind]} of ${p.display_name}`,
  );
  return one(scope, id);
}
export async function updateDocument(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  id: string,
  input: DocumentInput,
): Promise<DocumentView> {
  const p = await person(scope, staffId);
  const before = await rowOf(scope, staffId, id);
  const values = clean(input, before);
  await updateRow(scope, ctx, "staff_documents", id, values, `${LABEL[values.kind]} of ${p.display_name}`);
  return one(scope, id);
}
/** The document and its paper go together. Undo brings back the document, not the paper. */
export async function removeDocument(scope: CompanyScope, ctx: ChangeContext, staffId: string, id: string): Promise<void> {
  const p = await person(scope, staffId);
  const before = await rowOf(scope, staffId, id);
  await scope.deleteFrom("staff_files").where("document_id", "=", id).execute();
  await deleteRow(scope, ctx, "staff_documents", id, `${LABEL[before.kind]} of ${p.display_name}`);
}

/* ---- the paper itself ---- */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const has = (b: Uint8Array, at: number, bytes: number[]) => bytes.every((x, i) => b[at + i] === x);
const text = (b: Uint8Array, from: number, to: number) => Buffer.from(b.subarray(from, to)).toString("latin1");
/** What a file is, from its first bytes: PDF, Word (.docx, .doc), OpenDocument text, JPEG or PNG. Null for anything else. */
export function sniffDocument(b: Uint8Array): { mime: string; ext: string } | null {
  if (text(b, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (has(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png" };
  if (has(b, 0, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg" };
  if (has(b, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return { mime: "application/msword", ext: "doc" };
  if (has(b, 0, [0x50, 0x4b, 0x03, 0x04])) {
    // Both are zip files; the name of the first entries says which.
    const head = text(b, 0, Math.min(b.length, 4096));
    if (head.includes("mimetypeapplication/vnd.oasis.opendocument.text"))
      return { mime: "application/vnd.oasis.opendocument.text", ext: "odt" };
    if (head.includes("[Content_Types].xml") || head.includes("word/") || head.includes("_rels/"))
      return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" };
  }
  return null;
}
const context = (id: string) => `staff_files.data:${id}`;
const NO_KEY =
  "This server has no seal key (FOODCOST_SEAL_KEY), so it can't keep uploaded papers safely. Ask whoever runs the server to set one.";

/** Keeps the paper of a document, in place of the one it had. Not through the change history: the bytes stay out of it. */
export async function putDocumentFile(
  scope: CompanyScope,
  sealer: Sealer | null,
  input: { staffId: string; documentId: string; name: string; bytes: Uint8Array; userId: string | null },
  now = Date.now(),
): Promise<DocumentView> {
  if (!sealer) throw new InputError(NO_KEY, "file");
  await rowOf(scope, input.staffId, input.documentId);
  if (input.bytes.length === 0) throw new InputError("That file is empty.", "file");
  if (input.bytes.length > MAX_FILE_BYTES) throw new InputError("That file is larger than 10 MB. Scan it smaller or split it.", "file");
  const kind = sniffDocument(input.bytes);
  if (!kind) throw new InputError("Upload a PDF, a Word or OpenDocument file, or a scan as JPG or PNG.", "file");
  // The name is shown and offered on download: no path, no odd characters, and the ending that fits the bytes.
  const base =
    input.name
      .replace(/^.*[\\/]/, "")
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[^\p{L}\p{N} ._()-]/gu, "")
      .trim()
      .slice(0, 80) || "document";
  const id = crypto.randomUUID();
  await scope.deleteFrom("staff_files").where("document_id", "=", input.documentId).execute();
  await scope
    .insertInto("staff_files", {
      id,
      document_id: input.documentId,
      name: `${base}.${kind.ext}`,
      mime: kind.mime,
      size: input.bytes.length,
      data: sealer.sealBytes(input.bytes, context(id)),
      created_by: input.userId,
      created_at: now,
    })
    .execute();
  return one(scope, input.documentId);
}
export async function readDocumentFile(
  scope: CompanyScope,
  sealer: Sealer | null,
  staffId: string,
  documentId: string,
): Promise<{ name: string; mime: string; bytes: Uint8Array }> {
  if (!sealer) throw new InputError(NO_KEY, "file");
  await rowOf(scope, staffId, documentId);
  const f = await scope
    .selectFrom("staff_files")
    .select(["id", "name", "mime", "data"])
    .where("document_id", "=", documentId)
    .executeTakeFirst();
  if (!f) throw new InputError("This document has no uploaded paper.", "file");
  try {
    return { name: f.name, mime: f.mime, bytes: sealer.openBytes(f.data as Uint8Array, context(f.id)) };
  } catch {
    throw new InputError("This paper was sealed with another key than the server has now, so it can't be opened. Upload it again.", "file");
  }
}
export async function removeDocumentFile(scope: CompanyScope, staffId: string, documentId: string): Promise<DocumentView> {
  await rowOf(scope, staffId, documentId);
  await scope.deleteFrom("staff_files").where("document_id", "=", documentId).execute();
  return one(scope, documentId);
}

/* ---- a student's year ---- */

export interface StudentYear {
  year: number;
  hoursElsewhere: number;
  ordinary: boolean;
}
export async function studentYears(scope: CompanyScope, staffId?: string | null): Promise<(StudentYear & { staffId: string })[]> {
  let q = scope.selectFrom("student_years").select(["staff_id", "year", "hours_elsewhere", "ordinary"]);
  if (staffId) q = q.where("staff_id", "=", staffId);
  return (await q.execute())
    .map((r) => ({ staffId: r.staff_id, year: Number(r.year), hoursElsewhere: Number(r.hours_elsewhere), ordinary: r.ordinary === 1 }))
    .sort((a, b) => b.year - a.year);
}
/** Hours a student already used with other employers this year (from Student@work), and whether more than the limit is accepted. */
export async function setStudentYear(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  input: { year?: unknown; hoursElsewhere?: unknown; ordinary?: unknown },
): Promise<StudentYear> {
  const p = await person(scope, staffId);
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new InputError("Give the year, such as 2027.", "year");
  const before = await scope
    .selectFrom("student_years")
    .select(["id", "hours_elsewhere", "ordinary"])
    .where("staff_id", "=", staffId)
    .where("year", "=", year)
    .executeTakeFirst();
  const hoursElsewhere = input.hoursElsewhere === undefined ? Number(before?.hours_elsewhere ?? 0) : Number(input.hoursElsewhere);
  if (!Number.isInteger(hoursElsewhere) || hoursElsewhere < 0 || hoursElsewhere > 2000)
    throw new InputError("Give the hours used elsewhere as a whole number, as Student@work shows them.", "hoursElsewhere");
  const ordinary = input.ordinary === undefined ? (before?.ordinary ?? 0) : input.ordinary === true || input.ordinary === 1 ? 1 : 0;
  const label = `Student hours ${year} of ${p.display_name}`;
  if (before)
    await updateRow(
      scope,
      ctx,
      "student_years",
      before.id,
      { hours_elsewhere: hoursElsewhere, ordinary, updated_at: ctx.now ?? Date.now() },
      label,
    );
  else
    await createRow(
      scope,
      ctx,
      "student_years",
      { id: crypto.randomUUID(), staff_id: staffId, year, hours_elsewhere: hoursElsewhere, ordinary, updated_at: ctx.now ?? Date.now() },
      label,
    );
  return { year, hoursElsewhere, ordinary: ordinary === 1 };
}
