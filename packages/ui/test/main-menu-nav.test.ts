import { describe, expect, it } from "vitest";
import { barItemsIn, linkIn, mainMenusFor, openBarItem, standingIn } from "../src/index";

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

  it("holds four menus and More in the bar, and all of them with the person's own tab while there are four or fewer", () => {
    const many = barItemsIn(all(), "web", { own: "You" });
    // What a phone shows: four menus and More; the desk sidebar shows the rest (and the own tab) in their place.
    expect(many.items.filter((i) => i.desk !== "only").map((i) => i.label)).toEqual(["Home", "Kitchen", "Stock", "Sales", "More"]);
    expect(many.items.filter((i) => i.desk !== "never").map((i) => i.label)).toEqual([
      "Home",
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
