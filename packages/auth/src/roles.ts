import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";

/**
 * What each role may do in a company. Same roles as the current app, plus
 * "owner" for the person who created the company:
 * - owner: everything, including deleting the company
 * - admin: everything else, including people, devices and settings
 * - manager: recipes, prices, vendors, menu, stock set-up and counts
 * - cook: recipes and stock counts; never sees prices, costs or vendors
 * - kitchen_help: the same rights as a cook under its own name (John, 2026-12-11); one definition, so they can't drift
 * - chef: the rights of a cook, one level above them for tasks (John, 2026-12-12); one definition (`kitchenStaff`)
 * - viewer: reads everything except HR data, changes nothing
 * HR data (national numbers, bank accounts, contracts, wages, Dimona) is its
 * own permission, held only by owners and admins.
 * Roster `compliance` (ADR 0027) is what a planner needs for the legal side: the Dimona list, hour counters, reminders and
 * the contract details beside shifts. It was part of `roster write`; owners, admins and managers have both, so nothing moved.
 * `allergen confirm` (ADR 0028) is who may say an ingredient "contains no allergens": owners, admins and managers, and any
 * role a business gives the switch. Anyone who may write recipes may still record what an ingredient contains.
 * `order` (ADR 0029): `read` lists what was sold today (no prices), `sendback` marks a dish a guest sent back and `book` books an order for
 * the kitchen (a table or a name and its dishes, no prices); owners, admins, managers and
 * kitchen staff have both, and a business gives them to front of house staff through a role of its own.
 * `backoffice enter` (ADR 0029) opens the back office at /admin/ for owners, admins and managers; every screen in it still asks
 * its own permission, so entering shows a manager only what they may use.
 * `books` (ADR 0035): `read` sees the accounts, journals and entries, `write` makes and posts entries, `close` closes a financial year.
 * Owners and admins have all three; a business gives them to a bookkeeper or an outside accountant through a role of its own.
 * `floor` (ADR 0037): `read` sees the floor plan and, later, the bookings; `write` draws the plan and takes bookings. Owners, admins and
 * managers have both; front of house and kitchen staff read.
 * `quote` (ADR 0038): `read` sees the quotes with their prices, `write` makes and changes them, `send` sends one to the customer and records the answer.
 * Owners, admins and managers have all three; nobody who is kept from prices has any, and a business gives them to others through a role of its own.
 * `request` (ADR 0039): `read` sees price requests to suppliers and what they answered, `write` makes and sends them and types the answers.
 * Owners, admins and managers have both; a business gives them to others through a role of its own.
 * `loyalty` (ADR 0040): `read` sees the program, the guests' balances and the log; `write` sets the program and the rewards; `redeem` takes a reward at the till and credits a sale; `adjust` corrects a balance by hand, with a note. Owners, admins and managers have all four; a business gives `redeem` to others through a role of its own.
 * `rental` (ADR 0044, RentOut): `read` sees the assets, bookings and calendar, `write` makes and changes bookings and assets, `handover` records a
 * pick-up or a return with its checklist and damage, `price` sets rate cards and fees. Owners, admins and managers have all four; a business gives them to
 * others through a role of its own.
 * `people` (ADR 0043): `invite` sends an invitation that also makes the person (name, email, phone, positions within one's own reach) without needing `settings write`
 * or `hr`. Owners, admins and managers have it; a business gives it to others through a role of its own.
 * `recipe organize` (John, 28 Dec): makes, renames, orders and takes away cookbooks. Owners, admins, managers and chefs have it, cooks do not.
 * `mealplan` (John, 29 Dec): `read` sees the week planner (what is planned for which meal), `write` plans, moves, copies and takes entries away. Owners, admins and
 * managers write; kitchen staff, chefs and viewers read. Costs on it are still behind `cost read`.
 * `foodsafety` (John, 1 Jan 2027): `read` sees the places to check and the readings, `write` records and corrects readings and closes issues, `setup` sets up places,
 * limits and the business's choices. Owners, admins and managers have all three; kitchen staff, chefs and front of house read and write; viewers read.
 * `roles` (read, write) is who sees and edits the roles themselves: owners write, admins read.
 * Shift planning (ADR 0017) adds three: `roster` (read everyone's shifts, plan them, publish, and override a
 * block with a reason), `task` (see and set tasks) and `clock` (clock in and out; correct someone's times).
 * A person's own shifts, tasks and clock times come with their staff record, not with a permission. In an
 * install that only plans shifts, "cook" is the role of ordinary staff.
 * The server enforces these; the screens only hide what a role cannot use.
 */
