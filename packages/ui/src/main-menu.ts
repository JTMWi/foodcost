/**
 * The main menus of the apps (plan "Navigation and menus", 22 Dec 2026): a main menu is a component of the business
 * (Keuken, Stock, Verkoop, Personeel, Zaal en schermen, Boekhouding, Beheer), and its tabs are the screens of that component.
 * One description, drawn the same way by every app, so a screen is found in the same place wherever the person stands.
 *
 * A main menu exists only while its component is switched on (`apps`, the same switches `APP_NEEDS` and `groupsFor` follow) and
 * a tab only while its part is on and the person's roles allow it (`may`, filled from /api/me). A menu left with no tab is
 * left out, and the person's own menus are all they ever see. This decides what is shown, never what is allowed: the server's
 * `can()` still decides. A tab may live in another app: its `href` is then a plain link to that app.
 *
 * It holds no words, only keys of the shared catalogue (`mainMenu.*`, `menuTab.*`): `menuWords` turns a key into text.
 */
export type MenuApp = "web" | "shifts" | "inventory" | "admin" | "rentout";
export type MenuId = "home" | "kitchen" | "stock" | "sales" | "staff" | "floor" | "books" | "manage";

export interface MenuTab {
  id: string;
  /** Key of the tab's name in the shared catalogue. */
  label: string;
  /** Where it opens, with the app's base path: "/#prices", "/shifts/#roster". */
  href: string;
  /** The app that hosts the screen; a tab of another app is a plain link. */
  app: MenuApp;
  /** On the Settings tab: the screens it lists. On another tab: screens that belong under it, so it is the one marked while they are open (the tab itself comes first). */
  links?: MenuTab[];
}
export interface MainMenu {
  id: MenuId;
  /** Key of the menu's name in the shared catalogue. */
  label: string;
  /** Where the menu opens: its first tab. */
  href: string;
  app: MenuApp;
  tabs: MenuTab[];
}

/** The switches of the business's parts, as `GET /kitchen/apps` answers them: a part the answer does not name is on, except the ones off until chosen. */
export interface MenuApps {
  kitchen: boolean;
  inventory?: boolean;
  shifts: boolean;
  tasks?: boolean;
  dimona?: boolean;
  stock?: boolean;
  screens?: boolean;
  till?: boolean;
  accounting?: boolean;
  floor?: boolean;
  /** Food safety records, an add-on of stock (ADR 0051). Not said = on. */
  foodsafety?: boolean;
  quotes?: boolean;
  requests?: boolean;
  loyalty?: boolean;
  online?: boolean;
  rental?: boolean;
  mealplan?: boolean;
}
export interface MenuWho {
  /** True when the person's roles allow `action` on `area` (`mayDo` with the role filled in). */
  may: (area: string, action: string) => boolean;
  apps: MenuApps;
  /** The owner of the first business on this server (the server's own settings are theirs). */
  keeper?: boolean;
  /** The allergen display is on (company setting `allergens.display`), so the allergen list is worth a tab. */
  allergens?: boolean;
}

export const MENU_BASE: Record<MenuApp, string> = {
  web: "/#",
  shifts: "/shifts/#",
  inventory: "/inventory/#",
  admin: "/admin/#",
  rentout: "/rent/#",
};
const tab = (app: MenuApp, id: string, label: string, hash: string): MenuTab => ({ id, label, href: MENU_BASE[app] + hash, app });
const web = (id: string, label: string, hash: string) => tab("web", id, label, hash);
const admin = (id: string, label: string, hash: string) => tab("admin", id, label, hash);
const shifts = (id: string, label: string, hash: string) => tab("shifts", id, label, hash);
const stockApp = (id: string, label: string, hash: string) => tab("inventory", id, label, hash);

const make = (id: MenuId, label: string, tabs: (MenuTab | null)[]): MainMenu | null => {
  const list = tabs.filter((t): t is MenuTab => t !== null);
  const first = list[0];
  return first ? { id, label, href: first.href, app: first.app, tabs: list } : null;
};
/** A Settings tab listing the screens that set up its menu; none when the person may open none of them. */
const settingsTab = (menu: string, links: (MenuTab | null)[]): MenuTab | null => {
  const list = links.filter((t): t is MenuTab => t !== null);
  return list.length ? { ...web("settings", "menuTab.settings", `settings/${menu}`), links: list } : null;
};

