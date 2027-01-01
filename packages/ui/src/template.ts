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

export interface Arrangement extends Record<SlotName, BlockName[]> {
  /** Where this type of page puts the menus while the template's menus are free; null = the look's places. */
  menus: MenuPlaces | null;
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

/** Whether a kind of screen has a template file (pages to arrange) yet. */
export const hasTemplatePages = (kind: TemplateKind): boolean => TEMPLATE_PAGES[kind].length > 0;

export const isTemplatePage = (kind: TemplateKind, v: string | undefined): v is TemplatePage =>
  (TEMPLATE_PAGES[kind] as readonly string[]).includes(v ?? "");

/** Something wrong with a template, as a key for the words on the screen; the server says the same in English. */
export interface TemplateProblem {
  page: TemplatePage;
  problem: "noContent" | "contentTwice" | "contentOutsideBody" | "twice" | "notAllowed";
  block?: BlockName;
  slot?: SlotName;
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
    pages[page] = a;
  }
  return { kind, sidebar: pick(SIDEBAR_FOLDS, o.sidebar) ?? "open", menus: pick(MENU_LOCKS, o.menus) ?? "locked", pages };
}

/** The template a kind follows: the saved one, filled in with the standard arrangement for a page it does not name. */
export function templateFor(kind: TemplateKind, saved: Template | null | undefined): Template {
  const standard = standardTemplate(kind);
  if (!saved || saved.kind !== kind) return standard;
  return { kind, sidebar: saved.sidebar, menus: saved.menus, pages: { ...standard.pages, ...saved.pages } };
}

/** Lays what a template says about the whole kind on an element (the page's root): today the sidebar's fold, as an attribute the style sheet draws. */
export function applyTemplate(el: HTMLElement, template: Template | null): void {
  const fold = template?.sidebar ?? "open";
  if (fold === "open") el.removeAttribute(SIDEBAR_FOLD_ATTRIBUTE);
  else el.setAttribute(SIDEBAR_FOLD_ATTRIBUTE, fold);
}
