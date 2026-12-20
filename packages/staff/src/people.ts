import {
  ConflictError,
  createRow,
  deleteRow,
  InputError,
  updateRow,
  type ChangeContext,
  type CompanyScope,
  type WorkerType,
} from "@foodcost/db";
import { passReportsUp } from "./managers.ts";
import { cleanName, dayBefore, optionalDate, optionalText } from "./text.ts";

/**
 * People who work for the business, whether or not they sign in (ADR 0004), with what they can do and the
 * contract they work under. No wages are kept here, and nothing is declared from here (ADR 0017).
 *
 * A change of terms is a new contract from a date; the one before it ends the day before. Correcting a
 * contract is for a mistake in what was typed.
 */
export const CONTRACT_KINDS = ["fixed", "student", "flexi", "extra"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
const WORKER_TYPE: Record<ContractKind, WorkerType> = { fixed: "OTH", student: "STU", flexi: "FLX", extra: "EXT" };
const KIND_OF = Object.fromEntries(Object.entries(WORKER_TYPE).map(([k, v]) => [v, k])) as Record<WorkerType, ContractKind>;

export interface ContractView {
  id: string;
  kind: ContractKind;
  startsOn: string;
  endsOn: string | null;
  /** Hours a week in the contract; null when it names none (an extra, a flexi-job). */
  weeklyHours: number | null;
  /** Gross hourly wage in cents; null when none is written. Only with HR access, like the rest of the contract. */
  hourlyWageCents: number | null;
  siteId: string | null;
  /** A roster that changes from week to week. */
  variableRoster: boolean;
  /** Written or oral; only a flexi-job contract may be oral. */
  written: boolean;
  /** Through an agency: planned here, declared by the agency. */
  viaAgency: boolean;
}
export interface PersonView {
  id: string;
  name: string;
  legalName: string | null;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  /** The login this person signs in with, if any. */
  userId: string | null;
  archived: boolean;
  positionIds: string[];
  /** The contract of today, else the next one, else the last one. Left out for roles without HR access. */
  contract?: ContractView | null;
  /** Every contract, newest first. Only on one person, and only with HR access. */
  contracts?: ContractView[];
}
export interface PersonInput {
  name?: unknown;
  legalName?: unknown;
  email?: unknown;
  phone?: unknown;
  birthDate?: unknown;
  userId?: unknown;
  positionIds?: unknown;
  archived?: unknown;
}
export interface ContractInput {
  kind?: unknown;
  startsOn?: unknown;
  endsOn?: unknown;
  weeklyHours?: unknown;
  /** Euros an hour as a number, or empty for none. */
  hourlyWage?: unknown;
  siteId?: unknown;
  variableRoster?: unknown;
  written?: unknown;
  viaAgency?: unknown;
}

type ContractRow = {
  id: string;
  staff_id: string;
  site_id: string | null;
  worker_type: WorkerType;
  starts_on: string;
  ends_on: string | null;
  weekly_minutes: number | null;
  hourly_wage_cents: number | null;
  written: number;
  via_agency: number;
  variable_roster: number;
};
const contractView = (r: ContractRow): ContractView => ({
  id: r.id,
  kind: KIND_OF[r.worker_type],
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  weeklyHours: r.weekly_minutes == null ? null : r.weekly_minutes / 60,
  hourlyWageCents: r.hourly_wage_cents,
  siteId: r.site_id,
  variableRoster: r.variable_roster === 1,
  written: r.written === 1,
  viaAgency: r.via_agency === 1,
});

const contractRows = (scope: CompanyScope): Promise<ContractRow[]> =>
  scope
    .selectFrom("employment_contracts")
    .select([
      "id",
      "staff_id",
      "site_id",
      "worker_type",
      "starts_on",
      "ends_on",
      "weekly_minutes",
      "hourly_wage_cents",
      "written",
      "via_agency",
      "variable_roster",
    ])
    .orderBy("starts_on", "desc")
    .orderBy("id")
    .execute();

/** Newest first in, the contract that counts on `today` out. */
export function currentContract<T extends { startsOn: string; endsOn: string | null }>(contracts: T[], today: string): T | null {
  const now = contracts.find((c) => c.startsOn <= today && (c.endsOn == null || c.endsOn >= today));
  if (now) return now;
  const next = contracts.filter((c) => c.startsOn > today).at(-1);
  return next ?? contracts[0] ?? null;
}

export async function listPeople(
  scope: CompanyScope,
  opts: { withContracts: boolean; today: string; archived?: boolean },
): Promise<PersonView[]> {
  const staff = await scope
    .selectFrom("staff")
    .select(["id", "display_name", "legal_name", "email", "phone", "birth_date", "user_id", "archived_at"])
    .execute();
  // A person's positions in the order of the positions list (by name).
  const order = (await scope.selectFrom("positions").select(["id", "name"]).where("archived_at", "is", null).execute())
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((p) => p.id);
  const has = new Map<string, Set<string>>();
  for (const l of await scope.selectFrom("staff_positions").select(["staff_id", "position_id"]).execute())
    has.set(l.staff_id, (has.get(l.staff_id) ?? new Set()).add(l.position_id));
  const positions = new Map([...has].map(([staffId, ids]) => [staffId, order.filter((id) => ids.has(id))]));
  const contracts = new Map<string, ContractView[]>();
  if (opts.withContracts)
    for (const r of await contractRows(scope)) contracts.set(r.staff_id, [...(contracts.get(r.staff_id) ?? []), contractView(r)]);
  return staff
    .filter((s) => opts.archived || s.archived_at == null)
    .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.id.localeCompare(b.id))
    .map((s) => ({
      id: s.id,
      name: s.display_name,
      legalName: s.legal_name,
      email: s.email,
      phone: s.phone,
      birthDate: s.birth_date,
      userId: s.user_id,
      archived: s.archived_at != null,
      positionIds: positions.get(s.id) ?? [],
      ...(opts.withContracts ? { contract: currentContract(contracts.get(s.id) ?? [], opts.today) } : {}),
    }));
}

