import { InputError, type CompanyScope, type Sealer, type WorkerType } from "@foodcost/db";
import { quarterDays, quarterOf, studentHours } from "./checks.ts";
import { readTold, toldOf, type ShiftRow } from "./shifts.ts";
import { addDays, formatTime } from "./time.ts";

/*
 * The Dimona list (plan phase 3, ADR 0020): what the business has to declare to the RSZ for the roster as it is,
 * and what it has declared. The app files nothing itself: a person files on the RSZ's site or through their
 * social secretariat and marks the line here, and that mark keeps what was declared. A roster that changes
 * afterwards turns the line into "change" (or "cancel" when the work is gone), with the last moment to do it.
 *
 * Three kinds of line:
 * - day: an extra, or a flexi-job on an oral contract: one declaration per shift, with start and end time;
 * - quarter: a student (with the planned hours, every started hour of a shift counting as one) or a flexi-job on
 *   a written contract: one declaration per contract and quarter;
 * - hire: anyone else: one declaration when the contract starts.
 * Someone who comes through an agency is declared by the agency and has no line.
 */
export type LineKind = "day" | "quarter" | "hire";
export type LineStatus = "todo" | "filed" | "change" | "cancel";
/** What is declared, under the names the Dimona uses. */
export interface DimonaFields {
  workerType: WorkerType;
  startingDate: string;
  endingDate: string | null;
  startingTime: string | null;
  endingTime: string | null;
  plannedHoursNumber: number | null;
}
export interface DimonaLine {
  key: string;
  kind: LineKind;
  staffId: string;
  name: string;
  contractId: string;
  fields: DimonaFields;
  shiftIds: string[];
  /** File, change or cancel before this moment: a day and minutes from midnight. */
  due: { day: string; min: number };
  status: LineStatus;
  /** A shift of this line is a draft staff have not been told as it is now. */
  draft: boolean;
  /** The last declaration on record for this line. */
  filed: { fields: DimonaFields; at: number; number: string | null } | null;
}
interface Stored {
  kind: LineKind;
  staffId: string;
  fields: DimonaFields;
  due: { day: string; min: number };
}
const parse = (json: string): Stored | null => {
  try {
    const p = JSON.parse(json) as Stored;
    return p && typeof p === "object" && p.fields ? p : null;
  } catch {
    return null;
  }
};
const same = (a: DimonaFields, b: DimonaFields) =>
  a.workerType === b.workerType &&
  a.startingDate === b.startingDate &&
  a.endingDate === b.endingDate &&
  a.startingTime === b.startingTime &&
  a.endingTime === b.endingTime &&
  a.plannedHoursNumber === b.plannedHoursNumber;
const clock = (min: number) => formatTime(min % 1440);
const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string | null) => (b !== null && b < a ? b : a);

async function records(scope: CompanyScope) {
  const rows = await scope
    .selectFrom("dimona_declarations")
    .select(["id", "contract_id", "kind", "payload", "rsz_declaration_id", "created_at", "line_key", "staff_id"])
    .where("line_key", "is not", null)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
  // The last record of each line is what the RSZ knows now.
  const last = new Map<string, (typeof rows)[number]>();
  for (const r of rows) last.set(r.line_key!, r);
  return last;
}

