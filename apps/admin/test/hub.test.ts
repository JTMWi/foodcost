import { describe, expect, it } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { areaShown, groupsFor } from "../src/hub.ts";
import type { Apps } from "../src/api.ts";

const apps: Apps = { kitchen: true, inventory: true, shifts: true, tasks: false };
const ids = (role: string, a = apps, keeper = false) =>
  groupsFor({ role, apps: a, keeper }).map((g) => `${g.id}: ${g.entries.map((e) => e.id).join(", ")}`);

describe("what the back office offers", () => {
  it("shows an owner and an admin the whole hub, the server's own settings only to the keeper", () => {
    const all = [
      "access: team, roles",
      "staff: people, positions, sites, labour",
      "screens: screens, stations, menus, till, clockRules",
      "foodSafety: foodSafety",
      "floor: floorPlan, kitchenPlan",
      "loyalty: loyalty",
      "business: business, look, templates, apps, notifications, texts",
      "integrations: apiTokens, partners, nutrition, invoiceReaders, barcodeServices",
      "security: password, twoStep, security",
      "data: backups, changes, supplierPrices",
    ];
    expect(ids("owner")).toEqual(all);
    expect(ids("admin")).toEqual(all);
    expect(ids("owner", apps, true).at(-1)).toBe("data: backups, changes, supplierPrices, server");
  });

  it("shows Food safety to whoever sets it up, only while Stock and the part are on", () => {
    expect(ids("owner")).toContain("foodSafety: foodSafety");
    expect(ids("owner", { ...apps, foodsafety: false }).some((g) => g.startsWith("foodSafety"))).toBe(false);
    expect(ids("owner", { ...apps, stock: false }).some((g) => g.startsWith("foodSafety"))).toBe(false);
    expect(ids("viewer").some((g) => g.startsWith("foodSafety"))).toBe(false);
  });

  it("shows Price requests only where the part is on and food costing is on", () => {
    expect(ids("owner", { ...apps, requests: true })).toContain("requests: requests");
    expect(ids("owner").some((g) => g.startsWith("requests"))).toBe(false);
    expect(ids("owner", { ...apps, kitchen: false, requests: true }).some((g) => g.startsWith("requests"))).toBe(false);
  });

  it("shows Online orders only where the part is on and food costing and stock are on, for whoever changes settings", () => {
    expect(ids("owner", { ...apps, online: true })).toContain("online: online");
    expect(ids("owner").some((g) => g.startsWith("online"))).toBe(false);
    expect(ids("owner", { ...apps, stock: false, online: true }).some((g) => g.startsWith("online"))).toBe(false);
    expect(ids("owner", { ...apps, kitchen: false, online: true }).some((g) => g.startsWith("online"))).toBe(false);
  });

  it("shows Quotes only where the part is on and food costing is on", () => {
    expect(ids("owner", { ...apps, quotes: true })).toContain("quotes: quotes");
    expect(ids("owner").some((g) => g.startsWith("quotes"))).toBe(false);
    expect(ids("owner", { ...apps, kitchen: false, quotes: true }).some((g) => g.startsWith("quotes"))).toBe(false);
  });

  it("shows a manager only people, sites, their own tokens, their own sign-in and the changes", () => {
    rememberAccess("manager", ["staff.read", "cost.read", "settings.read", "backoffice.enter", "device.read"]);
    expect(ids("manager")).toEqual([
      "staff: people, positions, sites",
      "screens: screens, stations, menus, till",
      "integrations: apiTokens",
      "security: password",
      "data: changes",
    ]);
  });

  it("leaves out food costing's settings and the changes without food costing, and the staff group without shift planning", () => {
    expect(ids("owner", { kitchen: false, inventory: false, shifts: true, tasks: false })).toEqual([
      "access: team, roles",
      "staff: people, positions, sites, labour",
      "screens: screens, clockRules",
      "floor: floorPlan, kitchenPlan",
      "loyalty: loyalty",
      "business: business, look, templates, apps, notifications, texts",
      "integrations: apiTokens, partners",
      "security: password, twoStep, security",
      "data: backups",
    ]);
    expect(ids("owner", { ...apps, shifts: false }).some((g) => g.startsWith("staff"))).toBe(false);
  });

  it("shows Books only while accounting is switched on and the role may read the books", () => {
    expect(ids("owner").some((g) => g.startsWith("books"))).toBe(false);
    expect(ids("owner", { ...apps, accounting: true })).toContain("books: books");
    expect(ids("owner", { ...apps, accounting: false }).some((g) => g.startsWith("books"))).toBe(false);
    expect(areaShown("books", { ...apps, accounting: true })).toBe(true);
    expect(areaShown("books", apps)).toBe(false);
  });

  it("offers a person who may invite but not run the team the invitation page alone, and an owner the whole Team page", () => {
    rememberAccess("lead_cook", ["backoffice.enter", "people.invite", "staff.read"]);
    expect(ids("lead_cook")[0]).toBe("access: invite");
    expect(ids("lead_cook", { ...apps, shifts: false }).some((g) => g.startsWith("access"))).toBe(false);
    expect(ids("owner")[0]).toBe("access: team, roles");
  });

  it("follows what a business's own role allows, not its name", () => {
    rememberAccess("night_lead", ["backoffice.enter", "settings.write", "roles.read", "staff.read"]);
    expect(ids("night_lead", { ...apps, kitchen: false })).toEqual([
      "access: team, roles",
      "staff: people, positions, sites",
      "business: business, look, templates, apps, notifications, texts",
      "integrations: apiTokens, partners",
      "security: password, twoStep, security",
      "data: backups",
    ]);
  });

  it("leaves out the screens' pages while store screens are off, and the Till page while the till is off", () => {
    const screens = (a: object) => ids("owner", { ...apps, ...a }).find((g) => g.startsWith("screens:"));
    expect(screens({ screens: false })).toBe("screens: till, clockRules");
    expect(screens({ till: false })).toBe("screens: screens, stations, menus, clockRules");
    expect(screens({ screens: false, till: false })).toBe("screens: clockRules");
  });

  it("shows on the Roles screen only the switches of parts that are on", () => {
    const all = { ...apps, tasks: true, stock: true, screens: true, till: true };
    for (const area of ["recipe", "stock", "roster", "task", "device", "settings", "roles"]) expect(areaShown(area, all), area).toBe(true);
    expect(areaShown("stock", { ...all, stock: false })).toBe(false);
    expect(areaShown("recipe", { ...all, stock: false })).toBe(true);
    expect(areaShown("device", { ...all, screens: false })).toBe(true); // a till hub is a device too
    expect(areaShown("device", { ...all, screens: false, till: false })).toBe(false);
    expect(areaShown("task", { ...all, tasks: false })).toBe(false);
    expect(areaShown("roster", { ...all, shifts: false })).toBe(false);
    for (const area of ["recipe", "price", "stock", "order"]) expect(areaShown(area, { ...all, kitchen: false }), area).toBe(false);
    // What every part shares is always shown, and nothing known about the parts hides nothing.
    expect(areaShown("settings", { ...all, kitchen: false, shifts: false })).toBe(true);
    expect(areaShown("stock", null)).toBe(true);
  });
});