export const statements = {
  ...defaultStatements,
  recipe: ["read", "write", "delete", "organize"],
  cost: ["read"],
  price: ["read", "write"],
  menu: ["read", "write"],
  stock: ["read", "count", "setup"],
  report: ["read"],
  staff: ["read", "write", "arrange"],
  device: ["read", "write"],
  settings: ["read", "write"],
  hr: ["read", "write"],
  roster: ["read", "write", "publish", "override", "compliance"],
  task: ["read", "write"],
  clock: ["use", "correct"],
  roles: ["read", "write"],
  allergen: ["confirm"],
  backoffice: ["enter"],
  order: ["read", "sendback", "book"],
  labour: ["read"],
  books: ["read", "write", "close"],
  floor: ["read", "write"],
  quote: ["read", "write", "send"],
  request: ["read", "write"],
  loyalty: ["read", "write", "redeem", "adjust"],
  people: ["invite"],
  rental: ["read", "write", "handover", "price"],
  mealplan: ["read", "write"],
  foodsafety: ["read", "write", "setup"],
} as const;

export const ac = createAccessControl(statements);

const adminRights = {
  recipe: ["read", "write", "delete", "organize"],
  cost: ["read"],
  price: ["read", "write"],
  menu: ["read", "write"],
  stock: ["read", "count", "setup"],
  report: ["read"],
  staff: ["read", "write", "arrange"],
  device: ["read", "write"],
  settings: ["read", "write"],
  hr: ["read", "write"],
  roster: ["read", "write", "publish", "override", "compliance"],
  task: ["read", "write"],
  clock: ["use", "correct"],
  roles: ["read"],
  allergen: ["confirm"],
  backoffice: ["enter"],
  order: ["read", "sendback", "book"],
  labour: ["read"],
  books: ["read", "write", "close"],
  floor: ["read", "write"],
  quote: ["read", "write", "send"],
  request: ["read", "write"],
  loyalty: ["read", "write", "redeem", "adjust"],
  people: ["invite"],
  rental: ["read", "write", "handover", "price"],
  mealplan: ["read", "write"],
  foodsafety: ["read", "write", "setup"],
} as const;

const kitchenStaff = {
  recipe: ["read", "write"],
  menu: ["read"],
  stock: ["read", "count"],
  clock: ["use"],
  order: ["read", "sendback", "book"],
  floor: ["read"],
  mealplan: ["read"],
  foodsafety: ["read", "write"],
} as const;

