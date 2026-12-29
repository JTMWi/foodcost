import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * How the till screen of one site looks and is arranged, chosen in the back office by a manager (ADR 0011, contract 0.6.0): how the
 * Training state is shown (a band around the screen, or a light red background) and a layout preset with the order of the working
 * tabs. Kept as one company setting keyed by site, like the labour budget. Nothing here changes what a till registers.
 */
export const TRAINING_DISPLAYS = ["band", "background"] as const;
export const LAYOUT_PRESETS = ["standard", "ticket_left", "large_products", "compact", "list", "wide_ticket"] as const;
export const TILL_TABS = ["order", "tables", "tickets"] as const;

export interface TillDisplay {
  trainingDisplay: (typeof TRAINING_DISPLAYS)[number];
  layout: { preset: (typeof LAYOUT_PRESETS)[number]; tabs: (typeof TILL_TABS)[number][] };
}
export const STANDARD_DISPLAY: TillDisplay = {
  trainingDisplay: "band",
  layout: { preset: "standard", tabs: [...TILL_TABS] },
};
const KEY = "till.display";

/** Keeps the known tabs once each, in the order given, and adds the ones left out at the end: a tab is never lost. */
function cleanTabs(raw: unknown): (typeof TILL_TABS)[number][] {
  const given = Array.isArray(raw) ? raw : [];
  const seen: (typeof TILL_TABS)[number][] = [];
  for (const x of given) if ((TILL_TABS as readonly unknown[]).includes(x) && !seen.includes(x as never)) seen.push(x as never);
  for (const x of TILL_TABS) if (!seen.includes(x)) seen.push(x);
  return seen;
}
function clean(raw: unknown): TillDisplay {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const layout = (o.layout && typeof o.layout === "object" ? o.layout : {}) as Record<string, unknown>;
  return {
    trainingDisplay: o.trainingDisplay === "background" ? "background" : "band",
    layout: {
      preset: (LAYOUT_PRESETS as readonly unknown[]).includes(layout.preset)
        ? (layout.preset as TillDisplay["layout"]["preset"])
        : "standard",
      tabs: cleanTabs(layout.tabs),
    },
  };
}

async function readAll(scope: CompanyScope): Promise<Record<string, unknown>> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  try {
    const all = JSON.parse(row?.value ?? "{}") as unknown;
    return all && typeof all === "object" ? (all as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** What a site's till screen is set to; a site that was never set gets the standard look. */
export async function getTillDisplay(scope: CompanyScope, siteId: string): Promise<TillDisplay> {
  return clean((await readAll(scope))[siteId]);
}

/** Saves the choices for one site. A wrong value is refused with a sentence; the tabs always stay all three. */
export async function setTillDisplay(
  scope: CompanyScope,
  siteId: unknown,
  raw: Record<string, unknown>,
  now = Date.now(),
): Promise<TillDisplay> {
  if (typeof siteId !== "string" || !(await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst()))
    throw new InputError("Choose a site.", "siteId");
  if (!(TRAINING_DISPLAYS as readonly unknown[]).includes(raw.trainingDisplay))
    throw new InputError("Choose how Training is shown: a band or a background.", "trainingDisplay");
  if (!(LAYOUT_PRESETS as readonly unknown[]).includes(raw.preset)) throw new InputError("Choose one of the layouts.", "preset");
  if (!Array.isArray(raw.tabs) || raw.tabs.some((x) => !(TILL_TABS as readonly unknown[]).includes(x)))
    throw new InputError("Order the tabs Order, Tables and Tickets.", "tabs");
  const next = clean({ trainingDisplay: raw.trainingDisplay, layout: { preset: raw.preset, tabs: raw.tabs } });
  const all = await readAll(scope);
  all[siteId] = next;
  const value = JSON.stringify(all);
  await scope
    .insertInto("company_settings", { key: KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return next;
}