export async function getPerson(scope: CompanyScope, id: string, opts: { withContracts: boolean; today: string }): Promise<PersonView> {
  const person = (await listPeople(scope, { ...opts, archived: true })).find((p) => p.id === id);
  if (!person) throw new InputError("That person isn't in the list any more.", "id");
  if (!opts.withContracts) return person;
  return { ...person, contracts: (await contractRows(scope)).filter((r) => r.staff_id === id).map(contractView) };
}

function email(raw: unknown): string | null {
  const text = optionalText(raw, "email", 200, "email address");
  if (text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw new InputError("That doesn't look like an email address.", "email");
  return text;
}
/** A phone number: digits with the usual separators, an optional + at the start, 6 to 15 digits. */
function phone(raw: unknown): string | null {
  const text = optionalText(raw, "phone", 40, "phone number");
  if (text === null) return null;
  const digits = text.replace(/\D/g, "").length;
  if (!/^\+?[\d\s().\-/]+$/.test(text) || digits < 6 || digits > 15)
    throw new InputError("That doesn't look like a phone number. Use digits, for example +32 470 12 34 56.", "phone");
  return text;
}
function birthDate(raw: unknown, today: string): string | null {
  const date = optionalDate(raw, "birthDate");
  if (date && (date > today || date < "1900-01-01"))
    throw new InputError("Check the date of birth: it should be in the past.", "birthDate");
  return date;
}

/** The positions asked for, checked against the list, before anything is written. */
async function wantedPositions(scope: CompanyScope, raw: unknown): Promise<{ want: Set<string>; known: Set<string> }> {
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string")) throw new InputError("Choose positions from the list.", "positionIds");
  const want = new Set(raw as string[]);
  const known = new Set((await scope.selectFrom("positions").select("id").where("archived_at", "is", null).execute()).map((p) => p.id));
  for (const id of want)
    if (!known.has(id)) throw new InputError("One of the positions isn't in the list any more. Choose again.", "positionIds");
  return { want, known };
}
async function setPositions(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  { want, known }: { want: Set<string>; known: Set<string> },
  label: string,
) {
  const have = await scope.selectFrom("staff_positions").select(["id", "position_id"]).where("staff_id", "=", staffId).execute();
  // Only what changed is written (ADR 0005). A position that was archived stays on the person, out of sight.
  const kept = new Set<string>();
  for (const row of have) {
    if (!known.has(row.position_id)) continue;
    if (want.has(row.position_id) && !kept.has(row.position_id)) kept.add(row.position_id);
    else await deleteRow(scope, ctx, "staff_positions", row.id, label);
  }
  for (const id of want)
    if (!kept.has(id))
      await createRow(scope, ctx, "staff_positions", { id: crypto.randomUUID(), staff_id: staffId, position_id: id }, label);
}

async function loginFree(scope: CompanyScope, userId: string, except?: string) {
  const other = await scope.selectFrom("staff").select(["id", "display_name"]).where("user_id", "=", userId).execute();
  const taken = other.find((s) => s.id !== except);
  if (taken)
    throw new ConflictError(`That login already belongs to ${taken.display_name}. A login goes with one person.`, "userId", {
      key: "That login already belongs to {{display_name}}. A login goes with one person.",
      values: { display_name: taken.display_name },
    });
}
/** The caller has checked that the login is a member of this business (it is not company data). */
function loginId(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new InputError("Choose a login from the list.", "userId");
  return raw;
}

/**
 * Links a login to the person who has its email address, so nobody has to pick it by hand. A login is a member of this
 * business (it only got in by an invitation sent to that address), and the match is made only when it is clear: the login
 * has no person yet, and exactly one person without a login, not archived, has that email (capitals do not count).
 * Returns the person linked, or null when nothing was clear enough to link.
 */
export async function linkLoginByEmail(
  scope: CompanyScope,
  ctx: ChangeContext,
  login: { userId: string; email: string },
): Promise<string | null> {
  const wanted = login.email.trim().toLowerCase();
  if (!wanted) return null;
  const rows = await scope.selectFrom("staff").select(["id", "display_name", "email", "user_id", "archived_at"]).execute();
  if (rows.some((r) => r.user_id === login.userId)) return null;
  const found = rows.filter((r) => r.user_id == null && r.archived_at == null && r.email?.trim().toLowerCase() === wanted);
  if (found.length !== 1) return null;
  await updateRow(scope, ctx, "staff", found[0]!.id, { user_id: login.userId }, `Person ${found[0]!.display_name}`);
  return found[0]!.id;
}

export async function addPerson(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: PersonInput,
  opts: { today: string; now?: number },
): Promise<string> {
  const name = cleanName(input.name);
  const userId = loginId(input.userId);
  if (userId) await loginFree(scope, userId);
  const positions = input.positionIds != null ? await wantedPositions(scope, input.positionIds) : null;
  const id = crypto.randomUUID();
  const label = `Person ${name}`;
  await createRow(
    scope,
    ctx,
    "staff",
    {
      id,
      user_id: userId,
      display_name: name,
      legal_name: optionalText(input.legalName, "legalName", 200, "official name"),
      email: email(input.email),
      phone: phone(input.phone),
      birth_date: birthDate(input.birthDate, opts.today),
      nationality: null,
      national_number_sealed: null,
      iban_sealed: null,
      address_sealed: null,
      archived_at: null,
      created_at: opts.now ?? Date.now(),
    },
    label,
  );
  if (positions) await setPositions(scope, ctx, id, positions, label);
  return id;
}

/** Changes only what `input` names. */
export async function updatePerson(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: PersonInput,
  opts: { today: string; now?: number },
): Promise<void> {
  const person = await scope.selectFrom("staff").select(["id", "display_name", "archived_at"]).where("id", "=", id).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more.", "id");
  const patch: Partial<{
    display_name: string;
    legal_name: string | null;
    email: string | null;
    phone: string | null;
    birth_date: string | null;
    user_id: string | null;
    archived_at: number | null;
  }> = {};
  if (input.name != null) patch.display_name = cleanName(input.name);
  if (input.legalName !== undefined) patch.legal_name = optionalText(input.legalName, "legalName", 200, "official name");
  if (input.email !== undefined) patch.email = email(input.email);
  if (input.phone !== undefined) patch.phone = phone(input.phone);
  if (input.birthDate !== undefined) patch.birth_date = birthDate(input.birthDate, opts.today);
  if (input.userId !== undefined) {
    patch.user_id = loginId(input.userId);
    if (patch.user_id) await loginFree(scope, patch.user_id, id);
  }
  if (input.archived != null) {
    if (typeof input.archived !== "boolean") throw new InputError("Choose archived or not.", "archived");
    if (input.archived !== (person.archived_at != null)) patch.archived_at = input.archived ? (opts.now ?? Date.now()) : null;
  }
  const positions = input.positionIds != null ? await wantedPositions(scope, input.positionIds) : null;
  const label = `Person ${patch.display_name ?? person.display_name}`;
  await updateRow(scope, ctx, "staff", id, patch, label);
  if (patch.archived_at != null) await passReportsUp(scope, ctx, id);
  if (positions) await setPositions(scope, ctx, id, positions, label);
}

interface Terms {
  worker_type: WorkerType;
  starts_on: string;
  ends_on: string | null;
  weekly_minutes: number | null;
  hourly_wage_cents: number | null;
  site_id: string | null;
  variable_roster: number;
  written: number;
  via_agency: number;
}
const flagOf = (raw: unknown, field: string): boolean => {
  if (raw == null) return false;
  if (typeof raw !== "boolean") throw new InputError("Choose yes or no.", field);
  return raw;
};
async function terms(scope: CompanyScope, input: ContractInput): Promise<Terms> {
  if (!(CONTRACT_KINDS as readonly unknown[]).includes(input.kind))
    throw new InputError("Choose the kind of contract: fixed staff, student, flexi-job or extra.", "kind");
  const kind = input.kind as ContractKind;
  const startsOn = optionalDate(input.startsOn, "startsOn");
  if (!startsOn) throw new InputError("Enter the contract start date.", "startsOn");
  const endsOn = optionalDate(input.endsOn, "endsOn");
  if (endsOn && endsOn < startsOn) throw new InputError("The end date can't be before the start date.", "endsOn");
  let weekly: number | null = null;
  if (input.weeklyHours != null && input.weeklyHours !== "") {
    const hours = Number(input.weeklyHours);
    if (typeof input.weeklyHours !== "number" || !Number.isFinite(hours) || hours <= 0 || hours > 60)
      throw new InputError("Give the hours a week as a number above 0, at most 60, or leave it empty.", "weeklyHours");
    weekly = Math.round(hours * 60);
  }
  let wage: number | null = null;
  if (input.hourlyWage != null && input.hourlyWage !== "") {
    const euros = input.hourlyWage;
    if (typeof euros !== "number" || !Number.isFinite(euros) || euros <= 0 || euros > 1000)
      throw new InputError("Give the hourly wage in euros as a number above 0, or leave it empty.", "hourlyWage");
    wage = Math.round(euros * 100);
  }
  let siteId: string | null = null;
  if (input.siteId != null && input.siteId !== "") {
    const site = await scope
      .selectFrom("sites")
      .select("id")
      .where("id", "=", String(input.siteId))
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!site) throw new InputError("That site isn't in the list any more. Choose again.", "siteId");
    siteId = site.id;
  }
  // Only a flexi-job may rest on an oral contract; everything else is written.
  const written = kind === "flexi" && input.written != null ? flagOf(input.written, "written") : true;
  return {
    worker_type: WORKER_TYPE[kind],
    starts_on: startsOn,
    ends_on: endsOn,
    weekly_minutes: weekly,
    hourly_wage_cents: wage,
    site_id: siteId,
    variable_roster: flagOf(input.variableRoster, "variableRoster") ? 1 : 0,
    written: written ? 1 : 0,
    via_agency: flagOf(input.viaAgency, "viaAgency") ? 1 : 0,
  };
}