/** The main menus this person sees, in the order the sidebar draws them. */
export function mainMenusFor({ may, apps, keeper, allergens }: MenuWho): MainMenu[] {
  // Stock stands on food costing, except in an install made for stock alone (ADR 0046), whose answer names stock as on while food costing is off.
  const stockOn = apps.kitchen ? apps.stock !== false : apps.stock === true;
  const inventoryOn = stockOn && apps.inventory !== false;
  const screensOn = apps.screens !== false;
  const manages = may("settings", "write");
  const when = (ok: boolean, t: MenuTab): MenuTab | null => (ok ? t : null);

  // Suppliers sit beside ordering under Stock; a business with no Stock keeps them under Keuken.
  const suppliers = web("suppliers", "menuTab.suppliers", "prices/vendors");
  const priceRequests = when(apps.requests === true && may("request", "read"), admin("requests", "menuTab.requests", "requests"));

  const home: MainMenu = apps.kitchen
    ? { id: "home", label: "mainMenu.home", href: "/#home", app: "web", tabs: [] }
    : apps.shifts
      ? { id: "home", label: "mainMenu.home", href: "/shifts/#home", app: "shifts", tabs: [] }
      : { id: "home", label: "mainMenu.home", href: "/#home", app: "web", tabs: [] };

  const kitchen = apps.kitchen
    ? make("kitchen", "mainMenu.kitchen", [
        web("ingredients", "menuTab.ingredients", "prices"),
        web("recipes", "menuTab.recipes", "recipes"),
        web("menu", "menuTab.menu", "menu"),
        when(apps.mealplan === true && may("mealplan", "read"), web("mealplan", "menuTab.mealplan", "mealplan")),
        when(!!allergens && may("recipe", "read"), web("allergens", "menuTab.allergens", "recipes/allergens")),
        stockOn ? null : suppliers,
        stockOn ? null : priceRequests,
        settingsTab("kitchen", [
          when(manages, web("nutrition", "menuTab.nutrition", "prices/nutrition")),
          when(manages, web("invoiceReaders", "menuTab.invoiceReaders", "prices/invoice-readers")),
          when(may("menu", "write"), web("targetAndVat", "menuTab.targetAndVat", "menu/settings")),
        ]),
      ])
    : null;

  const stock = stockOn
    ? make("stock", "mainMenu.stock", [
        web("count", "menuTab.count", "stock"),
        suppliers,
        priceRequests,
        when(inventoryOn && may("stock", "setup"), stockApp("orders", "menuTab.orders", "orders")),
        // Planned batches are made from recipes: without food costing there are none.
        when(
          apps.kitchen && inventoryOn && (may("stock", "setup") || may("task", "write")),
          stockApp("production", "menuTab.production", "plans"),
        ),
        when(may("stock", "setup"), web("places", "menuTab.places", "stock/setup")),
        when(inventoryOn && may("report", "read"), stockApp("numbers", "menuTab.numbers", "numbers")),
        // Food safety (ADR 0051): the daily round is in the Stock app, the places and limits in the back office.
        when(
          inventoryOn && apps.foodsafety !== false && may("foodsafety", "read"),
          stockApp("temperatures", "menuTab.temperatures", "temperatures"),
        ),
        when(apps.foodsafety !== false && may("foodsafety", "setup"), admin("foodSafety", "menuTab.foodSafety", "foodSafety")),
        settingsTab("stock", [when(manages, web("barcodeServices", "menuTab.barcodeServices", "stock/barcode-services"))]),
      ])
    : null;

  const sales = make("sales", "mainMenu.sales", [
    when(apps.kitchen && may("order", "read"), web("kitchenOrders", "menuTab.kitchenOrders", "stock/orders")),
    when(apps.kitchen && apps.till !== false && (may("device", "read") || may("menu", "write")), admin("till", "menuTab.till", "till")),
    when(apps.kitchen && apps.quotes === true && may("quote", "read"), admin("quotes", "menuTab.quotes", "quotes")),
    when(apps.kitchen && apps.stock !== false && apps.online === true && manages, admin("online", "menuTab.online", "online")),
    apps.loyalty === false
      ? null
      : may("loyalty", "read")
        ? admin("loyalty", "menuTab.loyalty", "loyalty")
        : when(may("loyalty", "redeem"), web("loyalty", "menuTab.loyalty", "loyalty")),
  ]);

  const staff = apps.shifts
    ? make("staff", "mainMenu.staff", [
        shifts("mine", "menuTab.mine", "my"),
        when(may("staff", "read"), shifts("roster", "menuTab.roster", "roster")),
        when(apps.tasks === true, shifts("tasks", "menuTab.tasks", "tasks")),
        when(may("staff", "read"), shifts("people", "menuTab.people", "people")),
        when(may("roster", "write"), shifts("asks", "menuTab.asks", "roster/asks")),
        when(may("clock", "correct"), {
          ...shifts("clock", "menuTab.clock", "clock"),
          links: [
            shifts("clock", "menuTab.clock", "clock"),
            shifts("timesheets", "menuTab.timesheets", "timesheets"),
            shifts("attendance", "menuTab.attendance", "attendance"),
          ],
        }),
        when(may("roster", "write") && apps.dimona !== false, shifts("dimona", "menuTab.dimona", "dimona")),
        settingsTab("staff", [
          when(may("staff", "write"), shifts("positions", "menuTab.positions", "positions")),
          when(may("staff", "write"), shifts("sites", "menuTab.sites", "sites")),
          when(may("staff", "write"), shifts("email", "menuTab.email", "email")),
          when(may("clock", "correct"), admin("clockRules", "menuTab.clockRules", "clockRules")),
        ]),
      ])
    : null;

  const floor = make("floor", "mainMenu.floor", [
    when(apps.floor !== false && may("floor", "read"), admin("floorPlan", "menuTab.floorPlan", "floorPlan")),
    when(apps.floor !== false && may("floor", "read"), admin("kitchenPlan", "menuTab.kitchenPlan", "kitchenPlan")),
    when(screensOn && may("device", "read"), admin("screens", "menuTab.screens", "screens")),
    when(screensOn && apps.kitchen && may("device", "read"), admin("stations", "menuTab.stations", "stations")),
    when(screensOn && apps.kitchen && may("device", "read"), admin("screenMenus", "menuTab.screenMenus", "menus")),
  ]);

  const books = make("books", "mainMenu.books", [
    when(apps.accounting === true && may("books", "read"), admin("books", "menuTab.books", "books")),
  ]);

  const manage = may("backoffice", "enter")
    ? make("manage", "mainMenu.manage", [
        manages
          ? admin("team", "menuTab.team", "team")
          : when(may("people", "invite") && apps.shifts, admin("team", "menuTab.invite", "invite")),
        when(may("roles", "read"), admin("roles", "menuTab.roles", "roles")),
        when(manages, admin("business", "menuTab.business", "business")),
        when(manages, admin("look", "menuTab.look", "look")),
        when(manages, admin("apps", "menuTab.apps", "apps")),
        when(manages, admin("notifications", "menuTab.notifications", "notifications")),
        when(manages, admin("texts", "menuTab.texts", "texts")),
        when(manages, admin("twoStep", "menuTab.twoStep", "twoStep")),
        when(manages, admin("security", "menuTab.security", "security")),
        when(manages, admin("backups", "menuTab.backups", "backups")),
        when(!!keeper, admin("server", "menuTab.server", "server")),
      ])
    : null;

  return [home, kitchen, stock, sales, staff, floor, books, manage].filter((m): m is MainMenu => m !== null);
}