/** The lines for the shifts of these days, the quarters they fall in and the contracts that start in them. */
export async function dimonaLines(scope: CompanyScope, opts: { from: string; to: string }): Promise<DimonaLine[]> {
  const from = quarterDays(quarterOf(opts.from)).from;
  const to = quarterDays(quarterOf(opts.to)).to;
  const staff = new Map((await scope.selectFrom("staff").select(["id", "display_name"]).execute()).map((p) => [p.id, p.display_name]));
  const contracts = await scope
    .selectFrom("employment_contracts")
    .select(["id", "staff_id", "worker_type", "starts_on", "ends_on", "written", "via_agency"])
    .orderBy("starts_on", "desc")
    .execute();
  const rows = (await scope
    .selectFrom("shifts")
    .select([
      "id",
      "site_id",
      "position_id",
      "staff_id",
      "day",
      "start_min",
      "end_min",
      "break_min",
      "note",
      "series_id",
      "told",
      "removed",
    ])
    .where("day", ">=", from)
    .where("day", "<=", to)
    .where("removed", "=", 0)
    .where("staff_id", "is not", null)
    .orderBy("day", "asc")
    .orderBy("start_min", "asc")
    .orderBy("id", "asc")
    .execute()) as unknown as ShiftRow[];
  const last = await records(scope);
  const lines = new Map<string, DimonaLine>();
  const asIs = (r: ShiftRow) => {
    const told = readTold(r.told);
    return told !== null && JSON.stringify(told) === JSON.stringify(toldOf(r));
  };
  const line = (key: string, kind: LineKind, c: (typeof contracts)[number], fields: DimonaFields, due: DimonaLine["due"]): DimonaLine => {
    const made: DimonaLine = {
      key,
      kind,
      staffId: c.staff_id,
      name: staff.get(c.staff_id) ?? "",
      contractId: c.id,
      fields,
      shiftIds: [],
      due,
      status: "todo",
      draft: false,
      filed: null,
    };
    lines.set(key, made);
    return made;
  };

  for (const r of rows) {
    const c = contracts.find((k) => k.staff_id === r.staff_id && k.starts_on <= r.day && (k.ends_on === null || k.ends_on >= r.day));
    if (!c || c.via_agency === 1 || c.worker_type === "OTH") continue;
    const perDay = c.worker_type === "EXT" || (c.worker_type === "FLX" && c.written !== 1);
    let l: DimonaLine;
    if (perDay) {
      l = line(
        `day:${r.id}`,
        "day",
        c,
        {
          workerType: c.worker_type,
          startingDate: r.day,
          endingDate: r.end_min > 1440 ? addDays(r.day, 1) : r.day,
          startingTime: clock(r.start_min),
          endingTime: clock(r.end_min),
          plannedHoursNumber: null,
        },
        { day: r.day, min: r.start_min },
      );
    } else {
      const quarter = quarterOf(r.day);
      const key = `quarter:${c.id}:${quarter}`;
      const q = quarterDays(quarter);
      l =
        lines.get(key) ??
        line(
          key,
          "quarter",
          c,
          {
            workerType: c.worker_type,
            startingDate: later(q.from, c.starts_on),
            endingDate: earlier(q.to, c.ends_on),
            startingTime: null,
            endingTime: null,
            plannedHoursNumber: c.worker_type === "STU" ? 0 : null,
          },
          // The first shift of the quarter: rows come in order.
          { day: r.day, min: r.start_min },
        );
      if (c.worker_type === "STU")
        l.fields.plannedHoursNumber! += studentHours({ startMin: r.start_min, endMin: r.end_min, breakMin: Number(r.break_min) });
    }
    l.shiftIds.push(r.id);
    if (!asIs(r)) l.draft = true;
  }
  for (const c of contracts)
    if (c.worker_type === "OTH" && c.via_agency !== 1 && ((c.starts_on >= opts.from && c.starts_on <= opts.to) || last.has(`hire:${c.id}`)))
      line(
        `hire:${c.id}`,
        "hire",
        c,
        {
          workerType: "OTH",
          startingDate: c.starts_on,
          endingDate: c.ends_on,
          startingTime: null,
          endingTime: null,
          plannedHoursNumber: null,
        },
        { day: c.starts_on, min: 0 },
      );

  for (const [key, r] of last) {
    const stored = parse(r.payload);
    if (!stored) continue;
    const l = lines.get(key);
    const filed = { fields: stored.fields, at: Number(r.created_at), number: r.rsz_declaration_id };
    if (l) {
      if (r.kind === "cancel") continue; // cancelled, and planned again: to file anew
      l.filed = filed;
      l.status = same(l.fields, stored.fields) ? "filed" : "change";
    } else if (
      r.kind !== "cancel" &&
      stored.fields.startingDate <= to &&
      (stored.fields.endingDate ?? stored.fields.startingDate) >= from
    ) {
      // Declared, and the work is no longer on the roster.
      lines.set(key, {
        key,
        kind: stored.kind,
        staffId: stored.staffId,
        name: staff.get(stored.staffId) ?? "",
        contractId: r.contract_id,
        fields: stored.fields,
        shiftIds: [],
        // A day's declaration can be cancelled until the end of that day; a period only before it starts.
        due: stored.kind === "day" ? { day: stored.fields.startingDate, min: 1440 } : stored.due,
        status: "cancel",
        draft: false,
        filed,
      });
    }
  }
  const shown = (l: DimonaLine) => {
    if (l.kind === "day" || l.kind === "hire") return l.fields.startingDate >= opts.from && l.fields.startingDate <= opts.to;
    return l.fields.startingDate <= opts.to && (l.fields.endingDate ?? l.fields.startingDate) >= opts.from;
  };
  return [...lines.values()]
    .filter(shown)
    .sort(
      (a, b) => a.due.day.localeCompare(b.due.day) || a.due.min - b.due.min || a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
    );
}

