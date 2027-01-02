import { InputError, type CompanyScope } from "@foodcost/db";
import { CSS_MAX, checkCss, describeCssProblem } from "@foodcost/template-css";
import { ACTION_MENU_PLACES, SIDEBAR_PLACES, TAB_MENU_PLACES, type MenuPlaces } from "./look.ts";

/**
 * The template a kind of screen follows (plan "Framework for making templates", second step): for each type of page, which blocks
 * stand in which slot, and how the sidebar folds at a desk. Kept in company_settings as `ui.template.<kind>` (JSON) for the live
 * one and `ui.templates` for the library of templates kept under a name; both in the backup file. A template is settings only:
 * names from the lists here, never pixels, style text or script. The look (colours, font, where the menus stand) is `look.ts`.
 *
 * The lists must match the shared design package (`packages/ui/src/template.ts`); a server test keeps them in step.
 */
export const TEMPLATE_KINDS = ["backOffice", "staff", "customer", "till"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
/** The types of page a kind has; a kind with none has no template file yet and is refused. */
export const TEMPLATE_PAGES: Record<TemplateKind, readonly string[]> = {
  backOffice: ["list", "form", "detail"],
  staff: ["list", "form", "detail"],
  customer: ["board"],
  till: ["order"],
};
export const TEMPLATE_SLOTS = ["filters", "body", "sidePanel", "foot"] as const;
/**
 * The till's order screen (sixth step) has no blocks: its regions are the product grid, the ticket and the pay buttons, and a
 * template says only where each stands per width (`TemplateArrangement.regions`), sent to the till hub as `TillLayout.regions`.
 * Each keeps a minimum size (`TILL_MIN`, in cells), so a template can never hide the total or the payment.
 */
export const TILL_REGIONS = ["products", "ticket", "pay"] as const;
export type TillRegion = (typeof TILL_REGIONS)[number];
export const TILL_MIN: Record<GridWidth, Record<TillRegion, { span: number; rows: number }>> = {
  phone: { products: { span: 1, rows: 1 }, ticket: { span: 1, rows: 1 }, pay: { span: 1, rows: 1 } },
  tablet: { products: { span: 3, rows: 2 }, ticket: { span: 2, rows: 2 }, pay: { span: 2, rows: 1 } },
  desk: { products: { span: 4, rows: 2 }, ticket: { span: 3, rows: 2 }, pay: { span: 2, rows: 1 } },
};
export type TillPlaces = Record<TillRegion, TemplatePlace>;
/**
 * The wait time screen (eighth step) has no blocks either: its regions are its three columns, and a template says where each
 * stands per width (`TemplateArrangement.columns`). None may shrink under its minimum (`BOARD_MIN`), so whose turn it is stays on show.
 */
export const BOARD_REGIONS = ["received", "preparing", "ready"] as const;
export type BoardRegion = (typeof BOARD_REGIONS)[number];
export const BOARD_MIN: Record<GridWidth, Record<BoardRegion, { span: number; rows: number }>> = {
  phone: { received: { span: 1, rows: 1 }, preparing: { span: 1, rows: 1 }, ready: { span: 1, rows: 1 } },
  tablet: { received: { span: 2, rows: 2 }, preparing: { span: 2, rows: 2 }, ready: { span: 2, rows: 2 } },
  desk: { received: { span: 3, rows: 2 }, preparing: { span: 3, rows: 2 }, ready: { span: 3, rows: 2 } },
};
export type BoardPlaces = Record<BoardRegion, TemplatePlace>;
export const TEMPLATE_BLOCKS = ["content", "search", "filterRow", "figuresStrip", "helpLine", "actionRow"] as const;
export type TemplateSlot = (typeof TEMPLATE_SLOTS)[number];
export type TemplateBlock = (typeof TEMPLATE_BLOCKS)[number];
export const TEMPLATE_BLOCK_SLOTS: Record<TemplateBlock, readonly TemplateSlot[]> = {
  content: ["body"],
  search: ["filters", "body", "sidePanel"],
  filterRow: ["filters", "body", "sidePanel"],
  figuresStrip: ["body", "sidePanel"],
  helpLine: ["filters", "body", "sidePanel", "foot"],
  actionRow: ["filters", "body", "foot"],
};
export const SIDEBAR_FOLDS = ["open", "folded", "auto"] as const;
export type SidebarFold = (typeof SIDEBAR_FOLDS)[number];
/** The menus the same on every page (the look's places), or each type of page with its own (`Arrangement.menus`). */
export const MENU_LOCKS = ["locked", "free"] as const;
export type MenuLock = (typeof MENU_LOCKS)[number];

/**
 * The regions of a page on the coarse grid (fourth step): per device width a place in whole cells for each of the four slots,
 * `GRID_COLUMNS[width]` columns by `GRID_ROWS` rows, counted from 1; no two may overlap. A width without places draws as always.
 */
export const GRID_WIDTHS = ["phone", "tablet", "desk"] as const;
export type GridWidth = (typeof GRID_WIDTHS)[number];
export const GRID_COLUMNS: Record<GridWidth, number> = { phone: 1, tablet: 8, desk: 12 };
export const GRID_ROWS = 6;
export interface TemplatePlace {
  col: number;
  span: number;
  row: number;
  rows: number;
}
export type TemplatePlaces = Record<TemplateSlot, TemplatePlace>;

export const TEMPLATES_SETTING = "ui.templates";
export const templateSetting = (kind: TemplateKind): string => `ui.template.${kind}`;
/** Every setting a template lives in, for the backup's allow list. */
export const TEMPLATE_SETTINGS = [TEMPLATES_SETTING, ...TEMPLATE_KINDS.map(templateSetting)];
export const TEMPLATES_MAX = 20;
export const TEMPLATE_NAME_MAX = 40;

export interface TemplateArrangement extends Record<TemplateSlot, TemplateBlock[]> {
  /** Where this type of page puts the menus while the template's menus are free; null = the look's places. */
  menus: MenuPlaces | null;
  /** The regions' places per device width; a width left out draws as the pages always did. */
  places?: Partial<Record<GridWidth, TemplatePlaces>>;
  /** The till's order screen only: where its three regions stand per width; a width left out draws as the till's preset does. */
  regions?: Partial<Record<GridWidth, TillPlaces>>;
  /** The wait time screen only: where its three columns stand per width; a width left out draws as the screen always did. */
  columns?: Partial<Record<GridWidth, BoardPlaces>>;
}
export interface Template {
  kind: TemplateKind;
  sidebar: SidebarFold;
  menus: MenuLock;
  pages: Record<string, TemplateArrangement>;
  /** The template's checked style sheet (seventh step), left out when it has none. */
  css?: string;
}
export interface SavedTemplate extends Template {
  id: string;
  name: string;
  updatedAt: number;
}

const PAGE_WORDS: Record<string, string> = {
  list: "list page",
  form: "form page",
  detail: "detail page",
  order: "order screen",
  board: "wait time screen",
};
const BLOCK_WORDS: Record<TemplateBlock, string> = {
  content: "the page's own content",
  search: "the search box",
  filterRow: "the filter row",
  figuresStrip: "the figures",
  helpLine: "the help line",
  actionRow: "the second row of buttons",
};
const SLOT_WORDS: Record<TemplateSlot, string> = {
  filters: "the row under the action menu",
  body: "the page body",
  sidePanel: "the side panel",
  foot: "the foot",
};
const REGION_WORDS: Record<TillRegion | BoardRegion, string> = {
  products: "the product grid",
  ticket: "the ticket",
  pay: "the pay buttons",
  received: "the received column",
  preparing: "the being prepared column",
  ready: "the ready for pickup column",
};

/** What someone sent as a template, checked; throws `InputError` with the field that is wrong. */
export function cleanTemplate(input: unknown): Template {
  if (!input || typeof input !== "object") throw new InputError("Send the template as an object.", "kind");
  const o = input as Record<string, unknown>;
  const kind = typeof o.kind === "string" && (TEMPLATE_KINDS as readonly string[]).includes(o.kind) ? (o.kind as TemplateKind) : null;
  if (!kind) throw new InputError("Choose a kind of screen from the list.", "kind");
  if (TEMPLATE_PAGES[kind].length === 0) throw new InputError("The editor for this kind of screen is not built yet.", "kind");
  const sidebar =
    o.sidebar == null || o.sidebar === ""
      ? "open"
      : (SIDEBAR_FOLDS as readonly string[]).includes(o.sidebar as string)
        ? (o.sidebar as SidebarFold)
        : null;
  if (!sidebar) throw new InputError("Choose how the sidebar folds from the list.", "sidebar");
  const lock =
    o.menus == null || o.menus === ""
      ? "locked"
      : (MENU_LOCKS as readonly string[]).includes(o.menus as string)
        ? (o.menus as MenuLock)
        : null;
  if (!lock) throw new InputError("Say whether the menus are locked or free, from the list.", "menus");
  if (!o.pages || typeof o.pages !== "object") throw new InputError("Send the pages of the template as an object.", "pages");
  const pagesIn = o.pages as Record<string, unknown>;
  const pages: Record<string, TemplateArrangement> = {};
  for (const page of TEMPLATE_PAGES[kind]) {
    const p = pagesIn[page];
    const field = `pages.${page}`;
    if (!p || typeof p !== "object") throw new InputError(`The ${PAGE_WORDS[page]} is missing from the template.`, field);
    const slots = p as Record<string, unknown>;
    const a: TemplateArrangement = { filters: [], body: [], sidePanel: [], foot: [], menus: pageMenusOf(slots.menus, page, field) };
    if (page === "board") {
      // The wait time screen: no blocks in any slot, only the places of its three columns.
      for (const slot of TEMPLATE_SLOTS) {
        if (Array.isArray(slots[slot]) && (slots[slot] as unknown[]).length > 0)
          throw new InputError("The wait time screen has no blocks: only its columns move.", field);
      }
      const columns = regionsOf(slots.columns, page, field, BOARD_REGIONS, BOARD_MIN);
      pages[page] = columns ? { ...a, columns } : a;
      continue;
    }
    if (page === "order") {
      // The till's order screen: no blocks in any slot, only the places of its three regions.
      for (const slot of TEMPLATE_SLOTS) {
        if (Array.isArray(slots[slot]) && (slots[slot] as unknown[]).length > 0)
          throw new InputError("The till's order screen has no blocks: only its regions move.", field);
      }
      const regions = regionsOf(slots.regions, page, field, TILL_REGIONS, TILL_MIN);
      pages[page] = regions ? { ...a, regions } : a;
      continue;
    }
    const seen = new Set<TemplateBlock>();
    let content = 0;
    for (const slot of TEMPLATE_SLOTS) {
      const list = slots[slot] == null ? [] : slots[slot];
      if (!Array.isArray(list)) throw new InputError(`Send the blocks of ${SLOT_WORDS[slot]} as a list.`, field);
      for (const raw of list) {
        const block = typeof raw === "string" && (TEMPLATE_BLOCKS as readonly string[]).includes(raw) ? (raw as TemplateBlock) : null;
        if (!block) throw new InputError(`A block on the ${PAGE_WORDS[page]} is not one the editor knows.`, field);
        if (!TEMPLATE_BLOCK_SLOTS[block].includes(slot)) {
          throw new InputError(`On the ${PAGE_WORDS[page]}, ${BLOCK_WORDS[block]} cannot stand in ${SLOT_WORDS[slot]}.`, field);
        }
        if (block === "content") content += 1;
        else if (seen.has(block)) throw new InputError(`On the ${PAGE_WORDS[page]}, ${BLOCK_WORDS[block]} is there twice.`, field);
        seen.add(block);
        a[slot].push(block);
      }
    }
    if (content !== 1) throw new InputError(`The ${PAGE_WORDS[page]} needs its own content in the page body, once.`, field);
    const places = placesOf(slots.places, page, field);
    pages[page] = places ? { ...a, places } : a;
  }
  const css = cssOf(o.css, kind);
  return css ? { kind, sidebar, menus: lock, pages, css } : { kind, sidebar, menus: lock, pages };
}

/** The style sheet of a template: text that keeps every rule of `@foodcost/template-css`, or nothing. Not for the till. */
function cssOf(v: unknown, kind: TemplateKind): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw new InputError("Send the style sheet as text.", "css");
  if (kind === "till") throw new InputError("The till's template has no style sheet: the till draws its own look.", "css");
  if (v.length > CSS_MAX) throw new InputError(`Keep the style sheet under ${CSS_MAX} characters.`, "css");
  const problems = checkCss(v);
  if (problems.length > 0) throw new InputError(describeCssProblem(problems[0]!), "css");
  return v;
}

