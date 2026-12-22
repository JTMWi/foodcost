import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * The loyalty program of one business (ADR 0040): how a sale earns, whether stamps are on, when idle cards expire, which details a
 * guest is asked for, and the list of rewards. Business settings only: nothing here is about a person.
 */
export const MODES = ["off", "optional", "required"] as const;
export type Mode = (typeof MODES)[number];
export const EARN_BASES = ["euro", "item", "purchase"] as const;

export interface Program {
  earnBasis: (typeof EARN_BASES)[number];
  pointsPerUnit: number;
  /** `all` items earn, or only the menu items named in `itemIds`. */
  itemsScope: "all" | "certain";
  itemIds: string[];
  stampsOn: boolean;
  stampMinCents: number;
  stampGoal: number;
  /** Months without a visit after which points expire and the card is closed. */
  expireMonths: number;
  firstNameMode: Mode;
  emailMode: Mode;
  birthDateMode: Mode;
  /** One balance across the sites, or one per site. */
  shareSites: boolean;
  /** Points a guest gets once a year around their birthday; 0 = no birthday reward. Needs the birth date to be asked. */
  birthdayPoints: number;
  /** The reward size, in the reward's own unit, from which the guest must confirm on their own page; 0 = never. */
  confirmFrom: number;
}

export const PROGRAM_DEFAULTS: Program = {
  earnBasis: "euro",
  pointsPerUnit: 1,
  itemsScope: "all",
  itemIds: [],
  stampsOn: false,
  stampMinCents: 0,
  stampGoal: 10,
  expireMonths: 24,
  firstNameMode: "optional",
  emailMode: "optional",
  birthDateMode: "off",
  shareSites: true,
  birthdayPoints: 0,
  confirmFrom: 0,
};

const whole = (v: unknown, min: number, max: number, field: string, what: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
    throw new InputError(`Type ${what} as a whole number from ${min} to ${max}.`, field);
  return v;
};
const choice = <T extends string>(v: unknown, list: readonly T[], field: string, what: string): T => {
  if (typeof v !== "string" || !(list as readonly string[]).includes(v)) throw new InputError(`Choose ${what}.`, field);
  return v as T;
};

/** The program as saved, or the standard one before a business has chosen. */
export async function getProgram(scope: CompanyScope): Promise<Program> {
  const row = await scope.selectFrom("loyalty_programs").selectAll().executeTakeFirst();
  if (!row) return { ...PROGRAM_DEFAULTS };
  const items = await scope.selectFrom("loyalty_program_items").select("menu_item_id").orderBy("menu_item_id").execute();
  return {
    earnBasis: row.earn_basis,
    pointsPerUnit: row.points_per_unit,
    itemsScope: row.items_scope,
    itemIds: items.map((i) => i.menu_item_id),
    stampsOn: row.stamps_on === 1,
    stampMinCents: row.stamp_min_cents,
    stampGoal: row.stamp_goal,
    expireMonths: row.expire_months,
    firstNameMode: row.first_name_mode,
    emailMode: row.email_mode,
    birthDateMode: row.birth_date_mode,
    shareSites: row.share_sites === 1,
    birthdayPoints: row.birthday_points,
    confirmFrom: row.confirm_from,
  };
}