/** The shifts whose declaration is on record (whatever changed since: that is the list's business). */
export async function declaredShiftIds(scope: CompanyScope, from: string, to: string): Promise<Set<string>> {
  return new Set(
    (await dimonaLines(scope, { from, to })).filter((l) => l.filed !== null && l.status !== "cancel").flatMap((l) => l.shiftIds),
  );
}

/**
 * Marks a line as done at the RSZ, keeping what was declared: the first time a declaration, after a change an
 * update, for work that is gone a cancellation. `number` is the RSZ's declaration number, for whoever wants it kept.
 */
export async function markFiled(
  scope: CompanyScope,
  input: { key?: unknown; number?: unknown; from: string; to: string; userId: string | null },
  now = Date.now(),
): Promise<DimonaLine> {
  const key = typeof input.key === "string" ? input.key : "";
  const l = (await dimonaLines(scope, { from: input.from, to: input.to })).find((x) => x.key === key);
  if (!l) throw new InputError("That line isn't on the list any more. Open the list again.", "key");
  if (l.status === "filed") return l;
  const number = typeof input.number === "string" && input.number.trim() ? input.number.trim().slice(0, 40) : null;
  const stored: Stored = { kind: l.kind, staffId: l.staffId, fields: l.fields, due: l.due };
  await scope
    .insertInto("dimona_declarations", {
      id: crypto.randomUUID(),
      contract_id: l.contractId,
      kind: l.status === "cancel" ? "cancel" : l.status === "change" ? "update" : l.kind === "day" ? "daily" : "in",
      payload: JSON.stringify(stored),
      // Filed by a person, outside the app: accepted as far as the app knows.
      status: "A",
      rsz_declaration_id: number,
      period_id: null,
      answer: null,
      created_at: now,
      sent_at: null,
      answered_at: null,
      line_key: l.key,
      staff_id: l.staffId,
      filed_by: input.userId,
    })
    .execute();
  const after = (await dimonaLines(scope, { from: input.from, to: input.to })).find((x) => x.key === key);
  return after ?? { ...l, status: "filed", filed: { fields: l.fields, at: now, number } };
}
/** Takes the last mark of a line off again, for a tap on the wrong line. */
export async function unmarkFiled(scope: CompanyScope, key: string): Promise<void> {
  const last = (await records(scope)).get(key);
  if (!last) throw new InputError("Nothing is marked for that line.", "key");
  await scope.deleteFrom("dimona_declarations").where("id", "=", last.id).execute();
}

/* ---- national numbers ---- */

