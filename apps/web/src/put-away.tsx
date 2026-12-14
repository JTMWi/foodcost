import { SelectField, textsOf } from "@foodcost/ui";
import { api } from "./api.ts";
import en from "./locales/en/stockUse.json";

const t = textsOf("web", en);

/** The part of `GET /kitchen/stock` that says where a made recipe can be put. */
export interface PlacesView {
  locations?: { id: string; name: string }[];
  items?: { recipeId?: string | null; levels?: Record<string, number> }[];
}
/** The places a made recipe can go to, and the one it goes to when nobody chooses (the first place it is kept, as the server does). */
export interface Places {
  options: { id: string; name: string }[];
  first: string;
}

/**
 * Where a made recipe can be put: every place of the site, like a delivery of an ingredient. Null when there is nothing
 * to choose: the recipe is not kept in stock ready-made here, or the site has one place.
 */
export function placesOf(view: PlacesView | null, recipeId: string): Places | null {
  const locations = view?.locations ?? [];
  const item = view?.items?.find((i) => i.recipeId === recipeId);
  if (!item || locations.length < 2) return null;
  const first = locations.find((l) => l.id in (item.levels ?? {})) ?? locations[0]!;
  return { options: locations, first: first.id };
}

/** Reads the places for a recipe at a site (the person's own site when none is named). No answer: nothing to choose. */
export function readPlaces(recipeId: string, siteId?: string | null): Promise<Places | null> {
  return api<PlacesView>(`/kitchen/stock${siteId ? `?site=${encodeURIComponent(siteId)}` : ""}`).then(
    (v) => placesOf(v, recipeId),
    () => null,
  );
}

/** "Put it in": the place a made recipe goes to. Draws nothing when there is no choice. */
export function PutAwayField({
  places,
  value,
  onChange,
  error,
}: {
  places: Places | null;
  value: string;
  onChange: (id: string) => void;
  error?: string;
}) {
  if (!places) return null;
  return (
    <SelectField
      label={t("stockUse.putItIn")}
      hint={t("stockUse.putItInHint")}
      value={value || places.first}
      onChange={onChange}
      error={error}
      options={places.options.map((l) => ({ value: l.id, label: l.name }))}
    />
  );
}
