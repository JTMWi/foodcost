import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  GRID_WIDTHS,
  SLOTS,
  placeProperties,
  type Arrangement,
  type BlockName,
  type GridWidth,
  type SlotName,
  type TemplateKind,
  type TemplatePage,
} from "./template";
import { showPage, useLiveTemplate, type PartName } from "./template-store";

/*
 * The real pages follow the business's template (ADR 0050, third step). A screen hands `Arranged` its pieces by the block's
 * name (the search box, the filter row, the figures, the help line, a second row of buttons) and its own content as children;
 * the part draws them in the slots and the order the live template of its kind says. Without a live template a page draws
 * its pieces in its own order in the body, as it always did; with one, a piece the template does not name is left out
 * (the maker took it off in the editor), and the content is always drawn. While the page is on show its own menu places (a
 * template whose menus are free) stand on the page's root.
 *
 * Regions on the coarse grid (fourth step): once a page's arrangement has places for any device width, its four regions are
 * the children of one grid (`.fc-arr`), which says which width it is drawn at (`data-width`: a desk inside a desk screen from
 * 1100 px, a tablet from 700 px, else a phone) and carries that width's places as custom properties set through the CSSOM,
 * never a style attribute; a width without places is drawn by the style sheet as the pages always were.
 */
export interface PagePart {
  block: PartName;
  node: ReactNode;
}

/** The viewport widths the grid follows, the same lines as the style sheet's (`.fc-screen--desk` from 1100 px). */
const DESK_FROM = "(min-width: 1100px)";
const TABLET_FROM = "(min-width: 700px)";

function widthNow(el: HTMLElement | null): GridWidth {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "phone";
  if (window.matchMedia(DESK_FROM).matches && el?.closest(".fc-screen--desk")) return "desk";
  return window.matchMedia(TABLET_FROM).matches ? "tablet" : "phone";
}

/** Which of the grid's widths the page is drawn at now, followed as the window changes. */
function useGridWidth(ref: { current: HTMLElement | null }): GridWidth {
  const [width, setWidth] = useState<GridWidth>("phone");
  useLayoutEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const lists = [window.matchMedia(DESK_FROM), window.matchMedia(TABLET_FROM)];
    const read = () => setWidth(widthNow(ref.current));
    read();
    for (const l of lists) l.addEventListener("change", read);
    return () => {
      for (const l of lists) l.removeEventListener("change", read);
    };
  }, [ref]);
  return width;
}

export function Arranged({
  kind,
  page,
  parts = [],
  children,
}: {
  kind: TemplateKind;
  page: TemplatePage;
  /** The page's pieces, in the order the page draws them when no template says otherwise. */
  parts?: PagePart[];
  children?: ReactNode;
}) {
  const template = useLiveTemplate(kind);
  useEffect(() => showPage(kind, page), [kind, page]);
  const arrangement: Arrangement | undefined = template?.pages[page];
  const block = (b: PartName, node: ReactNode) => (
    <div key={b} className="fc-arr__block" data-block={b}>
      {node}
    </div>
  );
  if (!arrangement) {
    return (
      <main className="fc-body">
        {parts.map((p) => block(p.block, p.node))}
        {children}
      </main>
    );
  }
  const have = new Map(parts.map((p) => [p.block, p.node] as const));
  const draw = (blocks: readonly BlockName[]): ReactNode[] =>
    blocks.flatMap((b) => {
      if (b === "content") return [<Fragment key="content">{children}</Fragment>];
      return have.has(b) ? [block(b, have.get(b))] : [];
    });
  const drawn: Record<SlotName, ReactNode[]> = {
    filters: draw(arrangement.filters),
    body: draw(arrangement.body),
    sidePanel: draw(arrangement.sidePanel),
    foot: draw(arrangement.foot),
  };
  if (GRID_WIDTHS.some((w) => arrangement.places?.[w])) return <Grid arrangement={arrangement} drawn={drawn} />;
  const { filters, body, sidePanel: panel, foot } = drawn;
  return (
    <>
      {filters.length > 0 ? <div className="fc-arr__filters">{filters}</div> : null}
      <div className={panel.length > 0 ? "fc-arr__main fc-arr__main--panel" : "fc-arr__main"}>
        <main className="fc-body">{body}</main>
        {panel.length > 0 ? <aside className="fc-arr__panel">{panel}</aside> : null}
      </div>
      {foot.length > 0 ? <footer className="fc-arr__foot">{foot}</footer> : null}
    </>
  );
}

const REGION_CLASS: Record<SlotName, string> = {
  filters: "fc-arr__region fc-arr__filters",
  body: "fc-arr__region fc-body",
  sidePanel: "fc-arr__region fc-arr__panel",
  foot: "fc-arr__region fc-arr__foot",
};

/** The four regions on the grid of the width the page is drawn at; a region with no blocks keeps its cell, empty. */
function Grid({ arrangement, drawn }: { arrangement: Arrangement; drawn: Record<SlotName, ReactNode[]> }) {
  const box = useRef<HTMLDivElement>(null);
  const regions = useRef<Partial<Record<SlotName, HTMLElement | null>>>({});
  const width = useGridWidth(box);
  const places = arrangement.places?.[width] ?? null;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const props = places ? placeProperties(width, places) : null;
    const lay = (target: HTMLElement | null | undefined, values: Record<string, string> | undefined, names: string[]) => {
      if (!target) return;
      for (const name of names) {
        const value = values?.[name];
        if (value) target.style.setProperty(name, value);
        else target.style.removeProperty(name);
      }
    };
    lay(el, props?.container, ["--fc-arr-cols", "--fc-arr-tracks"]);
    for (const slot of SLOTS)
      lay(regions.current[slot], props?.regions[slot], ["--fc-arr-col", "--fc-arr-span", "--fc-arr-row", "--fc-arr-rows"]);
  }, [width, places]);
  const hold = (slot: SlotName) => (el: HTMLElement | null) => {
    regions.current[slot] = el;
  };
  return (
    <div ref={box} className={places ? "fc-arr fc-arr--placed" : "fc-arr"} data-width={width}>
      <div ref={hold("filters")} className={REGION_CLASS.filters} data-region="filters">
        {drawn.filters}
      </div>
      <main ref={hold("body")} className={REGION_CLASS.body} data-region="body">
        {drawn.body}
      </main>
      <aside ref={hold("sidePanel")} className={REGION_CLASS.sidePanel} data-region="sidePanel">
        {drawn.sidePanel}
      </aside>
      <footer ref={hold("foot")} className={REGION_CLASS.foot} data-region="foot">
        {drawn.foot}
      </footer>
    </div>
  );
}
