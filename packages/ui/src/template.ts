import { TEMPLATE_KINDS, type TemplateKind } from "./templates";
import { ACTION_MENU_PLACES, MENUS_STANDARD, SIDEBAR_PLACES, TAB_MENU_PLACES, type MenuPlaces } from "./look";

/*
 * The template file (plan "Framework for making templates", 31 Dec 2026, second step: the template as data and the editor's frame).
 * A template is the arrangement a kind of screen follows: for each type of page the kind has, which blocks stand in which slot and
 * in what order, plus the choices that hold for the whole kind (how the sidebar folds at a desk). The look (colours, font,
 * spacing, where the menus stand) stays a file of its own (`look.ts`); a template says nothing about colours.
 *
 * Every slot has a fixed set of blocks it may hold, every page has a fixed set of slots, and the values are names from the lists
 * here, never pixels or style text, so every arrangement a person can make is one the tests can walk and the pages can draw with
 * the shared style sheet. The lists must match `packages/auth/src/template.ts`, which checks what is saved; a server test keeps them in step.
 */
export type { TemplateKind };

/** The types of page a kind of screen has. A kind with none here has no template file yet (its gallery opens the Look page). */
export const TEMPLATE_PAGES = {
  backOffice: ["list", "form", "detail"],
  staff: ["list", "form", "detail"],
  customer: ["board"],
  till: ["order"],
} as const satisfies Record<TemplateKind, readonly string[]>;
export type TemplatePage = (typeof TEMPLATE_PAGES)[TemplateKind][number];
export const ALL_PAGES: readonly TemplatePage[] = ["list", "form", "detail", "order", "board"];

/**
 * The slots of a page, in the order they are drawn: a row under the action menu (`filters`), the page's body, a panel beside the
 * body at a desk (under it on a phone), and a foot after everything. The band with the title and the three menus are not slots:
 * where the menus stand is the look's choice (`Look.menus`), the same on every page, unless the template unlocks them (`menus`
 * below), when each type of page may put them in its own places (`Arrangement.menus`).
 */
export const SLOTS = ["filters", "body", "sidePanel", "foot"] as const;
export type SlotName = (typeof SLOTS)[number];

/**
 * The blocks a slot may hold. `content` is the page's own content (the rows of a list, the fields of a form, the lines of a detail
 * page): every page has it once, in the body. The others are added from the inserter.
 */
export const BLOCKS = ["content", "search", "filterRow", "figuresStrip", "helpLine", "actionRow"] as const;
export type BlockName = (typeof BLOCKS)[number];
/** Where each block may stand. */
export const BLOCK_SLOTS: Record<BlockName, readonly SlotName[]> = {
  content: ["body"],
  search: ["filters", "body", "sidePanel"],
  filterRow: ["filters", "body", "sidePanel"],
  figuresStrip: ["body", "sidePanel"],
  helpLine: ["filters", "body", "sidePanel", "foot"],
  actionRow: ["filters", "body", "foot"],
};

/**
 * How the sidebar stands at a desk: open as today, folded to a rail that opens while the pointer or the focus is on it, or
 * folding by itself in a narrow window (`auto`). A phone keeps the bottom bar whatever is chosen. The first value is the standard.
 */
export const SIDEBAR_FOLDS = ["open", "folded", "auto"] as const;
export type SidebarFold = (typeof SIDEBAR_FOLDS)[number];
/** The attribute the pages' style sheet reads for a sidebar that is not open (set by `applyTemplate`). */
export const SIDEBAR_FOLD_ATTRIBUTE = "data-fc-sidebar-fold";

/**
 * Whether the menus stand in the same place on every page of the kind (`locked`, the standard: the look's places, moved on the
 * Look page) or each type of page may say where they stand (`free`: the page's `menus`, the look's places where it says nothing).
 */
export const MENU_LOCKS = ["locked", "free"] as const;
export type MenuLock = (typeof MENU_LOCKS)[number];

