import { createHash } from "node:crypto";
import type { CompanyScope, SalesChannel } from "@foodcost/db";
import { menuForDisplay, type DisplayCategory } from "@foodcost/kitchen";
import {
  type Box,
  FALLBACK,
  fallbackMenu,
  fallbackPicture,
  fontsFor,
  getMenu,
  noDish,
  type BuiltMenu,
  getSchedule,
  listSchedules,
  logoId,
  pickMenu,
  type MenuLook,
} from "@foodcost/media";

/**
 * What a built menu shows (ADR 0029, phase 6): the look the owner chose and the live menu, so a price change appears by itself. Customer
 * fields only, as `menuForDisplay`. One answer for the paired screen and for the back office preview, so the two can't differ.
 */
export type BuiltAnswer =
  | {
      kind: "built";
      menuName: string;
      look: MenuLook;
      currency: string;
      /** The logo's picture id, which changes when the logo does; null when there is none. */
      logo: string | null;
      /** With price columns in the look, each dish also has `prices`: its price per kind of sale shown. */
      categories: (Omit<DisplayCategory, "items"> & {
        items: (DisplayCategory["items"][number] & { prices?: Partial<Record<SalesChannel, number | null>> })[];
      })[];
      /** CSS font-family lists with a fallback behind the chosen family, so the text shows while a font loads. */
      fontStacks: { heading: string | null; body: string | null };
      /** The fonts of this menu that the business added itself: their files come from the business's own font address. */
      ownFonts: string[];
      version: string;
    }
  | PictureAnswer
  | {
      kind: "outside";
      notice: string | null;
      /** The schedule's own picture for this time (its id changes when the picture does); null when it shows a notice or nothing. */
      picture: { id: string; width: number; height: number } | null;
      version: string;
    };

/** What a dish gives a box: customer fields only. */
export interface BoxDish {
  name: string;
  priceCents: number | null;
  soldOut: boolean;
  /** The price per kind of sale, only for the kinds asked for (a box that names its own kind of price reads it here). */
  prices?: Partial<Record<SalesChannel, number | null>>;
  description: string | null;
  /** `known` is false while any ingredient was never checked: the box then says "ask staff", never "free of". */
  allergens: { known: boolean; contains: string[]; mayContain: string[] };
}
/**
 * A picture menu (ADR 0029, amendment): the owner's artwork, the boxes on it, and the dishes those boxes name as they are now. A box whose
 * dish is not in `dishes` (archived, hidden from displays, removed) draws nothing. One component fills the boxes on the TV and in the
 * back office, from this same shape.
 */
export interface PictureAnswer {
  kind: "picture";
  menuName: string;
  currency: string;
  /** The artwork's id (changes when the picture does) and its size in pixels; null until one is uploaded. */
  picture: { id: string; width: number; height: number } | null;
  bars: string;
  soldOut: "words" | "nothing";
  /** The menu's own kind of price: what a price box or a header without one of its own shows. */
  channel: SalesChannel;
  priceFormat: "symbol" | "plain" | "short";
  boxes: Box[];
  dishes: Record<string, BoxDish>;
  /** CSS font-family lists by font id, with a fallback behind each family. */
  fontStacks: Record<string, string>;
  /** The fonts of this menu that the business added itself: their files come from the business's own font address. */
  ownFonts: string[];
  version: string;
}

/** Every dish a menu display may show on this channel, for the editor's list and for filling boxes. Customer fields only. */
export async function dishesForBoxes(
  scope: CompanyScope,
  opts: {
    channel: BuiltMenu["channel"];
    pricesIncludeTax: boolean;
    /** Kinds of sale whose prices are sent too. */ channels?: SalesChannel[];
    /** The site whose business day counts for a daily limit; none: every site's. */
    siteId?: string | null;
  },
): Promise<({ id: string; category: string | null } & BoxDish)[]> {
  const live = await menuForDisplay(scope, {
    channel: opts.channel,
    categories: [],
    pricesIncludeTax: opts.pricesIncludeTax,
    siteId: opts.siteId,
  });
  // The same dishes with another kind of price: only the price differs, so one more read per kind asked for.
  const others = new Map<SalesChannel, Map<string, number | null>>();
  for (const channel of new Set(opts.channels ?? [])) {
    const menu =
      channel === opts.channel
        ? live
        : await menuForDisplay(scope, { channel, categories: [], pricesIncludeTax: opts.pricesIncludeTax, siteId: opts.siteId });
    others.set(channel, new Map(menu.categories.flatMap((cat) => cat.items.map((i) => [i.id, i.priceCents] as const))));
  }
  const pricesOf = (id: string) =>
    others.size ? { prices: Object.fromEntries([...others].map(([channel, byId]) => [channel, byId.get(id) ?? null])) } : {};
  return live.categories.flatMap((cat) =>
    cat.items.map((i) => ({
      id: i.id,
      category: cat.name,
      name: i.name,
      priceCents: i.priceCents,
      ...pricesOf(i.id),
      soldOut: i.soldOut,
      description: i.description,
      allergens: i.allergens,
    })),
  );
}

