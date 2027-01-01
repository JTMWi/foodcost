// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  Arranged,
  SIDEBAR_FOLD_ATTRIBUTE,
  applyLook,
  parseLook,
  liveTemplate,
  rememberTemplate,
  rememberTemplates,
  standardPlaces,
  standardTemplate,
  withPlaces,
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
/** Draws a page into the document (the page part's effect needs a real mount), and takes it out again. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}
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
        list: { filters: ["search"], body: ["content", "helpLine"], sidePanel: ["figuresStrip"], foot: ["actionRow"], menus: null },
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

  /* Regions on the coarse grid (fourth step): the four regions in one grid, the width's places as custom properties. */
  it("draws the regions on the grid of the width it is drawn at once a page has places, as properties and never a style attribute", () => {
    const standard = standardTemplate("backOffice");
    const list = withPlaces(
      { ...standard.pages.list!, filters: ["search"], body: ["content", "helpLine"], sidePanel: ["filterRow"] },
      "desk",
      {
        ...standardPlaces("desk"),
        sidePanel: { col: 1, span: 3, row: 2, rows: 1 },
        body: { col: 4, span: 9, row: 2, rows: 2 },
        foot: { col: 1, span: 12, row: 4, rows: 1 },
      },
    );
    rememberTemplates({ backOffice: { ...standard, pages: { ...standard.pages, list } } });
    // jsdom has no matchMedia: the page is a phone, which has no places here, so the regions stand under each other unplaced.
    const phone = page(pieces);
    expect(phone).toContain('<div class="fc-arr" data-width="phone">');
    expect(order(phone)).toEqual(["find", "rows", "help", "chips"]);
    expect(phone).toContain('<main class="fc-arr__region fc-body" data-region="body">');
    expect(phone).toContain('<footer class="fc-arr__region fc-arr__foot" data-region="foot"></footer>');
    expect(phone).not.toContain("style=");
    // A desk window (the screen's desk class around the page): the desk's places go on the container and the regions through the CSSOM.
    let wideWindow = true;
    const listeners = new Set<() => void>();
    const media = (q: string) => ({
      get matches() {
        return wideWindow && (q.includes("1100") || q.includes("700"));
      },
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    });
    Object.defineProperty(window, "matchMedia", { value: media, configurable: true, writable: true });
    const host = document.createElement("div");
    host.className = "fc-screen fc-screen--desk";
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <Arranged kind="backOffice" page="list" parts={pieces}>
          <ul id="rows" />
        </Arranged>,
      ),
    );
    const grid = host.querySelector<HTMLElement>(".fc-arr")!;
    expect(grid.dataset.width).toBe("desk");
    expect(grid.classList.contains("fc-arr--placed")).toBe(true);
    expect(grid.style.getPropertyValue("--fc-arr-cols")).toBe("12");
    expect(grid.style.getPropertyValue("--fc-arr-tracks")).toBe("auto minmax(0, 1fr) minmax(0, 1fr) auto");
    const panel = host.querySelector<HTMLElement>('[data-region="sidePanel"]')!;
    expect(panel.style.getPropertyValue("--fc-arr-col")).toBe("1");
    expect(panel.style.getPropertyValue("--fc-arr-span")).toBe("3");
    expect(host.querySelector<HTMLElement>('[data-region="body"]')!.style.getPropertyValue("--fc-arr-rows")).toBe("2");
    expect(host.querySelector("#chips")?.closest("[data-region]")?.getAttribute("data-region")).toBe("sidePanel");
    // The window narrowed to a width without places: the properties come off and the style sheet draws the old layout.
    wideWindow = false;
    act(() => {
      for (const l of listeners) l();
    });
    act(() =>
      root.render(
        <Arranged kind="backOffice" page="list" parts={[...pieces, { block: "actionRow", node: <div id="more" /> }]}>
          <ul id="rows" />
        </Arranged>,
      ),
    );
    expect(grid.dataset.width).toBe("phone");
    expect(grid.classList.contains("fc-arr--placed")).toBe(false);
    expect(grid.style.getPropertyValue("--fc-arr-cols")).toBe("");
    expect(panel.style.getPropertyValue("--fc-arr-col")).toBe("");
    act(() => root.unmount());
    host.remove();
    Reflect.deleteProperty(window, "matchMedia");
    rememberTemplates({});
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

  it("puts the page's own menu places on the root while it is on show, over the look's, and takes them off when it goes", () => {
    const root = document.documentElement;
    const look = parseLook({ theme: "ticket", menus: { tabMenu: "row", actionMenu: "top", sidebar: "left" } });
    applyLook(root, look, "light");
    expect(root.getAttribute("data-fc-tab-menu")).toBe("row");
    const standard = standardTemplate("staff");
    rememberTemplates({
      staff: {
        ...standard,
        menus: "free",
        pages: { ...standard.pages, list: { ...standard.pages.list!, menus: { tabMenu: "band", actionMenu: "bottom", sidebar: "left" } } },
      },
    });
    const { unmount } = render(
      <Arranged kind="staff" page="list">
        <ul />
      </Arranged>,
    );
    // The list page's places: the tab menu back in the band, the action menu at the bottom.
    expect(root.hasAttribute("data-fc-tab-menu")).toBe(false);
    expect(root.getAttribute("data-fc-action-menu")).toBe("bottom");
    // Laying the look on the root again keeps them.
    applyLook(root, look, "dark");
    expect(root.getAttribute("data-fc-action-menu")).toBe("bottom");
    unmount();
    expect(root.getAttribute("data-fc-tab-menu")).toBe("row");
    expect(root.hasAttribute("data-fc-action-menu")).toBe(false);
    // A form page says nothing of its own, so the look's places hold; with the menus locked the list page's places count for nothing.
    const form = render(
      <Arranged kind="staff" page="form">
        <ul />
      </Arranged>,
    );
    expect(root.getAttribute("data-fc-tab-menu")).toBe("row");
    form.unmount();
    rememberTemplate("staff", { ...liveTemplate("staff")!, menus: "locked" });
    const list = render(
      <Arranged kind="staff" page="list">
        <ul />
      </Arranged>,
    );
    expect(root.getAttribute("data-fc-tab-menu")).toBe("row");
    expect(root.hasAttribute("data-fc-action-menu")).toBe(false);
    list.unmount();
    rememberTemplates({});
    applyLook(root, null, "light");
    expect(root.hasAttribute("data-fc-tab-menu")).toBe(false);
  });
});
