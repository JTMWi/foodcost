import type { NavItem } from "./components";
import { mayDo } from "./access";
import { productName } from "./install";
import {
  appLinksFor,
  mainMenusFor,
  menuOf,
  MENU_BASE,
  MORE_MENUS,
  type AppLink,
  type MainMenu,
  type MenuApp,
  type MenuApps,
  type MenuTab,
} from "./main-menu";
import { menuWords } from "./main-menu-words";

/**
 * The main menus drawn by an app (navigation plan, 22 Dec 2026). Every app asks the same description (`mainMenusFor`) and draws
 * it the same way: a bottom bar of menus and, under the header, a row of the screens of the menu the person stands in.
 * A screen of this app opens with its hash; a screen of another app is a plain link.
 */

/** The menus of a person with these roles, in this business: what they may open and what the business uses. */
export function menusForRole(role: string, apps: MenuApps, extra: { keeper?: boolean; allergens?: boolean } = {}): MainMenu[] {
  const boss = role === "owner" || role === "admin";
  return mainMenusFor({ may: (area, action) => mayDo(role, area, action, () => boss), apps, ...extra });
}

/** The links to the other apps this person may use (the block "Other apps"), never to the app they stand in. */
export function appLinksForRole(role: string, apps: MenuApps, standing: MenuApp): AppLink[] {
  const boss = role === "owner" || role === "admin";
  return appLinksFor(standing, {
    may: (area, action) => mayDo(role, area, action, () => boss || (role === "manager" && area === "backoffice")),
    apps,
  });
}

/** The person's own tab: Admin for whoever may enter the back office, You for everyone else (the same rule in every app). */
export function ownTabWords(role: string): string {
  const enters = mayDo(role, "backoffice", "enter", () => role === "owner" || role === "admin" || role === "manager");
  return menuWords(enters ? "mainMenu.admin" : "mainMenu.you");
}

/** How `href` is written inside `app`: "#roster" for a screen of its own, the whole address for another app's. */
export function linkIn(app: MenuApp, href: string): string {
  const base = MENU_BASE[app];
  return href.startsWith(base) ? `#${href.slice(base.length)}` : href;
}

/** Where this address of `app` stands among the menus ("prices/new" is Ingredients, under Kitchen). */
export const standingIn = (menus: MainMenu[], app: MenuApp, path: string) => menuOf(menus, MENU_BASE[app] + path);

export interface BarOptions {
  /** The person's own tab (You, or Admin where they run the business). */
  own: string;
  /** What the first menu is called here, where the product has a name of its own (a shift-only install). */
  homeLabel?: string;
  /** The tab of this app that is the person's account: the phone app has it as a screen, the others at its front door. */
  ownHref?: string;
  /** The block "Other apps": drawn at the foot of the sidebar, and on a phone behind "More". */
  links?: AppLink[];
}

/**
 * The bottom bar: with four menus or fewer all of them and then the person's own tab; with more, the first four and "More",
 * which holds the rest and the own tab (the phone app draws that page).
 */
export function barItemsIn(
  menus: MainMenu[],
  app: MenuApp,
  { own, homeLabel, ownHref, links = [] }: BarOptions,
): { items: NavItem[]; more: MainMenu[]; links: AppLink[] } {
  // A phone's bar has five places. Links to other apps need "More" to stand in, so they take one of them.
  const room = links.length ? 3 : 4;
  const bar = menus.length <= room ? menus : menus.slice(0, 4);
  const more = menus.slice(bar.length);
  const items: NavItem[] = bar.map((m) => ({
    id: m.id,
    label: m.id === "home" && homeLabel ? homeLabel : menuWords(m.label),
    href: linkIn(app, m.href),
  }));
  const account = { id: "account", label: own, href: ownHref ?? (app === "web" ? "#account" : "/#account") };
  const apps: NavItem[] = links.map((l) => ({
    id: l.id,
    label: l.label ? menuWords(l.label) : productName(),
    href: linkIn(app, l.href),
    desk: "only",
    group: "apps",
  }));
  if (!more.length && !links.length) return { items: [...items, account], more, links };
  // On a phone the rest is behind "More"; in the sidebar of a desk screen every menu and the person's own tab stand in it.
  const rest: NavItem[] = more.map((m) => ({ id: m.id, label: menuWords(m.label), href: linkIn(app, m.href), desk: "only" }));
  const moreItem: NavItem = { id: "more", label: menuWords(MORE_MENUS), href: app === "web" ? "#more" : "/#more", desk: "never" };
  // With room to spare the person's own tab stays in the bar (and in the sidebar); else it is behind "More" on a phone.
  const ownInBar = !more.length && items.length + 2 <= 5;
  const tail: NavItem[] = ownInBar ? [{ ...account, desk: undefined }] : [{ ...account, desk: "only" }];
  return { items: [...items, ...(ownInBar ? tail : []), moreItem, ...rest, ...(ownInBar ? [] : tail), ...apps], more, links };
}

/** What a tap on a bar item does: a screen of this app is `go`, another address is a visit. */
export function openBarItem(
  items: NavItem[],
  id: string,
  go: (path: string) => void,
  visit: (href: string) => void = (h) => window.location.assign(h),
) {
  const item = items.find((n) => n.id === id);
  if (!item) return go(id);
  if (item.href.startsWith("#")) go(item.href.slice(1));
  else visit(item.href);
}

/** The screens of the menu the person stands in, as a row of links under the header; none for a menu with a single screen. */
export function TabMenu({ app, menu, tab }: { app: MenuApp; menu: MainMenu; tab: MenuTab | null }) {
  if (menu.tabs.length < 2) return null;
  return (
    <nav className="fc-tab-menu" aria-label={menuWords("mainMenu.tabs")}>
      {menu.tabs.map((x) => (
        <a key={x.id} href={linkIn(app, x.href)} aria-current={tab?.id === x.id ? "page" : undefined}>
          {menuWords(x.label)}
        </a>
      ))}
    </nav>
  );
}