/**
 * The regions of a page on the coarse grid (the plan's amendment of 31 Dec, fourth step): the four slots are the regions, and
 * for each device width a region may have a place on a grid of whole cells, `GRID_COLUMNS[width]` columns by `GRID_ROWS`
 * rows: the column it starts in and how many it spans, the row it starts in and how many it spans, all counted from 1. A width
 * without places draws as the pages always did (the standard places are that layout), so a template nobody dragged changes
 * nothing. On a phone the grid has one column, so only the order of the regions changes there. No two regions may overlap,
 * and every region has a place where a width has any, so a region with no blocks keeps its cell empty. The places are numbers
 * in the file and custom properties on the page (`placeProperties`, set through the CSSOM like the look), never style text.
 */
export const GRID_WIDTHS = ["phone", "tablet", "desk"] as const;
export type GridWidth = (typeof GRID_WIDTHS)[number];
export const GRID_COLUMNS: Record<GridWidth, number> = { phone: 1, tablet: 8, desk: 12 };
export const GRID_ROWS = 6;
export interface Place {
  col: number;
  span: number;
  row: number;
  rows: number;
}
export type Places = Record<SlotName, Place>;
/** The attribute on the page's root while the kind's template has places for a tablet: the pages widen to that width (`applyTemplate`). */
export const WIDE_ATTRIBUTE = "data-fc-wide";

/**
 * The till's order screen (ADR 0050, sixth step): its regions are the product grid, the ticket and the pay buttons, not slots with
 * blocks, and a template says only where each stands on the same coarse grid (a handheld is the phone width, the terminal the
 * desk). The places go to the till hub as `TillLayout.regions` in the till contract (0.15.0), which draws them with its own parts;
 * every region is always there and the ticket and the pay buttons keep a minimum size (`TILL_MIN`), so a template can never
 * hide the total or the payment. A width without places draws as the till's preset always did.
 */
export const TILL_REGIONS = ["products", "ticket", "pay"] as const;
export type TillRegion = (typeof TILL_REGIONS)[number];
export type TillPlaces = Record<TillRegion, Place>;
/** The smallest a till region may be, in cells, per width. */
export const TILL_MIN: Record<GridWidth, Record<TillRegion, { span: number; rows: number }>> = {
  phone: { products: { span: 1, rows: 1 }, ticket: { span: 1, rows: 1 }, pay: { span: 1, rows: 1 } },
  tablet: { products: { span: 3, rows: 2 }, ticket: { span: 2, rows: 2 }, pay: { span: 2, rows: 1 } },
  desk: { products: { span: 4, rows: 2 }, ticket: { span: 3, rows: 2 }, pay: { span: 2, rows: 1 } },
};
/**
 * The wait time screen (ADR 0050, eighth step): the screen guests read, with no blocks and no menus. Its regions are its three
 * columns, received, being prepared and ready for pickup, and a template says where each stands per width on the same coarse grid
 * (a TV is the desk width). Every column is always there and none may shrink under its minimum (`BOARD_MIN`), so a template can
 * never hide whose turn it is; a column the screen's own setting hides is left out where it stands.
 */
export const BOARD_REGIONS = ["received", "preparing", "ready"] as const;
export type BoardRegion = (typeof BOARD_REGIONS)[number];
export type BoardPlaces = Record<BoardRegion, Place>;
/** The smallest a column of the wait time screen may be, in cells, per width. */
export const BOARD_MIN: Record<GridWidth, Record<BoardRegion, { span: number; rows: number }>> = {
  phone: { received: { span: 1, rows: 1 }, preparing: { span: 1, rows: 1 }, ready: { span: 1, rows: 1 } },
  tablet: { received: { span: 2, rows: 2 }, preparing: { span: 2, rows: 2 }, ready: { span: 2, rows: 2 } },
  desk: { received: { span: 3, rows: 2 }, preparing: { span: 3, rows: 2 }, ready: { span: 3, rows: 2 } },
};
/** Every name a region of any kind has: the four slots of the pages, the three regions of the till and the three columns of the wait time screen. */
export type RegionName = SlotName | TillRegion | BoardRegion;
/** The regions a kind's pages have. */
export const REGIONS: Record<TemplateKind, readonly RegionName[]> = {
  backOffice: SLOTS,
  staff: SLOTS,
  customer: BOARD_REGIONS,
  till: TILL_REGIONS,
};
/** Places of whichever kind, as the editor holds them: every region of the kind has one. */
export type AnyPlaces = Partial<Record<RegionName, Place>>;

