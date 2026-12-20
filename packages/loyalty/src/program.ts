import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * The rules of a business's program (ADR 0040): one engine. A guest earns units on a sale and a reward costs units. A stamp card is the
 * same engine with one unit for each sale of at least a minimum. Kept as the company setting `loyalty.program` (in the backup).
 */
export const PROGRAM_KEY = "loyalty.program";
export const MODES = ["points", "stamps"] as const;
export const REWARD_KINDS = ["item", "percent"] as const;
export type Mode = (typeof MODES)[number];
export interface Reward {
  id: string;
  name: string;
  /** Units it costs. */
  cost: number;
  /** `item`: a free dish (`menuItemId`), given as a discount of 100% on that line. `percent`: that much off one line. */
  kind: (typeof REWARD_KINDS)[number];
  menuItemId: string | null;
  percent: number | null;
}
export interface Program {
  mode: Mode;
  /** Points mode: one unit for each this many cents of the sale after discounts, VAT included. */
  centsPerUnit: number;
  /** Stamps mode: a sale under this earns no stamp. */
  minSaleCents: number;
  rewards: Reward[];
  /** A card with no activity for this many months is closed and erased. */
  accountIdleMonths: number;
  /** Units unused for this many months are taken off. */
  pointsExpireMonths: number;
}
export const DEFAULT_PROGRAM: Program = {
  mode: "points",
  centsPerUnit: 100,
  minSaleCents: 500,
  rewards: [],
  accountIdleMonths: 24,
  pointsExpireMonths: 12,
};
export const REWARDS_MAX = 50;
export const UNITS_MAX = 100_000;

const int = (v: unknown, min: number, max: number, field: string, words: string): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) throw new InputError(words, field);
  return n;
};

/** Checks what was typed and returns the program as it will be kept. Throws an `InputError` naming the field. */
export function cleanProgram(input: unknown): Program {
  if (typeof input !== "object" || input === null) throw new InputError("Send the program as an object.");
  const i = input as Record<string, unknown>;
  const mode = i.mode ?? DEFAULT_PROGRAM.mode;
  if (!MODES.includes(mode as Mode)) throw new InputError("Choose points or stamps.", "mode");
  const rewardsIn = i.rewards ?? [];
  if (!Array.isArray(rewardsIn)) throw new InputError("Send the rewards as a list.", "rewards");
  if (rewardsIn.length > REWARDS_MAX) throw new InputError(`Keep the list to ${REWARDS_MAX} rewards.`, "rewards");
  const seen = new Set<string>();
  const rewards = rewardsIn.map((r: Record<string, unknown>, n): Reward => {
    const name = typeof r?.name === "string" ? r.name.trim() : "";
    if (!name || name.length > 80) throw new InputError(`Reward ${n + 1}: type a name of up to 80 characters.`, "rewards");
    const kind = r.kind;
    if (!REWARD_KINDS.includes(kind as never)) throw new InputError(`Reward ${n + 1}: choose a free dish or a percent off.`, "rewards");
    const id = typeof r.id === "string" && r.id ? r.id : crypto.randomUUID();
    if (seen.has(id)) throw new InputError(`Reward ${n + 1}: two rewards have the same id.`, "rewards");
    seen.add(id);
    const cost = int(r.cost, 1, UNITS_MAX, "rewards", `Reward ${n + 1}: the cost is a whole number of units, at least 1.`);
    if (kind === "item") {
      if (typeof r.menuItemId !== "string" || !r.menuItemId)
        throw new InputError(`Reward ${n + 1}: choose the dish that is free.`, "rewards");
      return { id, name, cost, kind, menuItemId: r.menuItemId, percent: null };
    }
    return {
      id,
      name,
      cost,
      kind: "percent",
      menuItemId: null,
      percent: int(r.percent, 1, 100, "rewards", `Reward ${n + 1}: the percent is 1 to 100.`),
    };
  });
  return {
    mode: mode as Mode,
    centsPerUnit: int(
      i.centsPerUnit ?? DEFAULT_PROGRAM.centsPerUnit,
      1,
      1_000_000,
      "centsPerUnit",
      "Give how many cents of a sale make one point.",
    ),
    minSaleCents: int(
      i.minSaleCents ?? DEFAULT_PROGRAM.minSaleCents,
      0,
      100_000_000,
      "minSaleCents",
      "Give the smallest sale that earns a stamp, in cents.",
    ),
    rewards,
    accountIdleMonths: int(
      i.accountIdleMonths ?? DEFAULT_PROGRAM.accountIdleMonths,
      1,
      120,
      "accountIdleMonths",
      "Give months between 1 and 120.",
    ),
    pointsExpireMonths: int(
      i.pointsExpireMonths ?? DEFAULT_PROGRAM.pointsExpireMonths,
      1,
      120,
      "pointsExpireMonths",
      "Give months between 1 and 120.",
    ),
  };
}

export async function getProgram(scope: CompanyScope): Promise<Program> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", PROGRAM_KEY).executeTakeFirst();
  if (!row) return { ...DEFAULT_PROGRAM, rewards: [] };
  try {
    return cleanProgram(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_PROGRAM, rewards: [] };
  }
}

export async function setProgram(scope: CompanyScope, input: unknown, now = Date.now()): Promise<Program> {
  const program = cleanProgram(input);
  const value = JSON.stringify(program);
  await scope
    .insertInto("company_settings", { key: PROGRAM_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return program;
}

/** Months to milliseconds, counted as 30 days: a rule of thumb for expiry, never a calendar. */
export const monthsMs = (months: number): number => months * 30 * 24 * 3600 * 1000;