const overlaps = (a: { starts_on: string; ends_on: string | null }, b: { starts_on: string; ends_on: string | null }) =>
  (a.ends_on == null || a.ends_on >= b.starts_on) && (b.ends_on == null || b.ends_on >= a.starts_on);

async function personName(scope: CompanyScope, staffId: string): Promise<string> {
  const person = await scope.selectFrom("staff").select("display_name").where("id", "=", staffId).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more.", "id");
  return person.display_name;
}

/**
 * New terms from a date. A contract that is still running then ends the day before; one that starts on or
 * after that date is in the way and has to be corrected or removed first.
 */
export async function addContract(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  input: ContractInput,
  now = Date.now(),
): Promise<string> {
  const name = await personName(scope, staffId);
  const t = await terms(scope, input);
  const label = `Contract of ${name}`;
  const others = (await contractRows(scope)).filter((r) => r.staff_id === staffId);
  const later = others.find((r) => r.starts_on >= t.starts_on && overlaps(r, t));
  if (later)
    throw new ConflictError(
      `${name} already has a contract from ${later.starts_on}. Start this one earlier and give it a last day before then, or correct that contract instead.`,
      "startsOn",
      {
        key: "{{name}} already has a contract from {{starts_on}}. Start this one earlier and give it a last day before then, or correct that contract instead.",
        values: { name, starts_on: later.starts_on },
      },
    );
  for (const r of others)
    if (r.starts_on < t.starts_on && (r.ends_on == null || r.ends_on >= t.starts_on))
      await updateRow(scope, ctx, "employment_contracts", r.id, { ends_on: dayBefore(t.starts_on) }, label);
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "employment_contracts",
    {
      id,
      staff_id: staffId,
      joint_committee: null,
      function_class: null,
      flexi_agreement_signed_on: null,
      created_at: now,
      ...t,
    },
    label,
  );
  return id;
}

