import { mayDo } from "@foodcost/ui";
import type { Apps } from "./api.ts";

/** What the back office offers (ADR 0029). Entering only opens the door: each entry asks for what it needs, and the server asks again. */
export interface Entry {
  /** The words' key and, for entries in this app, the address after #. */
  id: string;
  /** Where it opens: a screen of this app, or another app's address. */
  href: string;
  /** True when it opens another app, so it is a plain link and not a hash route. */
  away: boolean;
}
export interface Group {
  id: string;
  entries: Entry[];
}

const here = (id: string): Entry => ({ id, href: `#${id}`, away: false });
const away = (id: string, href: string): Entry => ({ id, href, away: true });

export interface Who {
  role: string;
  apps: Apps;
  /** The owner of the first business on this server (the server's own settings are theirs). */
  keeper: boolean;
}

/** The groups a person sees, from what their roles allow. Empty groups are left out. */
export function groupsFor({ role, apps, keeper }: Who): Group[] {
  const may = (area: string, action: string) => mayDo(role, area, action, () => role === "owner" || role === "admin");
  const manages = may("settings", "write");
  const staff = may("staff", "read") && apps.shifts;
  const groups: Group[] = [
    { id: "access", entries: [...(manages ? [here("team")] : []), ...(may("roles", "read") ? [here("roles")] : [])] },
    {
      id: "staff",
      entries: staff ? [away("people", "/shifts/#people"), away("positions", "/shifts/#positions"), away("sites", "/shifts/#sites")] : [],
    },
    {
      id: "screens",
      entries: [
        ...(may("device", "read") ? [here("screens")] : []),
        ...(may("device", "read") && apps.kitchen ? [here("stations"), here("menus")] : []),
        // Our own till (ADR 0011): connecting one is a device matter, its menu a menu matter; the screen shows each part to who may.
        ...((may("device", "read") || may("menu", "write")) && apps.kitchen ? [here("till")] : []),
        ...(may("clock", "correct") && apps.shifts ? [here("clockRules")] : []),
      ],
    },
    { id: "business", entries: manages ? [here("business"), here("apps"), here("notifications")] : [] },
    {
      id: "integrations",
      entries: [
        away("apiTokens", "/#account/api-tokens"),
        ...(manages && apps.kitchen
          ? [
              away("nutrition", "/#prices/nutrition"),
              away("invoiceReaders", "/#prices/invoice-readers"),
              away("barcodeServices", "/#stock/barcode-services"),
            ]
          : []),
      ],
    },
    { id: "security", entries: [away("password", "/#account"), ...(manages ? [here("twoStep"), here("security")] : [])] },
    {
      id: "data",
      entries: [
        ...(manages ? [here("backups")] : []),
        ...(may("cost", "read") && apps.kitchen ? [away("changes", "/#account/changes")] : []),
        ...(may("cost", "read") && may("report", "read") && apps.kitchen ? [away("supplierPrices", "/#prices/supplier-prices")] : []),
        ...(keeper ? [here("server")] : []),
      ],
    },
  ];
  return groups.filter((g) => g.entries.length > 0);
}