/** Saves the program; what is left out stays as it was. Only the items that changed are written. */
export async function saveProgram(scope: CompanyScope, input: Record<string, unknown>, now = Date.now()): Promise<Program> {
  const old = await getProgram(scope);
  const next: Program = { ...old };
  if (input.earnBasis !== undefined)
    next.earnBasis = choice(input.earnBasis, EARN_BASES, "earnBasis", "points per euro, per item or per purchase");
  if (input.pointsPerUnit !== undefined)
    next.pointsPerUnit = whole(input.pointsPerUnit, 1, 1000, "pointsPerUnit", "the points a sale earns");
  if (input.itemsScope !== undefined)
    next.itemsScope = choice(input.itemsScope, ["all", "certain"] as const, "itemsScope", "all items or certain items");
  if (input.stampsOn !== undefined) next.stampsOn = input.stampsOn === true;
  if (input.stampMinCents !== undefined)
    next.stampMinCents = whole(input.stampMinCents, 0, 1_000_000, "stampMinCents", "the least a sale must be for a stamp");
  if (input.stampGoal !== undefined) next.stampGoal = whole(input.stampGoal, 2, 100, "stampGoal", "the stamps on a card");
  if (input.expireMonths !== undefined)
    next.expireMonths = whole(input.expireMonths, 3, 120, "expireMonths", "the months before an idle card expires");
  if (input.firstNameMode !== undefined)
    next.firstNameMode = choice(input.firstNameMode, MODES, "firstNameMode", "whether the first name is asked");
  if (input.emailMode !== undefined) next.emailMode = choice(input.emailMode, MODES, "emailMode", "whether the email is asked");
  if (input.birthDateMode !== undefined)
    next.birthDateMode = choice(input.birthDateMode, MODES, "birthDateMode", "whether the birth date is asked");
  if (input.shareSites !== undefined) next.shareSites = input.shareSites === true;
  if (input.birthdayPoints !== undefined)
    next.birthdayPoints = whole(input.birthdayPoints, 0, 100_000, "birthdayPoints", "the points for a birthday (0 for none)");
  if (input.confirmFrom !== undefined)
    next.confirmFrom = whole(input.confirmFrom, 0, 100_000, "confirmFrom", "the reward size from which the guest confirms (0 for never)");
  if (input.itemIds !== undefined) {
    if (!Array.isArray(input.itemIds) || input.itemIds.some((i) => typeof i !== "string" || !i))
      throw new InputError("Choose the items from the menu.", "itemIds");
    next.itemIds = [...new Set(input.itemIds as string[])].sort();
  }
  if (next.birthdayPoints > 0 && next.birthDateMode === "off")
    throw new InputError("To give a birthday reward, ask for the birth date first (optional or required).", "birthdayPoints");
  if (next.itemsScope === "certain" && next.itemIds.length === 0)
    throw new InputError("Choose at least one menu item that earns, or let every item earn.", "itemIds");

  const row = {
    earn_basis: next.earnBasis,
    points_per_unit: next.pointsPerUnit,
    items_scope: next.itemsScope,
    stamps_on: next.stampsOn ? 1 : 0,
    stamp_min_cents: next.stampMinCents,
    stamp_goal: next.stampGoal,
    expire_months: next.expireMonths,
    first_name_mode: next.firstNameMode,
    email_mode: next.emailMode,
    birth_date_mode: next.birthDateMode,
    share_sites: next.shareSites ? 1 : 0,
    birthday_points: next.birthdayPoints,
    confirm_from: next.confirmFrom,
    updated_at: now,
  };
  const exists = await scope.selectFrom("loyalty_programs").select("id").executeTakeFirst();
  if (exists) await scope.updateTable("loyalty_programs").set(row).where("id", "=", exists.id).execute();
  else await scope.insertInto("loyalty_programs", { id: crypto.randomUUID(), ...row }).execute();

  const have = new Set(old.itemIds);
  const want = new Set(next.itemIds);
  for (const id of have) if (!want.has(id)) await scope.deleteFrom("loyalty_program_items").where("menu_item_id", "=", id).execute();
  for (const id of want)
    if (!have.has(id)) await scope.insertInto("loyalty_program_items", { id: crypto.randomUUID(), menu_item_id: id }).execute();
  return next;
}

export interface Reward {
  id: string;
  name: string;
  kind: "item" | "percent";
  menuItemId: string | null;
  percent: number | null;
  cost: number;
  unit: "points" | "stamps";
  active: boolean;
}
type RewardRow = {
  id: string;
  name: string;
  kind: "item" | "percent";
  menu_item_id: string | null;
  percent: number | null;
  cost: number;
  unit: "points" | "stamps";
  active: number;
};
const rewardView = (r: RewardRow): Reward => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  menuItemId: r.menu_item_id,
  percent: r.percent,
  cost: r.cost,
  unit: r.unit,
  active: r.active === 1,
});

export async function listRewards(scope: CompanyScope, onlyActive = false): Promise<Reward[]> {
  let q = scope.selectFrom("loyalty_rewards").selectAll().orderBy("created_at").orderBy("id");
  if (onlyActive) q = q.where("active", "=", 1);
  return (await q.execute()).map(rewardView);
}

/** A reward is a free menu item or a percentage off a line, for a number of points or stamps. Changing the cost never touches past redemptions. */
export async function saveReward(scope: CompanyScope, input: Record<string, unknown>, id?: string, now = Date.now()): Promise<Reward> {
  const old = id ? await scope.selectFrom("loyalty_rewards").selectAll().where("id", "=", id).executeTakeFirst() : undefined;
  if (id && !old) throw new InputError("That reward is gone.");
  const name = typeof input.name === "string" ? input.name.trim() : (old?.name ?? "");
  if (!name || name.length > 80) throw new InputError("Give the reward a name of up to 80 characters.", "name");
  const kind =
    input.kind === undefined && old
      ? old.kind
      : choice(input.kind, ["item", "percent"] as const, "kind", "a free item or a percentage off");
  const menuItemId = kind === "item" ? (typeof input.menuItemId === "string" ? input.menuItemId : (old?.menu_item_id ?? "")) : null;
  if (kind === "item" && !menuItemId) throw new InputError("Choose the menu item the guest gets.", "menuItemId");
  const percent = kind === "percent" ? whole(input.percent ?? old?.percent, 1, 100, "percent", "the percentage off") : null;
  const cost = whole(input.cost ?? old?.cost, 1, 100_000, "cost", "what the reward costs");
  const unit = choice(input.unit ?? old?.unit ?? "points", ["points", "stamps"] as const, "unit", "points or stamps");
  const active = input.active === undefined ? (old?.active ?? 1) : input.active === true ? 1 : 0;
  const row = { name, kind, menu_item_id: menuItemId, percent, cost, unit, active };
  if (old) {
    await scope.updateTable("loyalty_rewards").set(row).where("id", "=", old.id).execute();
    return rewardView({ ...old, ...row });
  }
  const made = { id: crypto.randomUUID(), ...row, created_at: now };
  await scope.insertInto("loyalty_rewards", made).execute();
  return rewardView(made);
}
