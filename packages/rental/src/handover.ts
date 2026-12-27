import { InputError, type CompanyScope } from "@foodcost/db";
import { checklistFor, type CheckItem } from "./checklists.ts";

/*
 * Deposit, hand-over and take-back (ADR 0044, phase 3). The deposit is only recorded: the amount agreed, when it was taken and
 * what was kept at the end. Hand-over moves a confirmed booking to out and take-back moves it to returned, each with a checklist per
 * line and the customer's name typed as their signature. A booking is closed once the deposit, if one was taken, is settled.
 */
export type DepositState = "none" | "owed" | "held" | "settled";
const CENTS_MAX = 1_000_000_000;

export function depositState(r: {
  deposit_cents: number;
  deposit_taken_at: number | null;
  deposit_settled_at: number | null;
}): DepositState {
  if (Number(r.deposit_cents) <= 0 && r.deposit_taken_at === null) return "none";
  if (r.deposit_settled_at !== null) return "settled";
  return r.deposit_taken_at !== null ? "held" : "owed";
}

async function load(scope: CompanyScope, id: string) {
  const r = await scope.selectFrom("rental_bookings").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That booking is gone.");
  return r;
}

export interface Deposit {
  cents: number;
  state: DepositState;
  takenAt: number | null;
  settledAt: number | null;
  keptCents: number;
  note: string | null;
}

export async function getDeposit(scope: CompanyScope, id: string): Promise<Deposit> {
  const r = await load(scope, id);
  return {
    cents: Number(r.deposit_cents),
    state: depositState(r),
    takenAt: r.deposit_taken_at === null ? null : Number(r.deposit_taken_at),
    settledAt: r.deposit_settled_at === null ? null : Number(r.deposit_settled_at),
    keptCents: Number(r.deposit_kept_cents),
    note: r.deposit_note,
  };
}

export async function setDeposit(scope: CompanyScope, id: string, cents: unknown, now = Date.now()): Promise<void> {
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 0 || cents > CENTS_MAX)
    throw new InputError("Give the deposit in whole cents.", "cents");
  const r = await load(scope, id);
  if (r.status === "cancelled" || r.status === "closed") throw new InputError("This booking is finished, so its deposit can't change.");
  if (r.deposit_taken_at !== null) throw new InputError("The deposit was already taken. Settle it, or settle it with nothing kept.");
  await scope.updateTable("rental_bookings").set({ deposit_cents: cents, updated_at: now }).where("id", "=", id).execute();
}

export async function takeDeposit(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const r = await load(scope, id);
  if (r.status === "cancelled" || r.status === "closed") throw new InputError("This booking is finished.");
  if (Number(r.deposit_cents) <= 0) throw new InputError("There is no deposit on this booking. Set an amount first.");
  if (r.deposit_taken_at !== null) return;
  await scope.updateTable("rental_bookings").set({ deposit_taken_at: now, updated_at: now }).where("id", "=", id).execute();
}

/** The deposit is given back, less what was kept (for damage, say). Keeping anything needs a reason. */
export async function settleDeposit(
  scope: CompanyScope,
  id: string,
  input: { keptCents?: unknown; note?: unknown },
  now = Date.now(),
): Promise<void> {
  const r = await load(scope, id);
  if (r.deposit_taken_at === null) throw new InputError("The deposit was not taken, so there is nothing to settle.");
  if (r.deposit_settled_at !== null) throw new InputError("The deposit is already settled.");
  const kept = input.keptCents === undefined ? 0 : input.keptCents;
  if (typeof kept !== "number" || !Number.isInteger(kept) || kept < 0 || kept > Number(r.deposit_cents))
    throw new InputError("What is kept must be from nothing up to the whole deposit, in whole cents.", "keptCents");
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string") throw new InputError("The note must be text.", "note");
    note = input.note.trim() || null;
    if (note && note.length > 300) throw new InputError("Keep the note to 300 characters or fewer.", "note");
  }
  if (kept > 0 && !note) throw new InputError("Say why part of the deposit is kept.", "note");
  await scope
    .updateTable("rental_bookings")
    .set({ deposit_settled_at: now, deposit_kept_cents: kept, deposit_note: note, updated_at: now })
    .where("id", "=", id)
    .execute();
}

export interface Answer {
  id: string;
  label: string;
  ok: boolean;
}
export interface InspectionLine {
  lineId: string;
  assetName: string;
  qty: number;
  checks: CheckItem[];
  done: { answers: Answer[]; note: string | null; signedName: string | null; at: number } | null;
}
export interface Handover {
  out: InspectionLine[];
  back: InspectionLine[];
}

function parseAnswers(raw: string): Answer[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((a): a is Answer => !!a && typeof a.id === "string" && typeof a.label === "string") : [];
  } catch {
    return [];
  }
}

