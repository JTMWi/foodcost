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

/** The part each permission area belongs to (ADR 0034); an area not named here belongs to every part. */
const AREA_PART: Record<string, (apps: Apps) => boolean> = {
  recipe: (a) => a.kitchen,
  cost: (a) => a.kitchen,
  price: (a) => a.kitchen,
  menu: (a) => a.kitchen,
  report: (a) => a.kitchen,
  allergen: (a) => a.kitchen,
  order: (a) => a.kitchen,
  stock: (a) => a.kitchen && a.stock !== false,
  books: (a) => a.accounting === true,
  floor: (a) => a.floor !== false,
  foodsafety: (a) => (a.kitchen ? a.stock !== false : a.stock === true) && a.foodsafety !== false,
  rental: (a) => a.rental === true,
  quote: (a) => a.kitchen && a.quotes === true,
  request: (a) => a.kitchen && a.requests === true,
  mealplan: (a) => a.kitchen && a.mealplan === true,
  loyalty: (a) => a.loyalty !== false,
  online: (a) => a.kitchen && a.stock !== false && a.online === true,
  roster: (a) => a.shifts,
  clock: (a) => a.shifts,
  hr: (a) => a.shifts,
  task: (a) => a.shifts && a.tasks,
  // Screens and till hubs are both devices.
  device: (a) => a.screens !== false || (a.kitchen && a.till !== false),
};
/**
 * Whether the switches of a permission area are worth showing: those of a part the business switched off are not. It
 * only shortens the Roles screen; a role keeps every switch it has. Nothing known about the parts shows everything.
 */
export const areaShown = (area: string, apps: Apps | null) => !apps || (AREA_PART[area]?.(apps) ?? true);

/** A RentOut install: equipment rental with no food costing, so the food roles and presets have nothing to do. */
export const rentalOnly = (apps: Apps | null) => apps != null && apps.rental === true && !apps.kitchen;

/** The ready-made roles that only make sense around food (ADR 0044). */
const FOOD_ROLES = ["chef", "cook", "kitchen_help", "front_of_house"];

/**
 * Whether a ready-made role is offered to give or to start from. Food roles go in a RentOut install and the rental role only
 * shows where rental is on; Manager and the others stay everywhere. It only shortens lists: someone who holds a role keeps it
 * (the screens still list a role that is held, invited or saved).
 */
export const roleShown = (key: string, apps: Apps | null) => {
  if (!apps) return true;
  if (FOOD_ROLES.includes(key)) return !rentalOnly(apps);
  if (key === "rental_staff") return apps.rental === true;
  return true;
};

/** Whether a preset is offered: a whole role by `roleShown`, a small one when every switch it names is of a part that is on. */
export const presetShown = (p: { key: string; whole: boolean; on: readonly string[]; off: readonly string[] }, apps: Apps | null) =>
  p.whole ? roleShown(p.key, apps) : [...p.on, ...p.off].every((s) => areaShown(s.split(".")[0]!, apps));

/** The groups a person sees, from what their roles allow. Empty groups are left out. */
export function groupsFor({ role, apps, keeper }: Who): Group[] {
  const may = (area: string, action: string) => mayDo(role, area, action, () => role === "owner" || role === "admin");
  const manages = may("settings", "write");
  const staff = may("staff", "read") && apps.shifts;
  // Parts a business can switch off (ADR 0034); an answer that does not name one means it is on.
  const screensOn = apps.screens !== false;
  const groups: Group[] = [
    {
      id: "access",
      entries: [
        ...(manages ? [here("team")] : may("people", "invite") && apps.shifts ? [here("invite")] : []),
        ...(may("roles", "read") ? [here("roles")] : []),
      ],
    },
    {
      id: "staff",
      entries: [
        ...(staff ? [away("people", "/shifts/#people"), away("positions", "/shifts/#positions"), away("sites", "/shifts/#sites")] : []),
        // Wages against sales (labour plan, phase 3): the week's figures sit above the roster in Shifty.
        ...(may("labour", "read") && apps.shifts ? [away("labour", "/shifts/#roster")] : []),
      ],
    },
    {
      id: "screens",
      entries: [
        ...(may("device", "read") && screensOn ? [here("screens")] : []),
        ...(may("device", "read") && apps.kitchen && screensOn ? [here("stations"), here("menus")] : []),
        // Our own till (ADR 0011): connecting one is a device matter, its menu a menu matter; the screen shows each part to who may.
        ...((may("device", "read") || may("menu", "write")) && apps.kitchen && apps.till !== false ? [here("till")] : []),
        ...(may("clock", "correct") && apps.shifts ? [here("clockRules")] : []),
      ],
    },
    {
      id: "foodSafety",
      entries:
        may("foodsafety", "setup") && (apps.kitchen ? apps.stock !== false : apps.stock === true) && apps.foodsafety !== false
          ? [here("foodSafety")]
          : [],
    },
    { id: "floor", entries: may("floor", "read") && apps.floor !== false ? [here("floorPlan"), here("kitchenPlan")] : [] },
    { id: "quotes", entries: may("quote", "read") && apps.kitchen && apps.quotes === true ? [here("quotes")] : [] },
    { id: "requests", entries: may("request", "read") && apps.kitchen && apps.requests === true ? [here("requests")] : [] },
    {
      id: "online",
      entries: may("settings", "write") && apps.kitchen && apps.stock !== false && apps.online === true ? [here("online")] : [],
    },
    { id: "loyalty", entries: may("loyalty", "read") && apps.loyalty !== false ? [here("loyalty")] : [] },
    { id: "books", entries: may("books", "read") && apps.accounting === true ? [here("books")] : [] },
    {
      id: "business",
      entries: manages ? [here("business"), here("look"), here("templates"), here("apps"), here("notifications"), here("texts")] : [],
    },
    {
      id: "integrations",
      entries: [
        away("apiTokens", "/#account/api-tokens"),
        ...(may("settings", "write") ? [here("partners")] : []),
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