export interface Arrangement extends Record<SlotName, BlockName[]> {
  /** Where this type of page puts the menus while the template's menus are free; null = the look's places. */
  menus: MenuPlaces | null;
  /** The regions' places per device width; a width left out (or the whole field) draws as the pages always did. */
  places?: Partial<Record<GridWidth, Places>>;
  /** The till's order screen only: where its three regions stand per width; a width left out draws as the till's preset does. */
  regions?: Partial<Record<GridWidth, TillPlaces>>;
  /** The wait time screen only: where its three columns stand per width; a width left out draws as the screen always did. */
  columns?: Partial<Record<GridWidth, BoardPlaces>>;
}
export interface Template {
  kind: TemplateKind;
  sidebar: SidebarFold;
  menus: MenuLock;
  pages: Partial<Record<TemplatePage, Arrangement>>;
  /**
   * The template's style sheet (seventh step): text the server checked against the rules of `@foodcost/template-css`, left
   * out when the template has none. Applied through the CSSOM by the template store, never as an inline style element.
   */
  css?: string;
}

const arrangement = (body: BlockName[], rest: Partial<Arrangement> = {}): Arrangement => ({
  filters: [],
  body,
  sidePanel: [],
  foot: [],
  menus: null,
  ...rest,
});

/** The arrangement a kind of screen follows until a business saves one: what the pages draw today. */
export function standardTemplate(kind: TemplateKind): Template {
  const pages: Partial<Record<TemplatePage, Arrangement>> = {};
  for (const page of TEMPLATE_PAGES[kind]) {
    pages[page] =
      page === "list"
        ? arrangement(["search", "filterRow", "content"])
        : page === "detail"
          ? arrangement(["figuresStrip", "content"])
          : page === "order" || page === "board"
            ? arrangement([])
            : arrangement(["content"]);
  }
  return { kind, sidebar: "open", menus: "locked", pages };
}

/** The places the wait time screen draws without any: three equal columns at a desk, the ready column widest on a tablet, stacked on a phone. */
export function standardBoardPlaces(width: GridWidth): BoardPlaces {
  if (width === "desk") {
    return {
      received: { col: 1, span: 4, row: 1, rows: 6 },
      preparing: { col: 5, span: 4, row: 1, rows: 6 },
      ready: { col: 9, span: 4, row: 1, rows: 6 },
    };
  }
  if (width === "tablet") {
    return {
      received: { col: 1, span: 2, row: 1, rows: 6 },
      preparing: { col: 3, span: 3, row: 1, rows: 6 },
      ready: { col: 6, span: 3, row: 1, rows: 6 },
    };
  }
  return {
    received: { col: 1, span: 1, row: 1, rows: 2 },
    preparing: { col: 1, span: 1, row: 3, rows: 2 },
    ready: { col: 1, span: 1, row: 5, rows: 2 },
  };
}