/** A Belgian national number (or BIS number): 11 digits, the last two a check on the first nine. */
export function cleanNationalNumber(raw: unknown): string {
  const digits = typeof raw === "string" ? raw.replace(/[\s.-]/g, "") : "";
  const wrong = () => new InputError("A national number has 11 digits, as on the identity card: 85.07.30-033.28.", "nationalNumber");
  if (!/^\d{11}$/.test(digits)) throw wrong();
  const badCheck = () =>
    new InputError(
      "These 11 digits are not a valid national number: the last two digits do not match the first nine. Check each digit.",
      "nationalNumber",
    );
  const check = Number(digits.slice(9));
  const ok = (n: number) => 97 - (n % 97) === check;
  // Born from 2000 on: a 2 goes in front before the sum.
  if (!ok(Number(digits.slice(0, 9))) && !ok(Number(`2${digits.slice(0, 9)}`))) throw badCheck();
  return digits;
}
const context = (staffId: string) => `staff.national_number_sealed:${staffId}`;
/** Keeps a person's national number, sealed; empty takes it away. */
export async function setNationalNumber(scope: CompanyScope, sealer: Sealer, staffId: string, raw: unknown): Promise<void> {
  const person = await scope.selectFrom("staff").select("id").where("id", "=", staffId).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more.", "staffId");
  const empty = raw == null || (typeof raw === "string" && raw.trim() === "");
  await scope
    .updateTable("staff")
    .set({ national_number_sealed: empty ? null : sealer.seal(cleanNationalNumber(raw), context(staffId)) })
    .where("id", "=", staffId)
    .execute();
}
/** The national numbers of these people, opened. Only for a role with `hr`; the caller writes it to the security log. */
export async function nationalNumbers(scope: CompanyScope, sealer: Sealer, staffIds?: string[]): Promise<Map<string, string>> {
  const rows = await scope
    .selectFrom("staff")
    .select(["id", "national_number_sealed"])
    .where("national_number_sealed", "is not", null)
    .execute();
  const out = new Map<string, string>();
  for (const r of rows) {
    if (staffIds && !staffIds.includes(r.id)) continue;
    try {
      out.set(r.id, sealer.open(r.national_number_sealed!, context(r.id)));
    } catch {
      // Sealed with another key: shown as missing, never as a wrong number.
    }
  }
  return out;
}
/** Who has a number on file, without opening any. */
export async function hasNationalNumber(scope: CompanyScope): Promise<Set<string>> {
  const rows = await scope.selectFrom("staff").select("id").where("national_number_sealed", "is not", null).execute();
  return new Set(rows.map((r) => r.id));
}

/** The list as rows for a CSV file, headed with the Dimona's field names. */
export function dimonaTable(lines: DimonaLine[], opts: { numbers: Map<string, string>; employerNumber: string | null }): string[][] {
  const head = [
    "status",
    "fileBefore",
    "name",
    "INSS",
    "employerNumber",
    "workerType",
    "startingDate",
    "startingTime",
    "endingDate",
    "endingTime",
    "plannedHoursNumber",
    "declarationNumber",
  ];
  return [
    head,
    ...lines.map((l) => [
      l.status,
      `${l.due.day} ${l.due.min >= 1440 ? "24:00" : formatTime(l.due.min)}`,
      l.name,
      opts.numbers.get(l.staffId) ?? "",
      opts.employerNumber ?? "",
      l.fields.workerType,
      l.fields.startingDate,
      l.fields.startingTime ?? "",
      l.fields.endingDate ?? "",
      l.fields.endingTime ?? "",
      l.fields.plannedHoursNumber === null ? "" : String(l.fields.plannedHoursNumber),
      l.filed?.number ?? "",
    ]),
  ];
}

/**
 * Rows as a CSV file with a byte-order mark (so Excel reads accents); `semicolon` for spreadsheets set to a
 * decimal comma, as in Belgium. A cell that starts like a formula gets a leading quote, so a spreadsheet never runs it.
 */
export function csvOf(rows: string[][], semicolon = false): string {
  const sep = semicolon ? ";" : ",";
  const cell = (v: string) => {
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return (semicolon ? /[";\r\n]/ : /[",\r\n]/).test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${rows.map((r) => r.map(cell).join(sep)).join("\r\n")}\r\n`;
}