/** Fixes what was typed wrong on one contract; it may not run into another one. */
export async function correctContract(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  id: string,
  input: ContractInput,
): Promise<void> {
  const name = await personName(scope, staffId);
  const all = (await contractRows(scope)).filter((r) => r.staff_id === staffId);
  if (!all.some((r) => r.id === id)) throw new InputError("That contract isn't there any more.", "id");
  const t = await terms(scope, input);
  const clash = all.find((r) => r.id !== id && overlaps(r, t));
  if (clash)
    throw new ConflictError(
      `That runs into the contract from ${clash.starts_on}${clash.ends_on ? ` to ${clash.ends_on}` : ""}. Change the dates so the two don't overlap.`,
      t.starts_on <= clash.starts_on ? "endsOn" : "startsOn",
      clash.ends_on
        ? {
            key: "That runs into the contract from {{starts_on}} to {{ends_on}}. Change the dates so the two don't overlap.",
            values: { starts_on: clash.starts_on, ends_on: clash.ends_on },
          }
        : {
            key: "That runs into the contract from {{starts_on}}. Change the dates so the two don't overlap.",
            values: { starts_on: clash.starts_on },
          },
    );
  await updateRow(scope, ctx, "employment_contracts", id, t, `Contract of ${name}`);
}

/** Takes away a contract that should never have been typed. */
export async function removeContract(scope: CompanyScope, ctx: ChangeContext, staffId: string, id: string): Promise<void> {
  const name = await personName(scope, staffId);
  const row = (await contractRows(scope)).find((r) => r.id === id && r.staff_id === staffId);
  if (!row) throw new InputError("That contract isn't there any more.", "id");
  await deleteRow(scope, ctx, "employment_contracts", id, `Contract of ${name}`);
}