/**
 * Per picture menu, how many of its boxes name a dish that a screen no longer gets (archived, hidden, removed, or without this kind of
 * price list): those boxes draw nothing, and the back office says so in its list.
 */
export async function goneBoxes(
  scope: CompanyScope,
  menus: BuiltMenu[],
  opts: { pricesIncludeTax: boolean },
): Promise<Record<string, number>> {
  const gone: Record<string, number> = {};
  const live = new Map<string, Set<string>>();
  for (const menu of menus) {
    if (menu.kind !== "picture" || menu.layout.boxes.length === 0) continue;
    let ids = live.get(menu.channel);
    if (!ids) {
      ids = new Set((await dishesForBoxes(scope, { channel: menu.channel, pricesIncludeTax: opts.pricesIncludeTax })).map((d) => d.id));
      live.set(menu.channel, ids);
    }
    const n = menu.layout.boxes.filter((b) => !noDish(b.kind) && !ids.has(b.itemId)).length;
    if (n) gone[menu.id] = n;
  }
  return gone;
}

async function pictureFromMenu(
  scope: CompanyScope,
  menu: BuiltMenu,
  opts: { pricesIncludeTax: boolean; currency: string; siteId?: string | null },
): Promise<PictureAnswer> {
  const named = new Set(menu.layout.boxes.map((b) => b.itemId));
  const dishes: Record<string, BoxDish> = {};
  // Only the kinds of price a price box names are sent.
  const channels = [...new Set(menu.layout.boxes.flatMap((b) => (b.kind === "price" && b.channel ? [b.channel] : [])))];
  for (const { id, category: _category, ...dish } of await dishesForBoxes(scope, {
    channel: menu.channel,
    pricesIncludeTax: opts.pricesIncludeTax,
    channels,
    siteId: opts.siteId,
  }))
    if (named.has(id)) dishes[id] = dish;
  // A box whose font the business no longer has shows the page's own font.
  const fonts = await fontsFor(scope);
  const boxes = menu.layout.boxes.map((b) => (b.font && !fonts.has(b.font) ? { ...b, font: null } : b));
  const fontStacks: Record<string, string> = {};
  for (const b of boxes) {
    const st = stack(fonts, b.font);
    if (b.font && st) fontStacks[b.font] = st;
  }
  const body = {
    kind: "picture" as const,
    menuName: menu.name,
    currency: opts.currency,
    picture: menu.picture ? { id: menu.picture.imageId, width: menu.picture.width, height: menu.picture.height } : null,
    bars: menu.layout.bars,
    soldOut: menu.layout.soldOut,
    channel: menu.channel,
    priceFormat: menu.layout.price,
    boxes,
    dishes,
    fontStacks,
    ownFonts: own(fonts, Object.keys(fontStacks)),
  };
  return { ...body, version: versionOf(body) };
}

type Fonts = Awaited<ReturnType<typeof fontsFor>>;
const stack = (fonts: Fonts, id: string | null): string | null => {
  const f = id ? fonts.get(id) : undefined;
  return f ? `"${f.name}", ${FALLBACK[f.mood]}` : null;
};
const own = (fonts: Fonts, ids: (string | null)[]): string[] =>
  [...new Set(ids.filter((id): id is string => !!id && !!fonts.get(id)?.added))].sort();
const versionOf = (body: object) => createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16);