/** The places the till's order screen draws without any: the product grid at the left, the ticket at the right with the pay buttons under it. */
export function standardTillPlaces(width: GridWidth): TillPlaces {
  return readyTillPlaces("tillGrid", width);
}
/** The ready-made arrangements of the till's order screen, by their gallery id (`STANDARD_TEMPLATES`). */
export const READY_TILL = ["tillGrid", "tillTicketTop", "tillFocus"] as const;
export type ReadyTill = (typeof READY_TILL)[number];
export const isReadyTill = (v: string | undefined): v is ReadyTill => (READY_TILL as readonly string[]).includes(v ?? "");
export function readyTillPlaces(id: ReadyTill, width: GridWidth): TillPlaces {
  const cols = GRID_COLUMNS[width];
  if (width === "phone" || id === "tillTicketTop") {
    // One column, or the ticket across the top: the ticket (two rows at a desk or a tablet, its minimum), the products, the pay buttons.
    const band = width === "phone" ? 1 : 2;
    return {
      ticket: { col: 1, span: cols, row: 1, rows: band },
      products: { col: 1, span: cols, row: 1 + band, rows: 5 - band },
      pay: { col: 1, span: cols, row: 6, rows: 1 },
    };
  }
  if (id === "tillFocus") {
    // One big ticket at the left, a short queue of products and the pay buttons at the right.
    const side = width === "desk" ? 5 : 4;
    return {
      ticket: { col: 1, span: cols - side, row: 1, rows: 6 },
      products: { col: cols - side + 1, span: side, row: 1, rows: 5 },
      pay: { col: cols - side + 1, span: side, row: 6, rows: 1 },
    };
  }
  const side = width === "desk" ? 4 : 3;
  return {
    products: { col: 1, span: cols - side, row: 1, rows: 6 },
    ticket: { col: cols - side + 1, span: side, row: 1, rows: 5 },
    pay: { col: cols - side + 1, span: side, row: 6, rows: 1 },
  };
}
/** A ready-made till template as the gallery offers it: the order screen with that arrangement's places at every width. */
export function readyTemplate(id: ReadyTill): Template {
  const t = standardTemplate("till");
  const regions = Object.fromEntries(GRID_WIDTHS.map((w) => [w, readyTillPlaces(id, w)])) as Record<GridWidth, TillPlaces>;
  return { ...t, pages: { order: { ...t.pages.order!, regions } } };
}

/** The places a width draws without any (today's layout): at a desk the side panel beside the body, elsewhere everything under each other. */
export function standardPlaces(width: GridWidth): Places {
  const cols = GRID_COLUMNS[width];
  if (width === "desk") {
    return {
      filters: { col: 1, span: cols, row: 1, rows: 1 },
      body: { col: 1, span: 9, row: 2, rows: 1 },
      sidePanel: { col: 10, span: 3, row: 2, rows: 1 },
      foot: { col: 1, span: cols, row: 3, rows: 1 },
    };
  }
  return {
    filters: { col: 1, span: cols, row: 1, rows: 1 },
    body: { col: 1, span: cols, row: 2, rows: 1 },
    sidePanel: { col: 1, span: cols, row: 3, rows: 1 },
    foot: { col: 1, span: cols, row: 4, rows: 1 },
  };
}

/** An arrangement with a width's places set, or taken off (`null`); the field is left out once no width has any, so files compare equal. */
export function withPlaces(a: Arrangement, width: GridWidth, places: Places | null): Arrangement {
  const next = { ...a.places };
  if (places) next[width] = places;
  else delete next[width];
  const { places: _gone, ...rest } = a;
  return Object.keys(next).length > 0 ? { ...rest, places: next } : rest;
}

/** The till's order screen with a width's places set, or taken off (`null`); like `withPlaces`, the field is left out once no width has any. */
export function withRegions(a: Arrangement, width: GridWidth, places: TillPlaces | null): Arrangement {
  const next = { ...a.regions };
  if (places) next[width] = places;
  else delete next[width];
  const { regions: _gone, ...rest } = a;
  return Object.keys(next).length > 0 ? { ...rest, regions: next } : rest;
}
/** The wait time screen with a width's places set, or taken off (`null`). */
export function withColumns(a: Arrangement, width: GridWidth, places: BoardPlaces | null): Arrangement {
  const next = { ...a.columns };
  if (places) next[width] = places;
  else delete next[width];
  const { columns: _gone, ...rest } = a;
  return Object.keys(next).length > 0 ? { ...rest, columns: next } : rest;
}
/** A page's places of whichever kind for a width: the till's regions on its order screen, the three columns of the wait time screen, the four slots elsewhere. */
export const anyPlaces = (kind: TemplateKind, a: Arrangement, width: GridWidth): AnyPlaces | null =>
  kind === "till" ? (a.regions?.[width] ?? null) : kind === "customer" ? (a.columns?.[width] ?? null) : (a.places?.[width] ?? null);
