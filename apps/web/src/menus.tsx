import {
  appLinksForRole,
  barItemsIn,
  menusForRole,
  ownTabWords,
  standingIn,
  type AppLink,
  type MainMenu,
  type MenuApps,
  type NavItem,
} from "@foodcost/ui";
import type { Apps, Me } from "./api.ts";

/** The main menus this person sees (the shared description, `mainMenusFor`); what is allowed is still the server's to say. */
export const menusFor = (me: Me, apps: Apps): MainMenu[] => menusForRole(me.activeCompany?.role ?? "", apps as MenuApps);

/** Where this address stands among the menus ("prices/new" is Ingredients, under Kitchen). */
export const standing = (menus: MainMenu[], path: string) => standingIn(menus, "web", path);

/** The links to the other apps this person may use (the block "Other apps"). */
export const appLinks = (me: Me, apps: Apps): AppLink[] => appLinksForRole(me.activeCompany?.role ?? "", apps as MenuApps, "web");

/** The bottom bar of this app (the shared one): see `barItemsIn`. */
export const barItems = (menus: MainMenu[], role: string, links: AppLink[]): { items: NavItem[]; more: MainMenu[]; links: AppLink[] } =>
  barItemsIn(menus, "web", { own: ownTabWords(role), links });
