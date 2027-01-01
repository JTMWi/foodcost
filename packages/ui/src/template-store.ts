import { useSyncExternalStore } from "react";
import { TEMPLATE_KINDS } from "./templates";
import {
  SIDEBAR_FOLD_ATTRIBUTE,
  applyTemplate,
  pageMenus,
  parseTemplate,
  type BlockName,
  type Template,
  type TemplateKind,
  type TemplatePage,
} from "./template";
import { setPageMenus } from "./look";

/*
 * The live templates, kept outside React so that an app remembers them before anything is drawn (the store of `Arranged`,
 * in a file of its own so that an app's first script carries the store and not the page part).
 * The real pages follow the business's template (ADR 0050, third step). A screen hands `Arranged` its pieces by the block's
 * name (the search box, the filter row, the figures, the help line, a second row of buttons) and its own content as children;
 * the part draws them in the slots and the order the live template of its kind says. Without a live template a page draws
 * its pieces in its own order in the body, as it always did; with one, a piece the template does not name is left out
 * (the maker took it off in the editor), and the content is always drawn.
 */

export type PartName = Exclude<BlockName, "content">;

/** The live templates as /me answers them (`activeCompany.templates`): one per kind, null where the standard one holds. */
export type LiveTemplates = Partial<Record<TemplateKind, Template | null>>;

let live: LiveTemplates = {};
/** The kind this app's own pages are, whose sheet goes on the page. */
let followed: TemplateKind | null = null;
let sheetLoader: Promise<{ applySheet: (css: string) => boolean }> | null = null;
/** The page on show (an `Arranged` that is drawn), whose own menu places go on the root. */
let shown: { kind: TemplateKind; page: TemplatePage } | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function tell(next: LiveTemplates, follows?: TemplateKind): void {
  const changed = JSON.stringify(next) !== JSON.stringify(live);
  live = next;
  // The sidebar's fold of the kind this app draws, on the page's root, so the shared styles see it before React draws.
  if (follows && typeof document !== "undefined") applyTemplate(document.documentElement, live[follows] ?? null);
  if (follows) followed = follows;
  placeMenus();
  applyTemplateSheet();
  if (changed) for (const l of listeners) l();
}

/**
 * Puts the followed kind's style sheet on the page, or takes it off (seventh step). The sheet code is fetched on first
 * need, so an app whose business has no sheet never loads it. Called again by the theme provider when the mode changes,
 * because the sheet is not shown in high contrast.
 */
export function applyTemplateSheet(): void {
  if (typeof document === "undefined") return;
  const css = (followed && live[followed]?.css) || "";
  if (!css && !sheetLoader) return;
  sheetLoader ??= import("./template-sheet");
  void sheetLoader.then((m) => m.applySheet((followed && live[followed]?.css) || ""));
}
function placeMenus(): void {
  if (typeof document === "undefined") return;
  setPageMenus(shown ? pageMenus(live[shown.kind], shown.page) : null);
}

/**
 * Tells the store which page is on show, so that its own menu places (a template whose menus are free) go on the page's root;
 * answers the call that takes them off again when the page goes. Called by `Arranged`.
 */
export function showPage(kind: TemplateKind, page: TemplatePage): () => void {
  shown = { kind, page };
  placeMenus();
  return () => {
    if (shown?.kind === kind && shown.page === page) shown = null;
    placeMenus();
  };
}

/**
 * Remembers what /me answered. `follows` is the kind this app's own pages are (the back office: `backOffice`; the phone,
 * Stock and shift apps: `staff`): that kind's sidebar fold is applied to the page.
 */
export function rememberTemplates(raw: unknown, follows?: TemplateKind): void {
  const next: LiveTemplates = {};
  if (raw && typeof raw === "object") {
    for (const k of TEMPLATE_KINDS) if (k in raw) next[k] = parseTemplate((raw as Record<string, unknown>)[k]);
  }
  tell(next, follows);
}

/** One kind changed on this page (the editor's "Use for the business", or back to the standard one). */
export function rememberTemplate(kind: TemplateKind, template: Template | null, follows?: TemplateKind): void {
  tell({ ...live, [kind]: template }, follows);
}

export const liveTemplate = (kind: TemplateKind): Template | null => live[kind] ?? null;

export function useLiveTemplate(kind: TemplateKind): Template | null {
  return useSyncExternalStore(
    subscribe,
    () => live[kind] ?? null,
    () => live[kind] ?? null,
  );
}

/** The fold attribute's name, for an app that reads it back (tests). */
export const SIDEBAR_FOLD = SIDEBAR_FOLD_ATTRIBUTE;