const oneOf = <T extends string>(list: readonly T[], v: unknown, what: string, page: string, field: string): T => {
  if (typeof v === "string" && (list as readonly string[]).includes(v)) return v as T;
  throw new InputError(`Choose ${what} from the list for the ${PAGE_WORDS[page]}.`, field);
};
/** A page's own places for the menus: every menu a known place, or null (the look's places). */
function pageMenusOf(v: unknown, page: string, field: string): MenuPlaces | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError(`Send the places of the menus on the ${PAGE_WORDS[page]} as an object.`, field);
  const o = v as Record<string, unknown>;
  return {
    tabMenu: oneOf(TAB_MENU_PLACES, o.tabMenu ?? "band", "a place for the tab menu", page, field),
    actionMenu: oneOf(ACTION_MENU_PLACES, o.actionMenu ?? "top", "a place for the action menu", page, field),
    sidebar: oneOf(SIDEBAR_PLACES, o.sidebar ?? "left", "a place for the sidebar", page, field),
  };
}

const WIDTH_WORDS: Record<GridWidth, string> = { phone: "a phone", tablet: "a tablet", desk: "a desk" };
const wholeFrom1 = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
/** A page's places per width: each width named has a whole-number place inside the grid for every region, and no two overlap. */
function placesOf(v: unknown, page: string, field: string): Partial<Record<GridWidth, TemplatePlaces>> | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError(`Send the places of the regions on the ${PAGE_WORDS[page]} as an object.`, field);
  const o = v as Record<string, unknown>;
  const out: Partial<Record<GridWidth, TemplatePlaces>> = {};
  for (const width of GRID_WIDTHS) {
    const raw = o[width];
    if (raw == null) continue;
    const cols = GRID_COLUMNS[width];
    if (typeof raw !== "object")
      throw new InputError(`Send the places on ${WIDTH_WORDS[width]} for the ${PAGE_WORDS[page]} as an object.`, field);
    const byRegion = raw as Record<string, unknown>;
    const places = {} as TemplatePlaces;
    for (const slot of TEMPLATE_SLOTS) {
      const p = byRegion[slot];
      const place = p && typeof p === "object" ? (p as Record<string, unknown>) : null;
      const col = place?.col;
      const span = place?.span;
      const row = place?.row;
      const rows = place?.rows;
      if (
        !wholeFrom1(col) ||
        !wholeFrom1(span) ||
        !wholeFrom1(row) ||
        !wholeFrom1(rows) ||
        col + span - 1 > cols ||
        row + rows - 1 > GRID_ROWS
      ) {
        throw new InputError(
          `On ${WIDTH_WORDS[width]}, ${SLOT_WORDS[slot]} of the ${PAGE_WORDS[page]} needs a place in whole cells inside the grid (${cols === 1 ? "1 column" : `${cols} columns`}, ${GRID_ROWS} rows).`,
          field,
        );
      }
      places[slot] = { col, span, row, rows };
    }
    for (let i = 0; i < TEMPLATE_SLOTS.length; i += 1) {
      for (let j = i + 1; j < TEMPLATE_SLOTS.length; j += 1) {
        const a = places[TEMPLATE_SLOTS[i]!];
        const b = places[TEMPLATE_SLOTS[j]!];
        if (a.col < b.col + b.span && b.col < a.col + a.span && a.row < b.row + b.rows && b.row < a.row + a.rows) {
          throw new InputError(
            `On ${WIDTH_WORDS[width]}, ${SLOT_WORDS[TEMPLATE_SLOTS[i]!]} and ${SLOT_WORDS[TEMPLATE_SLOTS[j]!]} of the ${PAGE_WORDS[page]} overlap.`,
            field,
          );
        }
      }
    }
    out[width] = places;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** The regions of a page with no blocks (the till's three, the wait time screen's three columns) per width: every width named has a whole-number place inside the grid for each, not under its minimum size, and no two overlap. */
function regionsOf<R extends TillRegion | BoardRegion>(
  v: unknown,
  page: string,
  field: string,
  names: readonly R[],
  minima: Record<GridWidth, Record<R, { span: number; rows: number }>>,
): Partial<Record<GridWidth, Record<R, TemplatePlace>>> | null {
  if (v == null) return null;
  if (typeof v !== "object") throw new InputError(`Send the places of the regions on the ${PAGE_WORDS[page]} as an object.`, field);
  const o = v as Record<string, unknown>;
  const out: Partial<Record<GridWidth, Record<R, TemplatePlace>>> = {};
  for (const width of GRID_WIDTHS) {
    const raw = o[width];
    if (raw == null) continue;
    const cols = GRID_COLUMNS[width];
    if (typeof raw !== "object")
      throw new InputError(`Send the places on ${WIDTH_WORDS[width]} for the ${PAGE_WORDS[page]} as an object.`, field);
    const byRegion = raw as Record<string, unknown>;
    const places = {} as Record<R, TemplatePlace>;
    for (const region of names) {
      const p = byRegion[region];
      const place = p && typeof p === "object" ? (p as Record<string, unknown>) : null;
      const col = place?.col;
      const span = place?.span;
      const row = place?.row;
      const rows = place?.rows;
      if (
        !wholeFrom1(col) ||
        !wholeFrom1(span) ||
        !wholeFrom1(row) ||
        !wholeFrom1(rows) ||
        col + span - 1 > cols ||
        row + rows - 1 > GRID_ROWS
      ) {
        throw new InputError(
          `On ${WIDTH_WORDS[width]}, ${REGION_WORDS[region]} of the ${PAGE_WORDS[page]} needs a place in whole cells inside the grid (${cols === 1 ? "1 column" : `${cols} columns`}, ${GRID_ROWS} rows).`,
          field,
        );
      }
      const min = minima[width][region];
      if (span < min.span || rows < min.rows) {
        throw new InputError(
          `On ${WIDTH_WORDS[width]}, ${REGION_WORDS[region]} of the ${PAGE_WORDS[page]} needs at least ${min.span === 1 ? "1 column" : `${min.span} columns`} and ${min.rows === 1 ? "1 row" : `${min.rows} rows`}.`,
          field,
        );
      }
      places[region] = { col, span, row, rows };
    }
    for (let i = 0; i < names.length; i += 1) {
      for (let j = i + 1; j < names.length; j += 1) {
        const a = places[names[i]!];
        const b = places[names[j]!];
        if (a.col < b.col + b.span && b.col < a.col + a.span && a.row < b.row + b.rows && b.row < a.row + a.rows) {
          throw new InputError(
            `On ${WIDTH_WORDS[width]}, ${REGION_WORDS[names[i]!]} and ${REGION_WORDS[names[j]!]} of the ${PAGE_WORDS[page]} overlap.`,
            field,
          );
        }
      }
    }
    out[width] = places;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** The template a kind follows, or null while it follows the standard one. A saved value that no longer passes the check is treated as none. */
export async function getTemplate(scope: CompanyScope, kind: TemplateKind): Promise<Template | null> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", templateSetting(kind)).executeTakeFirst();
  if (!row?.value) return null;
  try {
    return cleanTemplate(JSON.parse(row.value));
  } catch {
    return null;
  }
}

/** Saves the template a kind follows; `null` goes back to the standard arrangement. */
export async function setTemplate(scope: CompanyScope, kind: TemplateKind, template: Template | null, now = Date.now()): Promise<void> {
  const key = templateSetting(kind);
  if (!template) {
    await scope.deleteFrom("company_settings").where("key", "=", key).execute();
    return;
  }
  if (template.kind !== kind) throw new InputError("The template is for another kind of screen.", "kind");
  const value = JSON.stringify({ v: 1, ...template });
  await scope
    .insertInto("company_settings", { key, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

/** A name for a saved template: 1 to `TEMPLATE_NAME_MAX` characters once trimmed. */
export function cleanTemplateName(v: unknown): string {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!name) throw new InputError("Give the template a name.", "name");
  if (name.length > TEMPLATE_NAME_MAX) throw new InputError(`Keep the name under ${TEMPLATE_NAME_MAX} characters.`, "name");
  return name;
}

function savedOf(raw: unknown): SavedTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || typeof o.name !== "string") return null;
  try {
    return { ...cleanTemplate(o), id: o.id, name: cleanTemplateName(o.name), updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0 };
  } catch {
    return null;
  }
}

/** The templates the business keeps under a name, in the order they were made. One that no longer passes the check is left out. */
export async function listSavedTemplates(scope: CompanyScope): Promise<SavedTemplate[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", TEMPLATES_SETTING).executeTakeFirst();
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value) as { templates?: unknown };
    const list = Array.isArray(parsed?.templates) ? parsed.templates : [];
    return list.map(savedOf).filter((t): t is SavedTemplate => t !== null);
  } catch {
    return [];
  }
}

