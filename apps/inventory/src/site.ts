import { useEffect, useState } from "react";
import { api, type StockView } from "./api.ts";
import { cached, keep } from "./offline.ts";

/**
 * The site this phone counts and orders for (a business with one site never sees a choice). Kept on the phone, shared by
 * every screen, and remembered for the orders screen too, which had it first.
 */
export const SITE_KEY = "inventory.orderSite";
export interface SiteOption {
  id: string;
  name: string;
}

/** What the phone kept of one site's stock; "" is the business's first site, as the server answers without a site. */
export const stockKey = (siteId: string) => (siteId ? `stock.${siteId}` : "stock");
export function cachedStock(companyId: string, siteId: string): StockView | null {
  const own = cached<StockView>(companyId, stockKey(siteId));
  if (own) return own;
  // Kept before sites could be chosen: it belongs to the first site, and to this one only when the ids agree.
  const older = cached<StockView>(companyId, "stock");
  return older && (!siteId || older.site.id === siteId) ? older : null;
}
export const keepStock = (companyId: string, siteId: string, v: StockView) => keep(companyId, stockKey(siteId), v);

export function useSite(company: { id: string }) {
  const [sites, setSites] = useState<SiteOption[]>(() => cached<SiteOption[]>(company.id, "sites") ?? []);
  const [site, setSite] = useState(() => localStorage.getItem(SITE_KEY) ?? "");
  useEffect(() => {
    api<SiteOption[]>("/kitchen/sites").then(
      (list) => {
        setSites(list);
        keep(company.id, "sites", list);
      },
      () => {},
    );
  }, [company.id]);
  // A choice that is no longer a site of this business counts as none.
  const siteId = sites.length > 1 && sites.some((x) => x.id === site) ? site : "";
  return {
    sites,
    siteId,
    /** "?site=…" for a list that is asked for one site, or nothing for the first. */
    query: siteId ? `?site=${siteId}` : "",
    choose(id: string) {
      localStorage.setItem(SITE_KEY, id);
      setSite(id);
    },
  };
}
export type SiteChoice = ReturnType<typeof useSite>;
