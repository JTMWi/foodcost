import { barItemsIn, menusForRole, standingIn, type MainMenu, type MenuApps, type NavItem } from "@foodcost/ui";
import type { Apps, Me } from "./api.ts";

/** The main menus this person sees (the shared description, `mainMenusFor`); what is allowed is still the server's to say. */
export const menusFor = (me: Me, apps: Apps): MainMenu[] => menusForRole(me.activeCompany?.role ?? "", apps as MenuApps);

/** Where this address stands among the menus ("prices/new" is Ingredients, under Kitchen). */
export const standing = (menus: MainMenu[], path: string) => standingIn(menus, "web", path);

/** The bottom bar of this app (the shared one): see `barItemsIn`. */
export const barItems = (menus: MainMenu[], own: { label: string }): { items: NavItem[]; more: MainMenu[] } =>
  barItemsIn(menus, "web", { own: own.label });
