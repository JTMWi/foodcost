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
 * - viewer: reads everything except HR data, changes nothing
 * HR data (national numbers, bank accounts, contracts, wages, Dimona) is its
 * own permission, held only by owners and admins.
 * Shift planning (ADR 0017) adds three: `roster` (read everyone's shifts, plan them, publish, and override a
 * block with a reason), `task` (see and set tasks) and `clock` (clock in and out; correct someone's times).
 * A person's own shifts, tasks and clock times come with their staff record, not with a permission. In an
 * install that only plans shifts, "cook" is the role of ordinary staff.
 * The server enforces these; the screens only hide what a role cannot use.
 */
export const statements = {
  ...defaultStatements,
  recipe: ["read", "write", "delete"],
  cost: ["read"],
  price: ["read", "write"],
  menu: ["read", "write"],
  stock: ["read", "count", "setup"],
  report: ["read"],
  staff: ["read", "write"],
  device: ["read", "write"],
  settings: ["read", "write"],
  hr: ["read", "write"],
  roster: ["read", "write", "publish", "override"],
  task: ["read", "write"],
  clock: ["use", "correct"],
} as const;

export const ac = createAccessControl(statements);

const everything = {
  recipe: ["read", "write", "delete"],
  cost: ["read"],
  price: ["read", "write"],
  menu: ["read", "write"],
  stock: ["read", "count", "setup"],
  report: ["read"],
  staff: ["read", "write"],
  device: ["read", "write"],
  settings: ["read", "write"],
  hr: ["read", "write"],
  roster: ["read", "write", "publish", "override"],
  task: ["read", "write"],
  clock: ["use", "correct"],
} as const;

const kitchenStaff = {
  recipe: ["read", "write"],
  menu: ["read"],
  stock: ["read", "count"],
  clock: ["use"],
} as const;

export const roles = {
  owner: ac.newRole({
    ...everything,
    organization: ["update", "delete"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    ac: ["create", "read", "update", "delete"],
  }),
  admin: ac.newRole({
    ...everything,
    organization: ["update"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
  }),
  manager: ac.newRole({
    recipe: ["read", "write", "delete"],
    cost: ["read"],
    price: ["read", "write"],
    menu: ["read", "write"],
    stock: ["read", "count", "setup"],
    report: ["read"],
    staff: ["read"],
    device: ["read"],
    settings: ["read"],
    roster: ["read", "write", "publish"],
    task: ["read", "write"],
    clock: ["use", "correct"],
  }),
  cook: ac.newRole(kitchenStaff),
  kitchen_help: ac.newRole(kitchenStaff),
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
  }),
};

export type RoleName = keyof typeof roles;
export const ROLE_NAMES = Object.keys(roles) as RoleName[];
type Resource = Exclude<keyof typeof statements, keyof typeof defaultStatements>;
type ActionOf<R extends Resource> = (typeof statements)[R][number];

/** True when `role` may do `action` on `resource`. Unknown roles may do nothing. */
export function can<R extends Resource>(role: string, resource: R, action: ActionOf<R>): boolean {
  if (!Object.hasOwn(roles, role)) return false;
  const r = roles[role as RoleName];
  return r.authorize({ [resource]: [action] } as never).success;
}