/** The places a kind draws without any, for a width. */
export const standardAnyPlaces = (kind: TemplateKind, width: GridWidth): AnyPlaces =>
  kind === "till" ? standardTillPlaces(width) : kind === "customer" ? standardBoardPlaces(width) : standardPlaces(width);
/** An arrangement of whichever kind with a width's places set or taken off. */
export const withAnyPlaces = (kind: TemplateKind, a: Arrangement, width: GridWidth, places: AnyPlaces | null): Arrangement =>
  kind === "till"
    ? withRegions(a, width, places as TillPlaces | null)
    : kind === "customer"
      ? withColumns(a, width, places as BoardPlaces | null)
      : withPlaces(a, width, places as Places | null);
/** The smallest a region may be for a kind and width: one cell, but for the till's regions (`TILL_MIN`) and the wait time screen's columns (`BOARD_MIN`). */
export const minPlace = (kind: TemplateKind, width: GridWidth, region: RegionName): { span: number; rows: number } =>
  kind === "till"
    ? TILL_MIN[width][region as TillRegion]
    : kind === "customer"
      ? BOARD_MIN[width][region as BoardRegion]
      : { span: 1, rows: 1 };

/** Whether any page of a template has places for a width (the tablet's widens the pages). */
export const hasPlacesFor = (template: Template | null | undefined, width: GridWidth): boolean =>
  !!template && Object.values(template.pages).some((a) => !!a?.places?.[width]);

/** Whether two places share a cell. */
export const overlaps = (a: Place, b: Place): boolean =>
  a.col < b.col + b.span && b.col < a.col + a.span && a.row < b.row + b.rows && b.row < a.row + a.rows;
const overlap = overlaps;

/**
 * Whether a region may take a place among the others of a width: inside the grid, not under the kind's minimum size for it, and on no
 * other region's cells. The editor asks it before a move or a resize and says why one is refused (`small`: under the minimum;
 * `other` names the region in the way). `regions` are the kind's (`REGIONS[kind]`), `min` its smallest size for the region.
 */
export function placeFits<R extends RegionName>(
  width: GridWidth,
  regions: readonly R[],
  places: Partial<Record<R, Place>>,
  region: R,
  place: Place,
  min: { span: number; rows: number } = { span: 1, rows: 1 },
): { ok: true } | { ok: false; other: R | null; small?: true } {
  if (!placeInside(width, place)) return { ok: false, other: null };
  if (place.span < min.span || place.rows < min.rows) return { ok: false, other: null, small: true };
  for (const r of regions) {
    const there = places[r];
    if (r !== region && there && overlaps(place, there)) return { ok: false, other: r };
  }
  return { ok: true };
}
/** Whether a place is whole cells inside the grid of a width. */
export function placeInside(width: GridWidth, p: Place): boolean {
  const cols = GRID_COLUMNS[width];
  const whole = (n: number) => Number.isInteger(n) && n >= 1;
  return whole(p.col) && whole(p.span) && whole(p.row) && whole(p.rows) && p.col + p.span - 1 <= cols && p.row + p.rows - 1 <= GRID_ROWS;
}

/**
 * The custom properties that draw a width's places: on the region's container the columns and the rows (the rows the body
 * stands in take the room that is left, the others their content's height), and on each region its cells. The style sheet
 * reads them under `.fc-arr`; the values are numbers and track sizes made here, never text from the file. `regions` are the
 * kind's, `stretch` the one whose rows take the room that is left (the body of a page, the product grid of the till).
 */