export const roles = {
  owner: ac.newRole({
    ...adminRights,
    roles: ["read", "write"],
    organization: ["update", "delete"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    ac: ["create", "read", "update", "delete"],
  }),
  admin: ac.newRole({
    ...adminRights,
    organization: ["update"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
  }),
  manager: ac.newRole({
    recipe: ["read", "write", "delete", "organize"],
    cost: ["read"],
    price: ["read", "write"],
    menu: ["read", "write"],
    stock: ["read", "count", "setup"],
    report: ["read"],
    staff: ["read", "arrange"],
    device: ["read", "write"],
    settings: ["read"],
    roster: ["read", "write", "publish", "compliance"],
    task: ["read", "write"],
    clock: ["use", "correct"],
    allergen: ["confirm"],
    backoffice: ["enter"],
    order: ["read", "sendback", "book"],
    floor: ["read", "write"],
    quote: ["read", "write", "send"],
    request: ["read", "write"],
    loyalty: ["read", "write", "redeem", "adjust"],
    people: ["invite"],
    rental: ["read", "write", "handover", "price"],
    mealplan: ["read", "write"],
    foodsafety: ["read", "write", "setup"],
    invitation: ["create", "cancel"],
  }),
  // Front of house (John, 2026-12-13): serves guests. Sees the menu, recipes (for allergens), stock and today's orders, marks a dish sent
  // back, clocks in. No prices, costs or stock counts.
  front_of_house: ac.newRole({
    recipe: ["read"],
    menu: ["read"],
    stock: ["read"],
    clock: ["use"],
    order: ["read", "sendback", "book"],
    floor: ["read"],
    foodsafety: ["read", "write"],
  }),
  // Rental staff (John, 2026-12-22, ADR 0044): hands items out and takes them back in a RentOut install. Sees the rental list, never
  // the prices (`rental price`) and changes no item or booking.
  rental_staff: ac.newRole({
    rental: ["read", "handover"],
  }),
  cook: ac.newRole(kitchenStaff),
  kitchen_help: ac.newRole(kitchenStaff),
  // A chef plans shifts only for the positions an owner lists (ADR 0027): `roster write` here plans nobody until then.
  chef: ac.newRole({ ...kitchenStaff, recipe: ["read", "write", "organize"], roster: ["read", "write"], staff: ["read"] }),
  viewer: ac.newRole({
    recipe: ["read"],
    cost: ["read"],
    price: ["read"],
    menu: ["read"],
    stock: ["read"],
    report: ["read"],
    staff: ["read"],
    device: ["read"],
    settings: ["read"],
    roster: ["read"],
    task: ["read"],
    floor: ["read"],
    mealplan: ["read"],
    foodsafety: ["read"],
  }),
};

export type RoleName = keyof typeof roles;
export const ROLE_NAMES = Object.keys(roles) as RoleName[];
type Resource = Exclude<keyof typeof statements, keyof typeof defaultStatements>;
type ActionOf<R extends Resource> = (typeof statements)[R][number];

/**
 * True when `role` may do `action` on `resource`. Unknown roles may do nothing. A membership can hold several roles
 * ("manager,cook"); then any of them is enough. Roles a business saved for itself are in `access.ts`.
 */
export function can<R extends Resource>(role: string, resource: R, action: ActionOf<R>): boolean {
  return role.split(",").some((one) => {
    const name = one.trim();
    return Object.hasOwn(roles, name) && roles[name as RoleName].authorize({ [resource]: [action] } as never).success;
  });
}

/**
 * The level of a role for tasks (ADR 0022), lowest first: a task made for a level is seen by that level and the
 * ones above it, never by the ones below. Kitchen help is the lowest ("staff"); a viewer reads everything, so they
 * read at the top.
 */
export const TASK_LEVELS = ["staff", "cook", "chef", "manager", "owner"] as const;
export type TaskLevel = (typeof TASK_LEVELS)[number];
const LEVEL_OF: Record<RoleName, TaskLevel> = {
  kitchen_help: "staff",
  front_of_house: "staff",
  rental_staff: "staff",
  cook: "cook",
  chef: "chef",
  manager: "manager",
  viewer: "owner",
  admin: "owner",
  owner: "owner",
};
export function taskLevel(role: string): TaskLevel {
  let best: TaskLevel = "staff";
  for (const one of role.split(",")) {
    const name = one.trim();
    const level = Object.hasOwn(LEVEL_OF, name) ? LEVEL_OF[name as RoleName] : "staff";
    if (TASK_LEVELS.indexOf(level) > TASK_LEVELS.indexOf(best)) best = level;
  }
  return best;
}
