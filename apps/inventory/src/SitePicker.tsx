import { SelectField, textsOf } from "@foodcost/ui";
import type { SiteChoice } from "./site.ts";
import en from "./locales/en/site.json";

const t = textsOf("inventory", en);

/** The choice of site; nothing at all for a business with one site. */
export function SitePicker({ choice, onChange }: { choice: SiteChoice; onChange?: (id: string) => void }) {
  if (choice.sites.length < 2) return null;
  return (
    <SelectField
      label={t("site.site")}
      value={choice.siteId || choice.sites[0]!.id}
      onChange={(v) => {
        choice.choose(v);
        onChange?.(v);
      }}
      options={choice.sites.map((x) => ({ value: x.id, label: x.name }))}
    />
  );
}
