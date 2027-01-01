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
  customer: [],
  till: [],
} as const satisfies Record<TemplateKind, readonly string[]>;
export type TemplatePage = (typeof TEMPLATE_PAGES)[TemplateKind][number];
export const ALL_PAGES: readonly TemplatePage[] = ["list", "form", "detail"];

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

export interface Arrangement extends Record<SlotName, BlockName[]> {
  /** Where this type of page puts the menus while the template's menus are free; null = the look's places. */
  menus: MenuPlaces | null;
  /** The regions' places per device width; a width left out (or the whole field) draws as the pages always did. */
  places?: Partial<Record<GridWidth, Places>>;
}
export interface Template {
  kind: TemplateKind;
  sidebar: SidebarFold;
  menus: MenuLock;
  pages: Partial<Record<TemplatePage, Arrangement>>;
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
          : arrangement(["content"]);
  }
  return { kind, sidebar: "open", menus: "locked", pages };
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

/** Whether any page of a template has places for a width (the tablet's widens the pages). */
export const hasPlacesFor = (template: Template | null | undefined, width: GridWidth): boolean =>
  !!template && Object.values(template.pages).some((a) => !!a?.places?.[width]);

/** Whether two places share a cell. */
export const overlaps = (a: Place, b: Place): boolean =>
  a.col < b.col + b.span && b.col < a.col + a.span && a.row < b.row + b.rows && b.row < a.row + a.rows;
const overlap = overlaps;

/**
 * Whether a region may take a place among the others of a width: inside the grid and on no other region's cells. The editor asks
 * it before a move or a resize and says why one is refused (`other` names the region in the way).
 */
export function placeFits(
  width: GridWidth,
  places: Places,
  slot: SlotName,
  place: Place,
): { ok: true } | { ok: false; other: SlotName | null } {
  if (!placeInside(width, place)) return { ok: false, other: null };
  for (const s of SLOTS) if (s !== slot && overlaps(place, places[s])) return { ok: false, other: s };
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
 * reads them under `.fc-arr`; the values are numbers and track sizes made here, never text from the file.
 */
export function placeProperties(
  width: GridWidth,
  places: Places,
): { container: Record<string, string>; regions: Record<SlotName, Record<string, string>> } {
  const last = Math.max(...SLOTS.map((s) => places[s].row + places[s].rows - 1));
  const tracks: string[] = [];
  for (let row = 1; row <= last; row += 1) {
    const body = places.body;
    tracks.push(row >= body.row && row < body.row + body.rows ? "minmax(0, 1fr)" : "auto");
  }
  const regions = {} as Record<SlotName, Record<string, string>>;
  for (const slot of SLOTS) {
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
export function layPlaces(
  container: HTMLElement | null,
  regions: Partial<Record<SlotName, HTMLElement | null>>,
  width: GridWidth,
  places: Places | null,
): void {
  const props = places ? placeProperties(width, places) : null;
  const lay = (target: HTMLElement | null | undefined, values: Record<string, string> | undefined, names: string[]) => {
    if (!target) return;
    for (const name of names) {
      const value = values?.[name];
      if (value) target.style.setProperty(name, value);
      else target.style.removeProperty(name);
    }
  };
  lay(container, props?.container, CONTAINER_PROPERTIES);
  for (const slot of SLOTS) lay(regions[slot], props?.regions[slot], REGION_PROPERTIES);
}

/** Whether a kind of screen has a template file (pages to arrange) yet. */
export const hasTemplatePages = (kind: TemplateKind): boolean => TEMPLATE_PAGES[kind].length > 0;

export const isTemplatePage = (kind: TemplateKind, v: string | undefined): v is TemplatePage =>
  (TEMPLATE_PAGES[kind] as readonly string[]).includes(v ?? "");

/** Something wrong with a template, as a key for the words on the screen; the server says the same in English. */
export interface TemplateProblem {
  page: TemplatePage;
  problem: "noContent" | "contentTwice" | "contentOutsideBody" | "twice" | "notAllowed" | "placeOutside" | "placesOverlap";
  block?: BlockName;
  slot?: SlotName;
  /** For a problem with the places: the device width, and the other region of an overlap. */
  width?: GridWidth;
  other?: SlotName;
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
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const out = {} as Places;
  for (const slot of SLOTS) {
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
    pages[page] = arranged;
  }
  return { kind, sidebar: pick(SIDEBAR_FOLDS, o.sidebar) ?? "open", menus: pick(MENU_LOCKS, o.menus) ?? "locked", pages };
}

/** The template a kind follows: the saved one, filled in with the standard arrangement for a page it does not name. */
export function templateFor(kind: TemplateKind, saved: Template | null | undefined): Template {
  const standard = standardTemplate(kind);
  if (!saved || saved.kind !== kind) return standard;
  return { kind, sidebar: saved.sidebar, menus: saved.menus, pages: { ...standard.pages, ...saved.pages } };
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
