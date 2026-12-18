import { WhereMap, type MapPlan } from "@foodcost/ui/kitchen-map";
import { api } from "../api.ts";

/** The kitchen plan with the shown stock places lit (fetched on first use, with its own words from the shared components). */
export default function StockMap({ siteId, places }: { siteId: string; places: { id: string; name: string }[] }) {
  return <WhereMap load={() => api<MapPlan>(`/kitchen/floor?siteId=${encodeURIComponent(siteId)}&room=kitchen`)} places={places} />;
}
