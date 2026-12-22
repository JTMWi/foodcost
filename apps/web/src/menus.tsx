import {
  mainMenusFor,
  mayDo,
  menuOf,
  menuWords,
  MORE_MENUS,
  textsOf,
  type MainMenu,
  type MenuApps,
  type MenuTab,
  type NavItem,
} from "@foodcost/ui";
import type { Apps, Me } from "./api.ts";
import en from "./locales/en/menus.json";

const t = textsOf("web", en);

/** The main menus this person sees (the shared description, `mainMenusFor`); what is allowed is still the server's to say. */
export function menusFor(me: Me, apps: Apps): MainMenu[] {
  const role = me.activeCompany?.role ?? "";
  const boss = role === "owner" || role === "admin";
  return mainMenusFor({ may: (area, action) => mayDo(role, area, action, () => boss), apps: apps as MenuApps });
}

/** A menu or tab of this app opens with a hash; one of another app is a plain link. */
export const linkOf = (href: string) => (href.startsWith("/#") ? href.slice(1) : href);

/** Where this address stands among the menus ("prices/new" is Ingredients, under Kitchen). */
export const standing = (menus: MainMenu[], path: string) => menuOf(menus, `/#${path}`);

/**
 * The bottom bar: with four menus or fewer all of them and then the person's own tab (You, or Admin for who runs the business);
 * with more, the first four and "More", which holds the rest and the own tab.
 */
export function barItems(menus: MainMenu[], own: { label: string }): { items: NavItem[]; more: MainMenu[] } {
  const bar = menus.length <= 4 ? menus : menus.slice(0, 4);
  const more = menus.slice(bar.length);
  const items: NavItem[] = bar.map((m) => ({ id: m.id, label: menuWords(m.label), href: linkOf(m.href) }));
  const last = more.length
    ? { id: "more", label: menuWords(MORE_MENUS), href: "#more" }
    : { id: "account", label: own.label, href: "#account" };
  return { items: [...items, last], more };
}

/** The screens of the menu the person stands in, as a row of links under the header; none for a menu with a single screen. */
export function MenuTabs({ menu, tab }: { menu: MainMenu; tab: MenuTab | null }) {
  if (menu.tabs.length < 2) return null;
  return (
    <nav className="fc-tabs" aria-label={t("menus.tabs")}>
      {menu.tabs.map((x) => (
        <a key={x.id} href={linkOf(x.href)} aria-current={tab?.id === x.id ? "page" : undefined}>
          {menuWords(x.label)}
        </a>
      ))}
    </nav>
  );
}
