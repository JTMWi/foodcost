import { WhereMap, type MapPlan } from "@foodcost/ui/kitchen-map";
import { api } from "../api.ts";

/** The kitchen plan with the places where an item is kept lit (fetched on first use). */
export default function ItemMap({ siteId, places }: { siteId: string; places: { id: string; name: string }[] }) {
  return <WhereMap load={() => api<MapPlan>(`/kitchen/floor?siteId=${encodeURIComponent(siteId)}&room=kitchen`)} places={places} />;
}