async function writeSaved(scope: CompanyScope, templates: SavedTemplate[], now: number): Promise<void> {
  const value = JSON.stringify({ v: 1, templates });
  await scope
    .insertInto("company_settings", { key: TEMPLATES_SETTING, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

/**
 * Keeps a template under a name: a new one (no `id`) or a changed one. Names are unique in the business, capitals or not; at most
 * `TEMPLATES_MAX`. The template goes through `cleanTemplate`, so a saved one has passed the check like the live one.
 */
export async function saveSavedTemplate(
  scope: CompanyScope,
  input: { id?: string | null; name: unknown; template: unknown },
  now = Date.now(),
): Promise<SavedTemplate> {
  const name = cleanTemplateName(input.name);
  const template = cleanTemplate(input.template);
  const all = await listSavedTemplates(scope);
  const id = typeof input.id === "string" && input.id ? input.id : null;
  const at = id ? all.findIndex((t) => t.id === id) : -1;
  if (id && at < 0) throw new InputError("That saved template is gone.", "id");
  if (all.some((t, i) => i !== at && t.name.toLowerCase() === name.toLowerCase())) {
    throw new InputError("Another saved template has that name. Choose another.", "name");
  }
  if (at < 0 && all.length >= TEMPLATES_MAX)
    throw new InputError(`A business keeps at most ${TEMPLATES_MAX} templates. Delete one first.`, "name");
  const saved: SavedTemplate = { ...template, id: id ?? crypto.randomUUID(), name, updatedAt: now };
  await writeSaved(scope, at < 0 ? [...all, saved] : all.map((t, i) => (i === at ? saved : t)), now);
  return saved;
}

/** Forgets a saved template; the live one is untouched. One that is already gone is no error. */
export async function removeSavedTemplate(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const all = await listSavedTemplates(scope);
  if (!all.some((t) => t.id === id)) return;
  await writeSaved(
    scope,
    all.filter((t) => t.id !== id),
    now,
  );
}