/**
 * The plain items after the menus in the sidebar (and on the phone's More page): a way into the back office and RentOut, never another
 * app than the one the person stands in (the back office keeps its own entry, so its pages have a way back to the Overview). Foodcost's and Shifty's own Homes are not here: "Overview" and the menus lead into them. This one list
 * is the only place that says which links there are and in what order.
 */
export interface AppLink {
  id: string;
  /** Key of its name in the shared catalogue, or the product's own name for the first app. */
  label: string;
  href: string;
  app: MenuApp;
}
export function appLinksFor(standing: MenuApp, { may, apps }: Pick<MenuWho, "may" | "apps">): AppLink[] {
  const list: (AppLink | null)[] = [
    may("backoffice", "enter") ? { id: "app-admin", label: "mainMenu.appBackOffice", href: "/admin/#home", app: "admin" } : null,
    apps.rental && !apps.kitchen ? { id: "app-rentout", label: "mainMenu.appRental", href: "/rent/#home", app: "rentout" } : null,
  ];
  // The back office stays in its own sidebar too (it leads to the Overview); every other app is left out while the person stands in it.
  return list.filter((l): l is AppLink => l !== null && (l.app !== standing || l.app === "admin"));
}

/** The menu a screen belongs to: the one with the tab whose address is the longest start of the screen's address ("/shifts/#roster/asks"). */
export function menuOf(menus: readonly MainMenu[], address: string): { menu: MainMenu; tab: MenuTab | null } | null {
  let best: { menu: MainMenu; tab: MenuTab | null; length: number } | null = null;
  const at = (href: string) => address === href || address.startsWith(`${href}/`);
  for (const menu of menus) {
    if (menu.tabs.length === 0 && at(menu.href) && (!best || menu.href.length > best.length))
      best = { menu, tab: null, length: menu.href.length };
    for (const t of menu.tabs) {
      for (const candidate of [t, ...(t.links ?? [])]) {
        if (at(candidate.href) && (!best || candidate.href.length > best.length)) best = { menu, tab: t, length: candidate.href.length };
      }
    }
  }
  return best ? { menu: best.menu, tab: best.tab } : null;
}

/** What the phone's bottom bar holds: every menu while there are `places` or fewer, else the first `places - 1` and the rest behind "More". */
export function phoneBar(menus: readonly MainMenu[], places = 5): { bar: MainMenu[]; more: MainMenu[] } {
  if (menus.length <= places) return { bar: [...menus], more: [] };
  return { bar: menus.slice(0, places - 1), more: menus.slice(places - 1) };
}

/** Key of the words on the phone's last place, where the menus that do not fit in the bar go. */
export const MORE_MENUS = "mainMenu.more";
