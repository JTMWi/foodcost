import { bundleSwitches, SWITCHES } from "./access.ts";
import type { RoleName } from "./roles.ts";

/**
 * Ready-made starting points for a role (ADR 0027). A preset is a list of switches with a value, on or off: choosing it
 * sets those and leaves every other switch as it was. A whole-role preset names every switch (what a ready-made role
 * allows is on, everything else off); a small one names a few, so presets stack. Switches stay free to flip by hand.
 * The words people read for each preset and switch are in the screen's catalogue, not here.
 */
export interface Preset {
  key: string;
  /** True for a whole role: it names every switch and is what a role "started from". */
  whole: boolean;
  on: readonly string[];
  off: readonly string[];
}

/** The ready-made roles a new role may start from. Owner is left out: it is the one role nobody copies. */
export const WHOLE_PRESETS: readonly RoleName[] = [
  "admin",
  "manager",
  "chef",
  "cook",
  "kitchen_help",
  "front_of_house",
  "rental_staff",
  "viewer",
];

const whole = (name: RoleName): Preset => {
  const on = bundleSwitches(name);
  return { key: name, whole: true, on, off: SWITCHES.filter((s) => !on.includes(s)) };
};

const small = (key: string, on: string[], off: string[] = []): Preset => ({ key, whole: false, on, off });

export const PRESETS: readonly Preset[] = [
  ...WHOLE_PRESETS.map(whole),
  small("see_costs", ["cost.read", "price.read", "report.read"]),
  small("change_prices", ["cost.read", "price.read", "price.write", "menu.read", "menu.write"]),
  small("no_prices", [], ["cost.read", "price.read", "price.write", "report.read"]),
  small("count_stock", ["stock.read", "stock.count"]),
  small("set_up_stock", ["stock.read", "stock.count", "stock.setup"]),
  small("plan_roster", ["roster.read", "roster.write"]),
  small("publish_roster", ["roster.read", "roster.publish"]),
  small("see_people", ["staff.read"]),
  small("arrange_teams", ["staff.read", "staff.arrange"]),
  small("correct_clock", ["clock.use", "clock.correct"]),
  small("give_tasks", ["task.read", "task.write"]),
  small("confirm_allergens", ["allergen.confirm"]),
  small("enter_back_office", ["backoffice.enter"]),
  small("handle_orders", ["order.read", "order.sendback", "order.book"]),
  small("see_compliance", ["roster.read", "roster.compliance"]),
  small("see_labour_cost", ["roster.read", "labour.read"]),
  small("keep_books", ["books.read", "books.write"]),
  small("edit_floor_plan", ["floor.read", "floor.write"]),
  small("run_loyalty", ["loyalty.read", "loyalty.write", "loyalty.redeem", "loyalty.adjust"]),
  small("take_loyalty", ["loyalty.redeem"]),
  small("handle_quotes", ["quote.read", "quote.write", "quote.send", "price.read", "menu.read"]),
  small("invite_people", ["people.invite", "staff.read"]),
  small("handle_rentals", ["rental.read", "rental.write", "rental.handover"]),
  small("set_rental_prices", ["rental.read", "rental.price"]),
  small("check_temperatures", ["foodsafety.read", "foodsafety.write"]),
  small("set_up_food_safety", ["foodsafety.read", "foodsafety.write", "foodsafety.setup"]),
  small("plan_meals", ["mealplan.read", "mealplan.write", "recipe.read"]),
  small("handle_requests", ["request.read", "request.write", "price.read", "recipe.read"]),
];

export function presetOf(key: string): Preset | undefined {
  return PRESETS.find((p) => p.key === key);
}

/** What `switches` has turned on and off compared with a whole-role preset's switches (what it set). */
export function changedFrom(base: readonly string[], switches: readonly string[]): { on: string[]; off: string[] } {
  const has = new Set(switches);
  const was = new Set(base);
  return { on: switches.filter((s) => !was.has(s)), off: base.filter((s) => !has.has(s)) };
}
