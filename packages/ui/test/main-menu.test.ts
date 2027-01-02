import { describe, expect, it } from "vitest";
import { mainMenusFor, menuOf, menuWords, phoneBar, type MenuApps } from "../src/index.ts";

const everything = () => true;
const owner = (apps: MenuApps, extra = {}) => mainMenusFor({ may: everything, apps, keeper: true, allergens: true, ...extra });
const ids = (menus: { id: string }[]) => menus.map((m) => m.id);
const ALL: MenuApps = {
  kitchen: true,
  inventory: true,
  shifts: true,
  tasks: true,
  accounting: true,
  quotes: true,
  requests: true,
  mealplan: true,
  online: true,
};

describe("stock alone (ADR 0046)", () => {
  const alone: MenuApps = { kitchen: false, stock: true, inventory: true, shifts: false, floor: false, screens: false, loyalty: false };
  it("has a Stock menu without food costing, and no menu of recipes or planned batches", () => {
    const menus = owner(alone, { allergens: false });
    expect(ids(menus)).toContain("stock");
    expect(ids(menus)).not.toContain("kitchen");
    const tabs = menus.find((m) => m.id === "stock")!.tabs.map((t) => t.id);
    expect(tabs).toContain("orders");
    expect(tabs).not.toContain("production");
  });
  it("keeps the old rule where the answer does not name stock: no food costing, no Stock menu", () => {
    expect(ids(owner({ kitchen: false, shifts: true, floor: false, screens: false, loyalty: false }))).not.toContain("stock");
  });
});

describe("main menus follow what is switched on", () => {
  it("gives an owner of a business with everything on every menu, in the sidebar's order", () => {
    expect(ids(owner(ALL))).toEqual(["home", "kitchen", "stock", "sales", "staff", "floor", "books", "manage"]);
  });

  it("shows a shift-only business Home, Staff and Management and nothing from the kitchen", () => {
    const menus = owner({ kitchen: false, shifts: true, floor: false, screens: false, loyalty: false });
    expect(ids(menus)).toEqual(["home", "staff", "manage"]);
    expect(menus[0]?.href).toBe("/shifts/#home");
  });

  it("shows a kitchen-only cook Home, Kitchen, Stock and the kitchen orders", () => {
    const cook = new Set(["order.read", "stock.count", "recipe.read"]);
    const menus = mainMenusFor({ may: (a, b) => cook.has(`${a}.${b}`), apps: { kitchen: true, shifts: false }, allergens: false });
    expect(ids(menus)).toEqual(["home", "kitchen", "stock", "sales"]);
    expect(menus.find((m) => m.id === "sales")?.tabs.map((t) => t.id)).toEqual(["kitchenOrders"]);
    expect(menus.find((m) => m.id === "kitchen")?.tabs.map((t) => t.id)).toEqual(["ingredients", "recipes", "menu"]);
  });

  it("keeps suppliers under Stock, and under Kitchen while Stock is off", () => {
    expect(
      owner(ALL)
        .find((m) => m.id === "stock")
        ?.tabs.map((t) => t.id),
    ).toContain("suppliers");
    expect(
      owner(ALL)
        .find((m) => m.id === "kitchen")
        ?.tabs.map((t) => t.id),
    ).not.toContain("suppliers");
    const noStock = owner({ ...ALL, stock: false });
    expect(ids(noStock)).not.toContain("stock");
    expect(noStock.find((m) => m.id === "kitchen")?.tabs.map((t) => t.id)).toEqual(expect.arrayContaining(["suppliers", "requests"]));
  });

  it("puts a Settings tab last in a menu, listing only the screens the person may open", () => {
    const kitchen = owner(ALL).find((m) => m.id === "kitchen")!;
    const settings = kitchen.tabs.at(-1)!;
    expect(settings.id).toBe("settings");
    expect(settings.links?.map((l) => l.id)).toEqual(["nutrition", "invoiceReaders", "targetAndVat"]);
    const onlyMenu = mainMenusFor({ may: (a, b) => a === "menu" && b === "write", apps: ALL });
    const slim = onlyMenu.find((m) => m.id === "kitchen")!.tabs.at(-1)!;
    expect(slim.links?.map((l) => l.id)).toEqual(["targetAndVat"]);
  });

  it("leaves a menu out when its tabs are all out, and a tab out while its part is off", () => {
    const nothing = mainMenusFor({ may: () => false, apps: ALL });
    expect(ids(nothing)).toEqual(["home", "kitchen", "stock", "staff"]);
    const noTasks = owner({ ...ALL, tasks: false });
    expect(noTasks.find((m) => m.id === "staff")?.tabs.map((t) => t.id)).not.toContain("tasks");
    const noDimona = owner({ ...ALL, dimona: false });
    expect(noDimona.find((m) => m.id === "staff")?.tabs.map((t) => t.id)).not.toContain("dimona");
  });

  it("opens a tab in the app that hosts it", () => {
    const menus = owner(ALL);
    const tab = (menu: string, id: string) => menus.find((m) => m.id === menu)?.tabs.find((t) => t.id === id);
    expect(tab("kitchen", "ingredients")?.href).toBe("/#prices");
    expect(tab("staff", "roster")?.href).toBe("/shifts/#roster");
    expect(tab("stock", "production")?.href).toBe("/inventory/#plans");
    expect(tab("floor", "screens")?.href).toBe("/admin/#screens");
  });

  it("finds the menu a screen belongs to by the longest matching address", () => {
    const menus = owner(ALL);
    expect(menuOf(menus, "/shifts/#roster/asks")?.tab?.id).toBe("asks");
    expect(menuOf(menus, "/shifts/#roster/shift/12")?.tab?.id).toBe("roster");
    expect(menuOf(menus, "/#prices/vendors")?.menu.id).toBe("stock");
    expect(menuOf(menus, "/#prices/new")?.tab?.id).toBe("ingredients");
    expect(menuOf(menus, "/#prices/nutrition")?.tab?.id).toBe("settings");
    expect(menuOf(menus, "/#nowhere")).toBeNull();
  });

  it("puts four menus and More on a phone only when they do not all fit", () => {
    const menus = owner(ALL);
    const { bar, more } = phoneBar(menus);
    expect(ids(bar)).toEqual(["home", "kitchen", "stock", "sales"]);
    expect(ids(more)).toEqual(["staff", "floor", "books", "manage"]);
    expect(phoneBar(owner({ kitchen: false, shifts: true, screens: false, floor: false, loyalty: false })).more).toEqual([]);
  });

  it("has words for every menu and tab, in English", () => {
    for (const m of owner(ALL)) {
      expect(menuWords(m.label)).not.toBe(m.label);
      for (const t of m.tabs) expect(menuWords(t.label)).not.toBe(t.label);
    }
  });
});

