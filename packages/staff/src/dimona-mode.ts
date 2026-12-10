import type { CompanyScope } from "@foodcost/db";

/**
 * Who files Dimona for a company: the app itself ("app") or someone else,
 * such as a social secretariat, while the app only keeps track ("tracking").
 * It can change, but only from the start of a quarter, and never for a
 * quarter that has already begun, because declarations already filed in it
 * were made under the old arrangement.
 */
export type DimonaMode = "app" | "tracking";
export interface DimonaModePeriod {
  from: Quarter;
  mode: DimonaMode;
}
/** "2027-Q1". */
export type Quarter = `${number}-Q${1 | 2 | 3 | 4}`;

export class StaffInputError extends Error {
  readonly field: string | undefined;
  constructor(message: string, field?: string) {
    super(message);
    this.name = "InputError";
    this.field = field;
  }
}

const KEY = "dimona.mode";
const DEFAULT: DimonaMode = "tracking";

export function quarterOf(isoDate: string): Quarter {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!m) throw new StaffInputError("Use a date like 2027-01-31.", "date");
  return `${Number(m[1])}-Q${Math.ceil(Number(m[2]) / 3) as 1 | 2 | 3 | 4}`;
}

export function isQuarter(s: unknown): s is Quarter {
  return typeof s === "string" && /^\d{4}-Q[1-4]$/.test(s);
}

/** The arrangement on a date, from a schedule sorted by quarter. */
export function modeOn(schedule: DimonaModePeriod[], isoDate: string): DimonaMode {
  const q = quarterOf(isoDate);
  let mode = DEFAULT;
  for (const p of schedule) if (p.from <= q) mode = p.mode;
  return mode;
}

function parseSchedule(raw: string | undefined): DimonaModePeriod[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((p): p is DimonaModePeriod => isQuarter(p?.from) && (p?.mode === "app" || p?.mode === "tracking"))
      .sort((a, b) => a.from.localeCompare(b.from));
  } catch {
    return [];
  }
}

export async function getDimonaSchedule(scope: CompanyScope): Promise<DimonaModePeriod[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  return parseSchedule(row?.value);
}

/**
 * Sets who files Dimona from a quarter onwards (the current one at the
 * earliest is refused once it has started; see above). Plans already made for
 * that quarter or later are replaced.
 */
export async function setDimonaMode(scope: CompanyScope, input: { mode: DimonaMode; from: Quarter; today: string; now: number }) {
  if (input.mode !== "app" && input.mode !== "tracking") throw new StaffInputError("Choose who files Dimona.", "mode");
  if (!isQuarter(input.from)) throw new StaffInputError("Choose a quarter, like 2027-Q1.", "from");
  if (input.from <= quarterOf(input.today)) {
    throw new StaffInputError("A change starts at the next quarter at the earliest, because this quarter has already begun.", "from");
  }
  const kept = (await getDimonaSchedule(scope)).filter((p) => p.from < input.from);
  const last = kept.at(-1)?.mode ?? DEFAULT;
  const schedule = last === input.mode ? kept : [...kept, { from: input.from, mode: input.mode }];
  const value = JSON.stringify(schedule);
  await scope
    .insertInto("company_settings", { key: KEY, value, updated_at: input.now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: input.now }))
    .execute();
  return schedule;
}
