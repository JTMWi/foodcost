// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Arranged,
  SIDEBAR_FOLD_ATTRIBUTE,
  liveTemplate,
  rememberTemplate,
  rememberTemplates,
  standardTemplate,
  type Template,
} from "../src/index";

/* The real pages follow the business's template (ADR 0050, third step): a page hands its pieces by name, the part places them. */
const page = (parts: Parameters<typeof Arranged>[0]["parts"]) =>
  renderToStaticMarkup(
    <Arranged kind="backOffice" page="list" parts={parts}>
      <ul id="rows" />
    </Arranged>,
  );
const pieces = [
  { block: "helpLine" as const, node: <p id="help" /> },
  { block: "filterRow" as const, node: <div id="chips" /> },
  { block: "search" as const, node: <input id="find" /> },
];
const order = (html: string) => [...html.matchAll(/id="(\w+)"/g)].map((m) => m[1]);

describe("a page arranged by the template", () => {
  it("draws its pieces in its own order in the body while the business has no template", () => {
    rememberTemplates({});
    const html = page(pieces);
    expect(order(html)).toEqual(["help", "chips", "find", "rows"]);
    expect(html).toContain('<main class="fc-body">');
    expect(html).not.toContain("fc-arr__filters");
  });

  it("puts each piece in the slot the live template says, and leaves out a piece the template took off", () => {
    const t: Template = {
      ...standardTemplate("backOffice"),
      pages: {
        ...standardTemplate("backOffice").pages,
        list: { filters: ["search"], body: ["content", "helpLine"], sidePanel: ["figuresStrip"], foot: ["actionRow"] },
      },
    };
    rememberTemplates({ backOffice: t, staff: null });
    expect(liveTemplate("backOffice")).toEqual(t);
    const html = page(pieces);
    // The search box under the action menu, the content first in the body, then the help line; the filter row is gone;
    // the side panel and the foot name pieces this page does not have, so they are not drawn.
    expect(order(html)).toEqual(["find", "rows", "help"]);
    expect(html).toContain('<div class="fc-arr__filters">');
    expect(html).not.toContain("chips");
    expect(html).not.toContain("fc-arr__panel");
    expect(html).not.toContain("fc-arr__foot");
    // A piece the page has for the side panel is drawn beside the body.
    const withFigures = page([...pieces, { block: "figuresStrip", node: <div id="figures" /> }]);
    expect(withFigures).toContain('class="fc-arr__main fc-arr__main--panel"');
    expect(withFigures).toContain('<aside class="fc-arr__panel">');
    expect(order(withFigures)).toEqual(["find", "rows", "help", "figures"]);
  });

  it("lays the sidebar's fold of the kind an app draws on the page, and takes it off with the standard template", () => {
    const folded: Template = { ...standardTemplate("backOffice"), sidebar: "folded" };
    rememberTemplates({ backOffice: folded }, "backOffice");
    expect(document.documentElement.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe("folded");
    // The staff template's fold does not reach the back office's page.
    rememberTemplate("staff", { ...standardTemplate("staff"), sidebar: "auto" }, "backOffice");
    expect(document.documentElement.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe("folded");
    rememberTemplate("backOffice", null, "backOffice");
    expect(document.documentElement.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBeNull();
    rememberTemplates({});
  });
});