export function placeProperties<R extends RegionName>(
  width: GridWidth,
  places: Record<R, Place>,
  regionList: readonly R[] = SLOTS as readonly RegionName[] as readonly R[],
  stretch: R = "body" as R,
): { container: Record<string, string>; regions: Record<R, Record<string, string>> } {
  const last = Math.max(...regionList.map((s) => places[s].row + places[s].rows - 1));
  const tracks: string[] = [];
  for (let row = 1; row <= last; row += 1) {
    const body = places[stretch];
    tracks.push(row >= body.row && row < body.row + body.rows ? "minmax(0, 1fr)" : "auto");
  }
  const regions = {} as Record<R, Record<string, string>>;
  for (const slot of regionList) {
    const p = places[slot];
    regions[slot] = {
      "--fc-arr-col": String(p.col),
      "--fc-arr-span": String(p.span),
      "--fc-arr-row": String(p.row),
      "--fc-arr-rows": String(p.rows),
    };
  }
  return { container: { "--fc-arr-cols": String(GRID_COLUMNS[width]), "--fc-arr-tracks": tracks.join(" ") }, regions };
}

const CONTAINER_PROPERTIES = ["--fc-arr-cols", "--fc-arr-tracks"];
const REGION_PROPERTIES = ["--fc-arr-col", "--fc-arr-span", "--fc-arr-row", "--fc-arr-rows"];
/**
 * Lays a width's places on a drawn grid and its regions through the CSSOM (`placeProperties`), or takes them off (`null`
 * places): the real page part and the editor's sample page share it.
 */
export function layPlaces<R extends RegionName>(
  container: HTMLElement | null,
  regions: Partial<Record<R, HTMLElement | null>>,
  width: GridWidth,
  places: Record<R, Place> | null,
  regionList: readonly R[] = SLOTS as readonly RegionName[] as readonly R[],
  stretch: R = "body" as R,
): void {
  const props = places ? placeProperties(width, places, regionList, stretch) : null;
  const lay = (target: HTMLElement | null | undefined, values: Record<string, string> | undefined, names: string[]) => {
    if (!target) return;
    for (const name of names) {
      const value = values?.[name];
      if (value) target.style.setProperty(name, value);
      else target.style.removeProperty(name);
    }
  };
  lay(container, props?.container, CONTAINER_PROPERTIES);
  for (const slot of regionList) lay(regions[slot], props?.regions[slot], REGION_PROPERTIES);
}

/** Whether a kind of screen has a template file (pages to arrange) yet. */
export const hasTemplatePages = (kind: TemplateKind): boolean => TEMPLATE_PAGES[kind].length > 0;

export const isTemplatePage = (kind: TemplateKind, v: string | undefined): v is TemplatePage =>
  (TEMPLATE_PAGES[kind] as readonly string[]).includes(v ?? "");

/** Something wrong with a template, as a key for the words on the screen; the server says the same in English. */
export interface TemplateProblem {
  page: TemplatePage;
  problem:
    | "noContent"
    | "contentTwice"
    | "contentOutsideBody"
    | "twice"
    | "notAllowed"
    | "placeOutside"
    | "placesOverlap"
    | "placeSmall"
    | "noBlocks";
  block?: BlockName;
  slot?: RegionName;
  /** For a problem with the places: the device width, and the other region of an overlap. */
  width?: GridWidth;
  other?: RegionName;
}