export async function builtAnswer(
  scope: CompanyScope,
  opts: { menuId?: string | null; scheduleId?: string | null; siteId: string; at: number; pricesIncludeTax: boolean; currency: string },
): Promise<BuiltAnswer | null> {
  let menuId = opts.menuId ?? null;
  if (opts.scheduleId) {
    const schedule = await getSchedule(scope, opts.scheduleId);
    if (!schedule) return null;
    const site = await scope.selectFrom("sites").select("time_zone").where("id", "=", opts.siteId).executeTakeFirst();
    menuId = pickMenu(schedule.entries, opts.at, site?.time_zone || "Europe/Brussels");
    // Nothing scheduled now: the schedule's own fallback menu, then its own picture, then the one fallback menu the business set; a menu
    // that is gone is no fallback. Last comes the notice, or a blank screen.
    if (!menuId) {
      const own = schedule.outside.menuId ? await getMenu(scope, schedule.outside.menuId) : null;
      if (own) return builtFromMenu(scope, own, opts);
      const shown = fallbackPicture(schedule);
      const picture = shown ? { id: shown.imageId, width: shown.width, height: shown.height } : null;
      const fallback = picture ? null : fallbackMenu(schedule, await listSchedules(scope));
      const menu = fallback ? await getMenu(scope, fallback) : null;
      if (menu) return builtFromMenu(scope, menu, opts);
      const body = { kind: "outside" as const, notice: schedule.outside.kind === "notice" ? schedule.outside.notice : null, picture };
      return { ...body, version: versionOf(body) };
    }
  }
  const menu = menuId ? await getMenu(scope, menuId) : null;
  return menu ? builtFromMenu(scope, menu, opts) : null;
}

/**
 * The dishes of a menu that names its own, in its order. Category headings stay: a category appears where its first dish does, and its
 * dishes follow the menu's order. A dish that is archived, hidden or gone is not in `categories` and is skipped.
 */
export function inOrder<T extends { name: string | null; items: { id: string }[] }>(categories: T[], ids: string[]): T[] {
  const found = new Map<string, { category: T; item: T["items"][number] }>();
  for (const category of categories) for (const item of category.items) found.set(item.id, { category, item });
  const out = new Map<string | null, T>();
  for (const id of ids) {
    const hit = found.get(id);
    if (!hit) continue;
    const key = hit.category.name;
    const have = out.get(key);
    if (have) have.items.push(hit.item);
    else out.set(key, { ...hit.category, items: [hit.item] });
  }
  return [...out.values()];
}

/** The answer for a menu as it is, saved or not (the back office preview draws an unsaved look the same way). */
export async function builtFromMenu(
  scope: CompanyScope,
  menu: BuiltMenu,
  opts: { pricesIncludeTax: boolean; currency: string; siteId?: string | null },
): Promise<BuiltAnswer> {
  if (menu.kind === "picture") return pictureFromMenu(scope, menu, opts);
  // A menu with its own list of dishes shows those and no others; the categories chosen then play no part.
  const picked = menu.dishIds;
  const shaped = async (channel: SalesChannel) => {
    const read = await menuForDisplay(scope, {
      channel,
      categories: picked ? [] : menu.categories,
      pricesIncludeTax: opts.pricesIncludeTax,
      siteId: opts.siteId,
    });
    return picked ? { ...read, categories: inOrder(read.categories, picked) } : read;
  };
  const live = await shaped(menu.channel);
  // Price columns: the same dishes read once more per other kind of price; only the price differs.
  const columns = new Map<SalesChannel, Map<string, number | null>>();
  for (const channel of menu.look.priceColumns) {
    const other = channel === menu.channel ? live : await shaped(channel);
    columns.set(channel, new Map(other.categories.flatMap((cat) => cat.items.map((i) => [i.id, i.priceCents] as const))));
  }
  const categories = columns.size
    ? live.categories.map((cat) => ({
        ...cat,
        items: cat.items.map((i) => ({
          ...i,
          prices: Object.fromEntries([...columns].map(([channel, byId]) => [channel, byId.get(i.id) ?? null])),
        })),
      }))
    : live.categories;
  const logo = menu.look.showLogo ? await logoId(scope) : null;
  // A font the business no longer has is left out, so the page shows its own and asks for no file that isn't there.
  const fonts = await fontsFor(scope);
  const known = (id: string | null) => (id && fonts.has(id) ? id : null);
  const look = { ...menu.look, headingFont: known(menu.look.headingFont), bodyFont: known(menu.look.bodyFont) };
  const body = {
    kind: "built" as const,
    menuName: menu.name,
    look,
    currency: opts.currency,
    logo,
    categories,
    fontStacks: { heading: stack(fonts, look.headingFont), body: stack(fonts, look.bodyFont) },
    ownFonts: own(fonts, [look.headingFont, look.bodyFont]),
  };
  return { ...body, version: versionOf(body) };
}
