import { describe, expect, it } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { groupsFor } from "../src/hub.ts";

const apps = { kitchen: true, inventory: true, shifts: true, tasks: false };
const ids = (role: string, a = apps, keeper = false) =>
  groupsFor({ role, apps: a, keeper }).map((g) => `${g.id}: ${g.entries.map((e) => e.id).join(", ")}`);

describe("what the back office offers", () => {
  it("shows an owner and an admin the whole hub, the server's own settings only to the keeper", () => {
    const all = [
      "access: team, roles",
      "staff: people, positions, sites",
      "screens: screens, stations, menus, till, clockRules",
      "business: business, apps, notifications",
      "integrations: apiTokens, nutrition, invoiceReaders, barcodeServices",
      "security: password, twoStep, security",
      "data: backups, changes, supplierPrices",
    ];
    expect(ids("owner")).toEqual(all);
    expect(ids("admin")).toEqual(all);
    expect(ids("owner", apps, true).at(-1)).toBe("data: backups, changes, supplierPrices, server");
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
      "staff: people, positions, sites",
      "screens: screens, clockRules",
      "business: business, apps, notifications",
      "integrations: apiTokens",
      "security: password, twoStep, security",
      "data: backups",
    ]);
    expect(ids("owner", { ...apps, shifts: false }).some((g) => g.startsWith("staff"))).toBe(false);
  });

  it("follows what a business's own role allows, not its name", () => {
    rememberAccess("night_lead", ["backoffice.enter", "settings.write", "roles.read", "staff.read"]);
    expect(ids("night_lead", { ...apps, kitchen: false })).toEqual([
      "access: team, roles",
      "staff: people, positions, sites",
      "business: business, apps, notifications",
      "integrations: apiTokens",
      "security: password, twoStep, security",
      "data: backups",
    ]);
  });
});
