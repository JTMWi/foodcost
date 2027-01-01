import { describe, expect, it } from "vitest";
import { appLinksFor, barItemsIn, linkIn, mainMenusFor, openBarItem, standingIn } from "../src/index";

const all = () =>
  mainMenusFor({
    may: () => true,
    apps: { kitchen: true, shifts: true, tasks: true, accounting: true, quotes: true, requests: true, online: true },
    keeper: true,
  });

describe("the main menus drawn by an app", () => {
  it("writes a screen of the app by its hash and a screen of another app as a whole address", () => {
    expect(linkIn("shifts", "/shifts/#roster")).toBe("#roster");
    expect(linkIn("shifts", "/#prices")).toBe("/#prices");
    expect(linkIn("web", "/#prices")).toBe("#prices");
    expect(linkIn("inventory", "/admin/#team")).toBe("/admin/#team");
  });

  it("finds the menu a screen of the app belongs to", () => {
    expect(standingIn(all(), "shifts", "roster/asks")?.menu.id).toBe("staff");
    expect(standingIn(all(), "web", "prices/new")?.tab?.id).toBe("ingredients");
    expect(standingIn(all(), "shifts", "nowhere")).toBeNull();
  });

  it("keeps the staff menu marked on the pages that hang under one of its tabs", () => {
    expect(standingIn(all(), "shifts", "timesheets")?.tab?.id).toBe("clock");
    expect(standingIn(all(), "shifts", "attendance")?.tab?.id).toBe("clock");
    expect(standingIn(all(), "shifts", "email")?.menu.id).toBe("staff");
  });

  it("holds four menus and More in the bar, and all of them with the person's own tab while there are four or fewer", () => {
    const many = barItemsIn(all(), "web", { own: "You" });
    // What a phone shows: four menus and More; the desk sidebar shows the rest (and the own tab) in their place.
    expect(many.items.filter((i) => i.desk !== "only").map((i) => i.label)).toEqual(["Overview", "Kitchen", "Stock", "Sales", "More"]);
    expect(many.items.filter((i) => i.desk !== "never").map((i) => i.label)).toEqual([
      "Overview",
      "Kitchen",
      "Stock",
      "Sales",
      "Staff",
      "Floor and screens",
      "Accounting",
      "Management",
      "You",
    ]);
    expect(many.more.map((m) => m.id)).toEqual(["staff", "floor", "books", "manage"]);
    const few = barItemsIn(all().slice(0, 2), "shifts", { own: "Admin", homeLabel: "Shifty" });
    expect(few.items.map((i) => `${i.label}:${i.href}`)).toEqual(["Shifty:/#home", "Kitchen:/#prices", "Admin:/#account"]);
  });

  it("puts the back office link after the menus of the sidebar and behind More on a phone", () => {
    const apps = { kitchen: true, shifts: true };
    const links = appLinksFor("web", { may: () => true, apps });
    // Never the app the person stands in.
    expect(links.map((l) => l.app)).toEqual(["admin"]);
    expect(appLinksFor("admin", { may: (a) => a !== "backoffice", apps })).toEqual([]);
    // The back office keeps its own entry, pointing to the Overview; the others do not link to themselves.
    expect(appLinksFor("admin", { may: () => true, apps }).map((l) => `${l.label}:${l.href}`)).toEqual([
      "mainMenu.appBackOffice:/admin/#home",
    ]);
    expect(appLinksFor("shifts", { may: () => true, apps }).map((l) => l.app)).toEqual(["admin"]);
    expect(
      appLinksFor("web", { may: (a) => a !== "backoffice", apps: { kitchen: false, shifts: false, rental: true } }).map((l) => l.app),
    ).toEqual(["rentout"]);
    const bar = barItemsIn(all().slice(0, 3), "web", { own: "You", links });
    // A phone: three menus, the person's own tab and More; the links are sidebar-only items in the "apps" group.
    expect(bar.items.filter((i) => i.desk !== "only").map((i) => i.label)).toEqual(["Overview", "Kitchen", "Stock", "You", "More"]);
    expect(bar.items.filter((i) => i.group === "apps").map((i) => `${i.label}:${i.href}`)).toEqual(["Back office:/admin/#home"]);
    expect(bar.items.every((i) => i.group !== "apps" || i.desk === "only")).toBe(true);
  });

  it("opens a screen of the app with `go` and another address with a visit", () => {
    const { items } = barItemsIn(all(), "web", { own: "You" });
    const went: string[] = [];
    openBarItem(
      items,
      "kitchen",
      (p) => went.push(`go ${p}`),
      (h) => went.push(`visit ${h}`),
    );
    expect(went).toEqual(["go prices"]);
    const shifty = barItemsIn(all(), "shifts", { own: "You" });
    openBarItem(
      shifty.items,
      "kitchen",
      (p) => went.push(`go ${p}`),
      (h) => went.push(`visit ${h}`),
    );
    expect(went[1]).toBe("visit /#prices");
  });
});