/** The rules every template keeps, pure: an empty list means it can be saved. */
export function templateProblems(template: Template): TemplateProblem[] {
  const out: TemplateProblem[] = [];
  for (const page of TEMPLATE_PAGES[template.kind]) {
    const a = template.pages[page];
    if (!a) {
      out.push({ page, problem: "noContent" });
      continue;
    }
    if (page === "board") {
      // The wait time screen: no blocks, and its three columns kept on the grid, apart and not under their minimum size.
      if (SLOTS.some((s) => a[s].length > 0)) out.push({ page, problem: "noBlocks" });
      for (const width of GRID_WIDTHS) {
        const places = a.columns?.[width];
        if (!places) continue;
        for (const r of BOARD_REGIONS) {
          if (!placeInside(width, places[r])) out.push({ page, problem: "placeOutside", slot: r, width });
          else if (places[r].span < BOARD_MIN[width][r].span || places[r].rows < BOARD_MIN[width][r].rows)
            out.push({ page, problem: "placeSmall", slot: r, width });
        }
        for (let i = 0; i < BOARD_REGIONS.length; i += 1) {
          for (let j = i + 1; j < BOARD_REGIONS.length; j += 1) {
            if (overlap(places[BOARD_REGIONS[i]!], places[BOARD_REGIONS[j]!]))
              out.push({ page, problem: "placesOverlap", slot: BOARD_REGIONS[i], other: BOARD_REGIONS[j], width });
          }
        }
      }
      continue;
    }
    if (page === "order") {
      // The till's order screen: no blocks, and its three regions kept on the grid, apart and not under their minimum size.
      if (SLOTS.some((s) => a[s].length > 0)) out.push({ page, problem: "noBlocks" });
      for (const width of GRID_WIDTHS) {
        const places = a.regions?.[width];
        if (!places) continue;
        for (const r of TILL_REGIONS) {
          if (!placeInside(width, places[r])) out.push({ page, problem: "placeOutside", slot: r, width });
          else if (places[r].span < TILL_MIN[width][r].span || places[r].rows < TILL_MIN[width][r].rows)
            out.push({ page, problem: "placeSmall", slot: r, width });
        }
        for (let i = 0; i < TILL_REGIONS.length; i += 1) {
          for (let j = i + 1; j < TILL_REGIONS.length; j += 1) {
            if (overlap(places[TILL_REGIONS[i]!], places[TILL_REGIONS[j]!]))
              out.push({ page, problem: "placesOverlap", slot: TILL_REGIONS[i], other: TILL_REGIONS[j], width });
          }
        }
      }
      continue;
    }
    const seen = new Set<BlockName>();
    let content = 0;
    for (const slot of SLOTS) {
      for (const block of a[slot]) {
        if (block === "content") {
          content += 1;
          if (slot !== "body") out.push({ page, problem: "contentOutsideBody", block, slot });
        } else if (!BLOCK_SLOTS[block].includes(slot)) out.push({ page, problem: "notAllowed", block, slot });
        if (seen.has(block) && block !== "content") out.push({ page, problem: "twice", block, slot });
        seen.add(block);
      }
    }
    if (content === 0) out.push({ page, problem: "noContent" });
    if (content > 1) out.push({ page, problem: "contentTwice" });
    for (const width of GRID_WIDTHS) {
      const places = a.places?.[width];
      if (!places) continue;
      for (const slot of SLOTS) if (!placeInside(width, places[slot])) out.push({ page, problem: "placeOutside", slot, width });
      for (let i = 0; i < SLOTS.length; i += 1) {
        for (let j = i + 1; j < SLOTS.length; j += 1) {
          if (overlap(places[SLOTS[i]!], places[SLOTS[j]!]))
            out.push({ page, problem: "placesOverlap", slot: SLOTS[i], other: SLOTS[j], width });
        }
      }
    }
  }
  return out;
}

const placeIn = (raw: unknown): Place | null => {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);
  const col = n(o.col);
  const span = n(o.span);
  const row = n(o.row);
  const rows = n(o.rows);
  return col === null || span === null || row === null || rows === null ? null : { col, span, row, rows };
};
/** A width's places as the server answered them: every region a whole-number place, else null (the width draws as always). */
export function placesIn(raw: unknown): Places | null {
  return regionPlacesIn(raw, SLOTS);
}
function regionPlacesIn<R extends RegionName>(raw: unknown, regions: readonly R[]): Record<R, Place> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const out = {} as Record<R, Place>;
  for (const slot of regions) {
    const p = placeIn(o[slot]);
    if (!p) return null;
    out[slot] = p;
  }
  return out;
}

const pick = <T extends string>(list: readonly T[], v: unknown): T | null =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null;

/** A page's places as the server answered them: every menu a known place, else null (the look's places). */
export function menuPlacesIn(raw: unknown): MenuPlaces | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const places: MenuPlaces = {
    tabMenu: pick(TAB_MENU_PLACES, o.tabMenu) ?? MENUS_STANDARD.tabMenu,
    actionMenu: pick(ACTION_MENU_PLACES, o.actionMenu) ?? MENUS_STANDARD.actionMenu,
    sidebar: pick(SIDEBAR_PLACES, o.sidebar) ?? MENUS_STANDARD.sidebar,
  };
  return places;
}