export async function getHandover(scope: CompanyScope, id: string): Promise<Handover> {
  await load(scope, id);
  const lines = await scope
    .selectFrom("rental_booking_lines")
    .innerJoin("rental_assets", "rental_assets.id", "rental_booking_lines.asset_id")
    .select([
      "rental_booking_lines.id as id",
      "rental_assets.name as name",
      "rental_assets.category as category",
      "rental_booking_lines.qty as qty",
    ])
    .where("rental_booking_lines.booking_id", "=", id)
    .orderBy("rental_assets.name")
    .execute();
  const inspections = await scope.selectFrom("rental_inspections").selectAll().where("booking_id", "=", id).execute();
  const build = async (phase: "out" | "back"): Promise<InspectionLine[]> => {
    const out: InspectionLine[] = [];
    for (const l of lines) {
      const done = inspections.find((i) => i.line_id === l.id && i.phase === phase);
      out.push({
        lineId: l.id,
        assetName: l.name,
        qty: Number(l.qty),
        checks: (await checklistFor(scope, l.category)).items,
        done: done
          ? { answers: parseAnswers(done.answers), note: done.note, signedName: done.signed_name, at: Number(done.done_at) }
          : null,
      });
    }
    return out;
  };
  return { out: await build("out"), back: await build("back") };
}

export interface LineCheck {
  lineId?: unknown;
  ok?: unknown;
  note?: unknown;
}
export interface InspectionInput {
  signedName?: unknown;
  lines?: unknown;
}

/** One inspection for every line of the booking. `ok` lists the ids of the checks that passed; a check left out counts as a problem. */
async function inspect(
  scope: CompanyScope,
  id: string,
  phase: "out" | "back",
  input: InspectionInput,
  by: { userId: string | null },
  now: number,
): Promise<void> {
  if (typeof input.signedName !== "string" || !input.signedName.trim())
    throw new InputError("The customer types their name to sign.", "signedName");
  const signed = input.signedName.trim();
  if (signed.length > 120) throw new InputError("Keep the name to 120 characters or fewer.", "signedName");
  if (!Array.isArray(input.lines)) throw new InputError("Check every item.", "lines");
  const handover = await getHandover(scope, id);
  const todo = handover[phase];
  const given = new Map<string, LineCheck>();
  for (const raw of input.lines as LineCheck[]) {
    if (raw && typeof raw.lineId === "string") given.set(raw.lineId, raw);
  }
  for (const l of todo) if (!given.has(l.lineId)) throw new InputError(`Check ${l.assetName} too.`, "lines");
  for (const l of todo) {
    const g = given.get(l.lineId) as LineCheck;
    const ok = g.ok === undefined ? [] : g.ok;
    if (!Array.isArray(ok) || ok.some((x) => typeof x !== "string")) throw new InputError("The answers are not valid.", "lines");
    const passed = new Set(ok as string[]);
    let note: string | null = null;
    if (g.note !== undefined && g.note !== null) {
      if (typeof g.note !== "string") throw new InputError("The note must be text.", "lines");
      note = g.note.trim() || null;
      if (note && note.length > 500) throw new InputError("Keep a note to 500 characters or fewer.", "lines");
    }
    const answers: Answer[] = l.checks.map((c) => ({ id: c.id, label: c.label, ok: passed.has(c.id) }));
    await scope
      .insertInto("rental_inspections", {
        id: crypto.randomUUID(),
        booking_id: id,
        line_id: l.lineId,
        phase,
        answers: JSON.stringify(answers),
        note,
        signed_name: signed,
        done_by: by.userId,
        done_at: now,
      })
      .execute();
  }
}

/** The items go out: a confirmed booking becomes out. */
export async function handOut(
  scope: CompanyScope,
  id: string,
  input: InspectionInput,
  by: { userId: string | null },
  now = Date.now(),
): Promise<void> {
  const r = await load(scope, id);
  if (r.status !== "confirmed") throw new InputError("Only a confirmed booking can be handed over.");
  await inspect(scope, id, "out", input, by, now);
  await scope.updateTable("rental_bookings").set({ status: "out", out_at: now, updated_at: now }).where("id", "=", id).execute();
}

/** The items come back: an out booking becomes returned. */
export async function takeBack(
  scope: CompanyScope,
  id: string,
  input: InspectionInput,
  by: { userId: string | null },
  now = Date.now(),
): Promise<void> {
  const r = await load(scope, id);
  if (r.status !== "out") throw new InputError("Only a booking that is out can be taken back.");
  await inspect(scope, id, "back", input, by, now);
  await scope.updateTable("rental_bookings").set({ status: "returned", returned_at: now, updated_at: now }).where("id", "=", id).execute();
}

/** Closes a returned booking once its deposit, if one was taken, is settled. */
export async function closeBooking(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const r = await load(scope, id);
  if (r.status === "closed") return;
  if (r.status !== "returned") throw new InputError("Take the items back before closing the booking.");
  if (r.deposit_taken_at !== null && r.deposit_settled_at === null) throw new InputError("Settle the deposit before closing the booking.");
  await scope.updateTable("rental_bookings").set({ status: "closed", closed_at: now, updated_at: now }).where("id", "=", id).execute();
}

/** Bookings that need a look: returned, still not closed. */
export async function returnedCount(scope: CompanyScope): Promise<number> {
  const n = await scope
    .selectFrom("rental_bookings")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("status", "=", "returned")
    .executeTakeFirst();
  return Number(n?.n ?? 0);
}
