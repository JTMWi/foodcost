import type { ChangeContext, CompanyScope } from "@foodcost/db";
import { addDefaultStations } from "./stations.ts";
import { listMenuGroups, saveMenuGroups } from "./till-fields.ts";

/**
 * Setting up a bar (ADR 0045): the station its drinks are made at, and menu groups for the kinds of drink with a food cost target each.
 * The targets are starting points that a business edits: a bar's cost target runs lower than a kitchen's and differs between spirits,
 * wine and beer or soft drinks. Nothing here is a rule. Whatever a business already has by the same name or code is left alone.
 */
export const BAR_STATION = "Bar";
export const BAR_GROUPS = [
  { code: "BAR-COCKTAILS", name: "Cocktails", targetPercent: 22 },
  { code: "BAR-SPIRITS", name: "Spirits", targetPercent: 18 },
  { code: "BAR-WINE", name: "Wine", targetPercent: 32 },
  { code: "BAR-BEER", name: "Beer", targetPercent: 22 },
  { code: "BAR-SOFT", name: "Soft drinks", targetPercent: 22 },
] as const;
/** Added to the reasons for throwing a drink away; a business that has its own list keeps it and gets these after it. */
export const BAR_WASTE_REASONS = ["Spilled", "Comped", "Wrong drink made"] as const;

export interface BarSetup {
  stations: number;
  menuGroups: number;
}

/** Makes the Bar station at a site and the drink menu groups that are not there yet. Safe to run again. */
export async function setUpBar(scope: CompanyScope, ctx: ChangeContext, input: { siteId: unknown }): Promise<BarSetup> {
  const stations = await addDefaultStations(scope, ctx, { siteId: input.siteId, names: [BAR_STATION] });
  const have = await listMenuGroups(scope);
  const taken = (g: { code: string; name: string }) =>
    have.some((h) => h.code.toLowerCase() === g.code.toLowerCase() || h.name.toLowerCase() === g.name.toLowerCase());
  const fresh = BAR_GROUPS.filter((g) => !taken(g));
  // A group saved earlier and since left out is archived under its code: sending the code again would bring it back, so check those too.
  if (fresh.length) {
    const stored = await scope.selectFrom("menu_groups").select(["code", "name"]).execute();
    const clash = (g: { code: string; name: string }) =>
      stored.some((h) => h.code.toLowerCase() === g.code.toLowerCase() || h.name.toLowerCase() === g.name.toLowerCase());
    const add = fresh.filter((g) => !clash(g));
    if (add.length)
      await saveMenuGroups(scope, ctx, [
        ...have.map((h) => ({ id: h.id, code: h.code, name: h.name })),
        ...add.map((g) => ({ code: g.code, name: g.name, targetPercent: g.targetPercent })),
      ]);
    return { stations, menuGroups: add.length };
  }
  return { stations, menuGroups: 0 };
}