/** Where a type of page puts the menus under a template: its own places while the menus are free and it has some, else null (the look's). */
export function pageMenus(template: Template | null | undefined, page: TemplatePage): MenuPlaces | null {
  if (!template || template.menus !== "free") return null;
  return template.pages[page]?.menus ?? null;
}

/** Reads a template as the server answered it; anything that is not one is null (the standard arrangement). Unknown names are dropped. */
export function parseTemplate(raw: unknown): Template | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const kind = pick(TEMPLATE_KINDS, o.kind);
  if (!kind || !hasTemplatePages(kind)) return null;
  const pagesIn = o.pages && typeof o.pages === "object" ? (o.pages as Record<string, unknown>) : {};
  const pages: Partial<Record<TemplatePage, Arrangement>> = {};
  for (const page of TEMPLATE_PAGES[kind]) {
    const p = pagesIn[page];
    if (!p || typeof p !== "object") continue;
    const slots = p as Record<string, unknown>;
    const a = arrangement([]);
    for (const slot of SLOTS) {
      const list = Array.isArray(slots[slot]) ? (slots[slot] as unknown[]) : [];
      a[slot] = list.map((b) => pick(BLOCKS, b)).filter((b): b is BlockName => b !== null);
    }
    a.menus = menuPlacesIn(slots.menus);
    const placesRaw = slots.places && typeof slots.places === "object" ? (slots.places as Record<string, unknown>) : {};
    let arranged = a;
    for (const width of GRID_WIDTHS) arranged = withPlaces(arranged, width, placesIn(placesRaw[width]));
    if (page === "board") {
      const columnsRaw = slots.columns && typeof slots.columns === "object" ? (slots.columns as Record<string, unknown>) : {};
      for (const width of GRID_WIDTHS) arranged = withColumns(arranged, width, regionPlacesIn(columnsRaw[width], BOARD_REGIONS));
    }
    if (page === "order") {
      const regionsRaw = slots.regions && typeof slots.regions === "object" ? (slots.regions as Record<string, unknown>) : {};
      for (const width of GRID_WIDTHS) arranged = withRegions(arranged, width, regionPlacesIn(regionsRaw[width], TILL_REGIONS));
    }
    pages[page] = arranged;
  }
  const t: Template = { kind, sidebar: pick(SIDEBAR_FOLDS, o.sidebar) ?? "open", menus: pick(MENU_LOCKS, o.menus) ?? "locked", pages };
  // Kept as text: the server checked it, and the sheet module checks it again (size included) before it goes on the page,
  // so the first script carries none of the checker.
  if (typeof o.css === "string" && o.css.trim()) t.css = o.css;
  return t;
}

/** The template a kind follows: the saved one, filled in with the standard arrangement for a page it does not name. */
export function templateFor(kind: TemplateKind, saved: Template | null | undefined): Template {
  const standard = standardTemplate(kind);
  if (!saved || saved.kind !== kind) return standard;
  const t: Template = { kind, sidebar: saved.sidebar, menus: saved.menus, pages: { ...standard.pages, ...saved.pages } };
  if (saved.css) t.css = saved.css;
  return t;
}

/**
 * Lays what a template says about the whole kind on an element (the page's root), as attributes the style sheet draws: the
 * sidebar's fold, and whether the pages widen to a tablet's width (a template with places for a tablet on any page).
 */
export function applyTemplate(el: HTMLElement, template: Template | null): void {
  const fold = template?.sidebar ?? "open";
  if (fold === "open") el.removeAttribute(SIDEBAR_FOLD_ATTRIBUTE);
  else el.setAttribute(SIDEBAR_FOLD_ATTRIBUTE, fold);
  if (hasPlacesFor(template, "tablet")) el.setAttribute(WIDE_ATTRIBUTE, "tablet");
  else el.removeAttribute(WIDE_ATTRIBUTE);
}
