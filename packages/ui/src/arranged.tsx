import { Fragment, useEffect, type ReactNode } from "react";
import type { Arrangement, BlockName, TemplateKind, TemplatePage } from "./template";
import { showPage, useLiveTemplate, type PartName } from "./template-store";

/*
 * The real pages follow the business's template (ADR 0050, third step). A screen hands `Arranged` its pieces by the block's
 * name (the search box, the filter row, the figures, the help line, a second row of buttons) and its own content as children;
 * the part draws them in the slots and the order the live template of its kind says. Without a live template a page draws
 * its pieces in its own order in the body, as it always did; with one, a piece the template does not name is left out
 * (the maker took it off in the editor), and the content is always drawn. While the page is on show its own menu places (a
 * template whose menus are free) stand on the page's root.
 */
export interface PagePart {
  block: PartName;
  node: ReactNode;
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
  const filters = draw(arrangement.filters);
  const body = draw(arrangement.body);
  const panel = draw(arrangement.sidePanel);
  const foot = draw(arrangement.foot);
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