describe("food safety (ADR 0051)", () => {
  const tabs = (apps: MenuApps, may: (a: string, b: string) => boolean = everything) =>
    mainMenusFor({ may, apps, keeper: false, allergens: false })
      .find((m) => m.id === "stock")
      ?.tabs.map((t) => t.id) ?? [];
  it("puts the daily round and the setup under Stock while the part is on", () => {
    expect(tabs(ALL)).toEqual(expect.arrayContaining(["temperatures", "foodSafety"]));
  });
  it("leaves both out when the part is off, and the setup out for someone who only records", () => {
    expect(tabs({ ...ALL, foodsafety: false })).not.toEqual(expect.arrayContaining(["temperatures"]));
    expect(tabs({ ...ALL, foodsafety: false })).not.toEqual(expect.arrayContaining(["foodSafety"]));
    const cook = (a: string, b: string) => a === "foodsafety" && b !== "setup";
    const list = tabs(ALL, (a, b) => cook(a, b) || (a === "stock" && b === "count"));
    expect(list).toContain("temperatures");
    expect(list).not.toContain("foodSafety");
  });
});

describe("every setting of the switches", () => {
  const flags = [
    "kitchen",
    "shifts",
    "stock",
    "inventory",
    "tasks",
    "screens",
    "till",
    "floor",
    "loyalty",
    "accounting",
    "quotes",
    "requests",
    "mealplan",
    "online",
  ] as const;
  it("never shows a menu or tab whose part is off, and never lists an address twice", () => {
    for (let n = 0; n < 1 << flags.length; n++) {
      const apps = Object.fromEntries(flags.map((f, i) => [f, Boolean(n & (1 << i))])) as unknown as MenuApps;
      const menus = owner(apps);
      const all = menus.flatMap((m) => m.tabs);
      const names = ids(menus);
      if (!apps.kitchen) expect(names).not.toContain("kitchen");
      // Stock is a menu of its own while it is on, also without food costing (stock alone, ADR 0046); never without stock.
      if (!apps.stock) expect(names).not.toContain("stock");
      if (!apps.kitchen) expect(all.map((t) => t.id)).not.toContain("production");
      if (!apps.shifts) expect(names).not.toContain("staff");
      if (apps.accounting !== true) expect(names).not.toContain("books");
      if (!apps.shifts || !apps.tasks) expect(all.map((t) => t.id)).not.toContain("tasks");
      if (!apps.kitchen || !apps.mealplan) expect(all.map((t) => t.id)).not.toContain("mealplan");
      if (!apps.kitchen || !apps.till) expect(all.map((t) => t.id)).not.toContain("till");
      expect(new Set(all.map((t) => t.href)).size).toBe(all.length);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
