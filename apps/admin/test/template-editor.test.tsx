import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { TemplateEditor } from "../src/screens/TemplateEditor.tsx";
import { fakeServer } from "./server.ts";

/* The template editor (plan "Framework for making templates", second step): a page drawn from the data, moved by the inserter, the outline and the grips. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-fc-sidebar-fold");
});

const standardPages = {
  list: { filters: [], body: ["search", "filterRow", "content"], sidePanel: [], foot: [], menus: null },
  form: { filters: [], body: ["content"], sidePanel: [], foot: [], menus: null },
  detail: { filters: [], body: ["figuresStrip", "content"], sidePanel: [], foot: [], menus: null },
};
const rail = { id: "t-rail", name: "Rail", updatedAt: 2, kind: "backOffice", sidebar: "folded", pages: standardPages };

const show = (id: string, page?: string, templates: object[] = [rail], live: unknown = null) => {
  const go = vi.fn();
  const server = fakeServer({
    "GET /kitchen/templates": { body: { templates } },
    "GET /kitchen/look": { body: { look: null } },
    "GET /kitchen/template": { body: { template: live } },
    "POST /kitchen/templates": (call) => ({ status: 201, body: { template: { ...(call.body as object), id: "new-1", updatedAt: 9 } } }),
    "PUT /kitchen/templates/t-rail": (call) => ({ body: { template: { ...(call.body as object), id: "t-rail", updatedAt: 9 } } }),
    "PUT /kitchen/template": (call) => ({ body: { template: call.body } }),
    "DELETE /kitchen/template": { body: { template: null } },
  });
  render(
    <AppearanceProvider>
      <TemplateEditor id={id} page={page} go={go} />
    </AppearanceProvider>,
  );
  return { server, go };
};
const preview = () => screen.getByRole("group", { name: "Preview" });
const outline = () => screen.getByRole("region", { name: "On this page" });

describe("the template editor", () => {
  it("opens the standard back office template on the list page at desk width and adds a block from the inserter", async () => {
    show("standard-backOffice");
    await screen.findByText("Standard template");
    expect(screen.getByText(/This is the standard arrangement/)).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Page" }))
        .getByRole("button", { name: "List" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      within(screen.getByRole("group", { name: "Seen on" }))
        .getByRole("button", { name: "Desk" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(preview().querySelector(".bo-sample--desk")).not.toBeNull();
    // The list page has the search box, the filter row and its rows in the body, with a grip each.
    expect(
      within(outline())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining("Search box"),
      expect.stringContaining("Filter row"),
      expect.stringContaining("The page's own content"),
    ]);
    expect(
      within(preview())
        .getAllByRole("button", { name: /^Move (?!the region )/ })
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Move Search box", "Move Filter row", "Move The page's own content"]);
    // The inserter adds a help line to the body, before the content, and the picture shows it.
    fireEvent.click(screen.getByRole("button", { name: "Add Help line" }));
    expect(
      within(outline())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining("Search box"),
      expect.stringContaining("Filter row"),
      expect.stringContaining("Help line"),
      expect.stringContaining("The page's own content"),
    ]);
    expect(within(preview()).getByText("Prices are per pack as bought. Tap a row to change it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Help line" })).toBeNull();
    expect(screen.getByText("Changed and not saved yet.")).toBeTruthy();
    // Undo takes it off again.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(within(preview()).queryByText("Prices are per pack as bought. Tap a row to change it.")).toBeNull();
  });

  it("moves a block to another slot by pick-up and the slot's button, orders with the arrows, and refuses to take the content off", async () => {
    show("standard-backOffice");
    await screen.findByText("Standard template");
    // Picked up, every slot it may go to offers a button; the body it is in does not.
    fireEvent.click(within(preview()).getByRole("button", { name: "Move Search box" }));
    expect(screen.getByRole("status").textContent).toBe("Search box is picked up: choose where it goes, or press Escape.");
    const puts = within(preview()).getAllByRole("button", { name: "Put it here" });
    expect(puts.map((b) => b.closest("[data-block-slot]")?.getAttribute("data-block-slot"))).toEqual(["filters", "sidePanel"]);
    expect(within(preview()).getByText("Search box cannot stand here").closest("[data-block-slot]")?.getAttribute("data-block-slot")).toBe(
      "foot",
    );
    fireEvent.click(puts[0]!);
    expect(screen.getByRole("status").textContent).toBe("");
    const slots = within(outline())
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(slots).toEqual(["Under the action menu", "Page body", "Side panel", "Foot"]);
    expect(
      within(outline())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining("Search box"),
      expect.stringContaining("Filter row"),
      expect.stringContaining("The page's own content"),
    ]);
    expect(within(preview()).getByText("Search").closest("[data-block-slot]")?.getAttribute("data-block-slot")).toBe("filters");
    // The arrows change the order inside a slot; the content has no "take off" button.
    fireEvent.click(within(outline()).getByRole("button", { name: "Move The page's own content up" }));
    expect(
      within(outline())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining("Search box"),
      expect.stringContaining("The page's own content"),
      expect.stringContaining("Filter row"),
    ]);
    expect(within(outline()).queryByRole("button", { name: "Take The page's own content off the page" })).toBeNull();
    fireEvent.click(within(outline()).getByRole("button", { name: "Take Filter row off the page" }));
    expect(screen.getByText("Everything in order.")).toBeTruthy();
    // Escape puts a picked-up block down where it was.
    fireEvent.click(within(preview()).getByRole("button", { name: "Move Search box" }));
    fireEvent.keyDown(screen.getByRole("status"), { key: "Escape" });
    expect(within(preview()).queryByRole("button", { name: "Put it here" })).toBeNull();
  });

  it("saves the standard template as a copy under a name and opens it, and saves a saved one in place and for the business", async () => {
    const first = show("standard-backOffice");
    await screen.findByText("Standard template");
    fireEvent.click(screen.getByRole("button", { name: "Add Help line" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Helpful" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Sidebar at a desk" })).getByRole("button", { name: "Folded to a rail" }));
    expect(preview().querySelector(".bo-sample")?.getAttribute("data-fc-sidebar-fold")).toBe("folded");
    fireEvent.click(screen.getAllByRole("button", { name: "Save as a copy" })[0]!);
    await vi.waitFor(() => expect(first.go).toHaveBeenCalledWith("template/new-1/list"));
    expect(first.server.sent("/kitchen/templates").at(-1)?.body).toEqual({
      kind: "backOffice",
      sidebar: "folded",
      menus: "locked",
      pages: {
        ...standardPages,
        list: { filters: [], body: ["search", "filterRow", "helpLine", "content"], sidePanel: [], foot: [], menus: null },
      },
      name: "Helpful",
    });
    cleanup();
    vi.unstubAllGlobals();

    const { server } = show("t-rail", "detail");
    await screen.findByDisplayValue("Rail");
    expect(
      within(screen.getByRole("group", { name: "Page" }))
        .getByRole("button", { name: "Detail" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(preview()).getByText("Food cost")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use for the business" }));
    await vi.waitFor(() => expect(server.sent("/kitchen/template")).toHaveLength(2));
    expect(server.sent("/kitchen/templates/t-rail").at(-1)?.method).toBe("PUT");
    expect(server.sent("/kitchen/template").at(-1)).toMatchObject({
      method: "PUT",
      body: { kind: "backOffice", sidebar: "folded", pages: standardPages },
    });
    expect(screen.getByText(/This is now the template of the business/)).toBeTruthy();
    // The back office follows at once: the sidebar folds on this very page.
    expect(document.documentElement.getAttribute("data-fc-sidebar-fold")).toBe("folded");
    fireEvent.click(screen.getByRole("button", { name: "Back to the standard template" }));
    await vi.waitFor(() => expect(document.documentElement.hasAttribute("data-fc-sidebar-fold")).toBe(false));
    expect(server.sent("/kitchen/template").at(-1)?.method).toBe("DELETE");
  });

  it("shows the menus' grips once they are free, and a moved menu is that page's own place until it is put back", async () => {
    const { server } = show("t-rail", "list");
    await screen.findByDisplayValue("Rail");
    // Locked, the sample page has no grip for a menu, only for the blocks.
    expect(within(preview()).queryByRole("button", { name: "Move the tab menu" })).toBeNull();
    expect(screen.getByText(/where the Look page puts them/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "Menus" })).getByRole("button", { name: "Each type of page its own" }));
    expect(screen.getByText(/Drag a menu's grip/)).toBeTruthy();
    fireEvent.click(within(preview()).getByRole("button", { name: "Move the tab menu" }));
    expect(screen.getByRole("status").textContent).toMatch(/^Moving the tab menu/);
    fireEvent.click(within(preview()).getByRole("button", { name: "Put the tab menu in a row under the band" }));
    expect(screen.getByText("The List page has its own places for the menus.")).toBeTruthy();
    expect(preview().querySelector(".bo-sample")?.getAttribute("data-fc-tab-menu")).toBe("row");
    // The form page still follows the Look page.
    fireEvent.click(within(screen.getByRole("group", { name: "Page" })).getByRole("button", { name: "Form" }));
    expect(screen.queryByText(/has its own places/)).toBeNull();
    expect(preview().querySelector(".bo-sample")?.hasAttribute("data-fc-tab-menu")).toBe(false);
    fireEvent.click(within(screen.getByRole("group", { name: "Page" })).getByRole("button", { name: "List" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(server.sent("/kitchen/templates/t-rail")).toHaveLength(1));
    expect(server.sent("/kitchen/templates/t-rail").at(-1)?.body).toMatchObject({
      menus: "free",
      pages: { list: { menus: { tabMenu: "row", actionMenu: "top", sidebar: "left" } }, form: { menus: null } },
    });
    // Put back as on the Look page: the page says nothing of its own again.
    fireEvent.click(screen.getByRole("button", { name: "As on the Look page" }));
    expect(screen.queryByText(/has its own places/)).toBeNull();
    expect(preview().querySelector(".bo-sample")?.hasAttribute("data-fc-tab-menu")).toBe(false);
  });

  /* Regions on the coarse grid (fourth step, second part): a grip per region, moved by the keys, refused on another region, saved as places. */
  it("places the regions on the grid of the device once one is moved, refuses a move onto another region, and saves the places", async () => {
    const { server } = show("t-rail", "list");
    await screen.findByDisplayValue("Rail");
    const regions = () => screen.getByRole("region", { name: "Regions" });
    // At a desk the regions stand as always: no grid yet, a hint on the form, a grip per region on the sample page.
    expect(within(regions()).getByText(/On a desk the regions stand as they always did/)).toBeTruthy();
    expect(preview().querySelector(".fc-arr--placed")).toBeNull();
    fireEvent.click(within(preview()).getByRole("button", { name: "Move the region Side panel" }));
    expect(screen.getByRole("status").textContent).toBe(
      "The region Side panel is picked up: the arrow keys move it, Shift with the arrows resizes it, Enter puts it down, Escape cancels.",
    );
    // Picked up, the page is drawn on the desk's grid from the standard places, through the CSSOM.
    const grid = preview().querySelector<HTMLElement>(".fc-arr--placed")!;
    expect(grid.dataset.width).toBe("desk");
    expect(grid.style.getPropertyValue("--fc-arr-cols")).toBe("12");
    const panel = preview().querySelector<HTMLElement>('[data-region="sidePanel"]')!;
    expect(panel.style.getPropertyValue("--fc-arr-col")).toBe("10");
    // One cell to the left it would overlap the body: refused, and it stays where it was.
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowLeft" });
    expect(screen.getByRole("status").textContent).toBe("The region Side panel cannot go there: it would overlap Page body.");
    expect(panel.style.getPropertyValue("--fc-arr-col")).toBe("10");
    // Shift with the arrow makes it a column narrower; Enter puts it down as one change.
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowLeft", shiftKey: true });
    expect(panel.style.getPropertyValue("--fc-arr-span")).toBe("2");
    fireEvent.keyDown(screen.getByRole("status"), { key: "Enter" });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(within(regions()).getByText("On a desk the regions have their own places on a grid of 12 columns.")).toBeTruthy();
    expect(within(outline()).getByText("On a desk: columns 10 to 11, row 2.")).toBeTruthy();
    expect(within(outline()).getByText("On a desk: columns 1 to 9, row 2.")).toBeTruthy();
    expect(screen.getByText("Everything in order.")).toBeTruthy();
    // The corner handle's arrow keys resize too, one change per press, and a resize onto another region is refused.
    fireEvent.keyDown(within(preview()).getByRole("button", { name: "Resize the region Page body" }), { key: "ArrowRight" });
    expect(screen.getByRole("status").textContent).toBe("The region Page body cannot go there: it would overlap Side panel.");
    fireEvent.keyDown(within(preview()).getByRole("button", { name: "Resize the region Page body" }), { key: "ArrowLeft" });
    expect(within(outline()).getByText("On a desk: columns 1 to 8, row 2.")).toBeTruthy();
    // The tablet has no places of its own: as always there, with one change the undo takes back.
    fireEvent.click(within(screen.getByRole("group", { name: "Seen on" })).getByRole("button", { name: "Tablet" }));
    expect(within(regions()).getByText(/On a tablet the regions stand as they always did/)).toBeTruthy();
    expect(preview().querySelector(".fc-arr--placed")).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Seen on" })).getByRole("button", { name: "Desk" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(within(outline()).getByText("On a desk: columns 1 to 9, row 2.")).toBeTruthy();
    // Saved, the desk's places go with the list page; the other pages have none.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(server.sent("/kitchen/templates/t-rail")).toHaveLength(1));
    const sent = server.sent("/kitchen/templates/t-rail").at(-1)?.body as { pages: Record<string, { places?: unknown }> };
    expect(sent.pages.list!.places).toEqual({
      desk: {
        filters: { col: 1, span: 12, row: 1, rows: 1 },
        body: { col: 1, span: 9, row: 2, rows: 1 },
        sidePanel: { col: 10, span: 2, row: 2, rows: 1 },
        foot: { col: 1, span: 12, row: 3, rows: 1 },
      },
    });
    expect("places" in sent.pages.form!).toBe(false);
    // Escape puts a lifted region back; "Standard places" takes the desk's places off again.
    fireEvent.click(within(preview()).getByRole("button", { name: "Move the region Foot" }));
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowDown" });
    expect(preview().querySelector<HTMLElement>('[data-region="foot"]')!.style.getPropertyValue("--fc-arr-row")).toBe("4");
    fireEvent.keyDown(screen.getByRole("status"), { key: "Escape" });
    expect(preview().querySelector<HTMLElement>('[data-region="foot"]')!.style.getPropertyValue("--fc-arr-row")).toBe("3");
    fireEvent.click(within(regions()).getByRole("button", { name: "Standard places" }));
    expect(preview().querySelector(".fc-arr--placed")).toBeNull();
    expect(within(regions()).getByText(/On a desk the regions stand as they always did/)).toBeTruthy();
  });

  it("only orders the regions on a phone, whose grid has one column", async () => {
    show("standard-staff");
    await screen.findByText("Standard template");
    expect(screen.getByText(/On a phone the regions stand under each other, as always/)).toBeTruthy();
    fireEvent.click(within(preview()).getByRole("button", { name: "Move the region Foot" }));
    expect(preview().querySelector<HTMLElement>(".fc-arr--placed")!.style.getPropertyValue("--fc-arr-cols")).toBe("1");
    // Up, it would land on the side panel; wider is not possible on one column, and says nothing.
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowUp" });
    expect(screen.getByRole("status").textContent).toBe("The region Foot cannot go there: it would overlap Side panel.");
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowRight", shiftKey: true });
    expect(screen.getByRole("status").textContent).toMatch(/is picked up/);
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("status"), { key: " " });
    expect(screen.getByText("On a phone the regions have their own order, under each other.")).toBeTruthy();
    expect(within(outline()).getByText("On a phone: column 1, row 5.")).toBeTruthy();
  });

  it("carries a style sheet: checked as typed, shown on the sample page scoped to it, kept from saving while wrong, saved and downloaded", async () => {
    class FakeSheet {
      text = "";
      replaceSync(t: string) {
        this.text = t;
      }
    }
    const before = globalThis.CSSStyleSheet;
    (globalThis as { CSSStyleSheet: unknown }).CSSStyleSheet = FakeSheet;
    Object.defineProperty(document, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
    const adopted = () => (document.adoptedStyleSheets as unknown as FakeSheet[]).map((s) => s.text);
    try {
      const { server } = show("t-rail", "list", [{ ...rail, css: ".fc-header { background: #123456; }" }]);
      await screen.findByDisplayValue("Rail");
      const area = screen.getByRole("textbox", { name: "Style sheet" }) as HTMLTextAreaElement;
      expect(area.value).toBe(".fc-header { background: #123456; }");
      // The sample page shows it, scoped to itself.
      await vi.waitFor(() => expect(adopted()).toEqual([".bo-sample .fc-header {\n  background: #123456;\n}"]));
      expect(screen.getByText("Everything in order.")).toBeTruthy();
      // A rule on a name that is not published is named with its line, the preview comes off and a save is refused.
      fireEvent.change(area, { target: { value: ".fc-header { background: #123456; }\n.fc-secret { color: red; }" } });
      expect(screen.getByText("Style sheet, line 2: .fc-secret is not a published name. See the list under the style sheet.")).toBeTruthy();
      expect(adopted()).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Put the checks in order before saving.")).toBeTruthy();
      expect(server.sent("/kitchen/templates/t-rail")).toHaveLength(0);
      // Put right, it is saved with the template; the reference lists are there to read.
      fireEvent.change(area, { target: { value: ".fc-header { background: #123456; }\n.fc-chip:hover { opacity: 0.8; }" } });
      expect(screen.getByText("Everything in order.")).toBeTruthy();
      expect(screen.getByText(".fc-chip", { selector: "code" }).closest("li")?.textContent).toContain("A small choice.");
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await vi.waitFor(() => expect(server.sent("/kitchen/templates/t-rail")).toHaveLength(1));
      await screen.findByRole("button", { name: "Save" });
      expect(server.sent("/kitchen/templates/t-rail")[0]?.body).toMatchObject({
        css: ".fc-header { background: #123456; }\n.fc-chip:hover { opacity: 0.8; }",
      });
      // Emptied, the template is saved without one.
      fireEvent.change(area, { target: { value: "" } });
      expect(adopted()).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await vi.waitFor(() => expect(server.sent("/kitchen/templates/t-rail")).toHaveLength(2));
      await screen.findByRole("button", { name: "Save" });
      expect("css" in (server.sent("/kitchen/templates/t-rail")[1]?.body as object)).toBe(false);
      // A .css file replaces the text.
      const file = new File([".fc-body { padding: 4px; }"], "mine.css", { type: "text/css" });
      Object.defineProperty(file, "text", { value: () => Promise.resolve(".fc-body { padding: 4px; }") });
      fireEvent.change(screen.getByLabelText("Load a .css file"), { target: { files: [file] } });
      await vi.waitFor(() => expect(area.value).toBe(".fc-body { padding: 4px; }"));
      // The sheet follows in the effect after that render: wait for it too.
      await vi.waitFor(() => expect(adopted()).toEqual([".bo-sample .fc-body {\n  padding: 4px;\n}"]));
      // Download gives a .css file named after the template.
      const made: string[] = [];
      vi.stubGlobal("URL", { ...URL, createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        made.push(this.download);
      });
      fireEvent.click(screen.getByRole("button", { name: "Download the style sheet" }));
      expect(made).toEqual(["rail.css"]);
      click.mockRestore();
      // Leaving the editor takes the sheet off; unmount while the stand-in is still in place (jsdom's own setter refuses it).
      cleanup();
      expect(adopted()).toEqual([]);
    } finally {
      (globalThis as { CSSStyleSheet: unknown }).CSSStyleSheet = before;
      delete (document as { adoptedStyleSheets?: unknown }).adoptedStyleSheets;
    }
  });

  it("says when a template is gone, and keeps a broken arrangement from being saved", async () => {
    show("t-nobody");
    expect(await screen.findByText(/That template is gone/)).toBeTruthy();
    cleanup();
    vi.unstubAllGlobals();
    const { server } = show("t-rail");
    await screen.findByDisplayValue("Rail");
    // Content in the foot is refused by the checks, and the save does not go out.
    fireEvent.click(within(preview()).getByRole("button", { name: "Move The page's own content" }));
    expect(within(preview()).queryByRole("button", { name: "Put it here" })).toBeNull();
    expect(within(preview()).getAllByText("The page's own content cannot stand here")).toHaveLength(3);
    fireEvent.keyDown(screen.getByRole("status"), { key: "Escape" });
    expect(screen.getByText("Everything in order.")).toBeTruthy();
    expect(server.sent("/kitchen/templates/t-rail")).toHaveLength(0);
  });
  it("arranges the till's order screen: three regions with a minimum size, no blocks, saved as a copy with their places", async () => {
    const { server, go } = show("ready-tillTicketTop", "order", []);
    await screen.findByText("Ticket across the top");
    const regions = () => screen.getByRole("region", { name: "Regions" });
    expect(screen.getByText(/The order screen of Foodcost-Till and CheckOut has three regions/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Add a block" })).toBeNull();
    expect(screen.queryByRole("region", { name: "On this page" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Sidebar at a desk" })).toBeNull();
    expect(
      within(screen.getByRole("group", { name: "Seen on" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Desk", "Tablet", "Phone"]);
    // The ready-made places are this arrangement's own: across the top, two rows, on the desk's grid of 12.
    expect(within(regions()).getByText("On a desk the regions have their own places on a grid of 12 columns.")).toBeTruthy();
    expect(within(regions()).getByText("On a desk: columns 1 to 12, rows 1 to 2.")).toBeTruthy();
    const ticket = preview().querySelector<HTMLElement>('[data-region="ticket"]')!;
    expect(ticket.style.getPropertyValue("--fc-arr-rows")).toBe("2");
    expect(preview().querySelector(".fc-sidebar")).toBeNull();
    // The ticket keeps its minimum height; the pay buttons cannot go onto the product grid.
    fireEvent.click(within(preview()).getByRole("button", { name: "Move the region Ticket" }));
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowUp", shiftKey: true });
    expect(screen.getByRole("status").textContent).toBe(
      "The region Ticket cannot be that small: the ticket and the pay buttons keep a minimum size.",
    );
    fireEvent.keyDown(screen.getByRole("status"), { key: "Escape" });
    fireEvent.click(within(preview()).getByRole("button", { name: "Move the region Pay buttons" }));
    fireEvent.keyDown(screen.getByRole("status"), { key: "ArrowUp" });
    expect(screen.getByRole("status").textContent).toBe("The region Pay buttons cannot go there: it would overlap Product grid.");
    fireEvent.keyDown(screen.getByRole("status"), { key: "Escape" });
    // Resized by the handle, one change per press; growing onto the product grid is refused.
    fireEvent.keyDown(within(preview()).getByRole("button", { name: "Resize the region Ticket" }), { key: "ArrowDown" });
    expect(screen.getByRole("status").textContent).toBe("The region Ticket cannot go there: it would overlap Product grid.");
    fireEvent.keyDown(within(preview()).getByRole("button", { name: "Resize the region Ticket" }), { key: "ArrowLeft" });
    expect(within(regions()).getByText("On a desk: columns 1 to 11, rows 1 to 2.")).toBeTruthy();
    expect(screen.getByText("Everything in order.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Counter" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save as a copy" })[0]!);
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith("template/new-1/order"));
    const sent = server.sent("/kitchen/templates").at(-1)?.body as {
      kind: string;
      pages: Record<string, { regions?: Record<string, unknown> }>;
    };
    expect(sent.kind).toBe("till");
    expect(Object.keys(sent.pages.order!.regions!)).toEqual(["phone", "tablet", "desk"]);
    expect(sent.pages.order!.regions!.desk).toEqual({
      ticket: { col: 1, span: 11, row: 1, rows: 2 },
      products: { col: 1, span: 12, row: 3, rows: 3 },
      pay: { col: 1, span: 12, row: 6, rows: 1 },
    });
  });

  it("arranges the wait time screen: three columns with a minimum size, no blocks, saved as a copy with their places", async () => {
    const { server, go } = show("standard-customer", "board", []);
    await screen.findByText("Wait time screen");
    const regions = () => screen.getByRole("region", { name: "Regions" });
    expect(screen.getByText(/The wait time screen has three columns/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Add a block" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Sidebar at a desk" })).toBeNull();
    expect(preview().querySelector(".fc-sidebar")).toBeNull();
    expect(
      within(regions()).getByText("On a desk the columns stand side by side, as the screen draws them without a template."),
    ).toBeTruthy();
    // Resized by the handle: the Received column shrinks to its minimum and no further; growing onto its neighbour is refused.
    const corner = () => within(preview()).getByRole("button", { name: "Resize the region Received" });
    fireEvent.keyDown(corner(), { key: "ArrowLeft" });
    expect(within(regions()).getByText("On a desk: columns 1 to 3, rows 1 to 6.")).toBeTruthy();
    fireEvent.keyDown(corner(), { key: "ArrowLeft" });
    fireEvent.keyDown(corner(), { key: "ArrowLeft" });
    expect(screen.getByRole("status").textContent).toContain("cannot be that small");
    fireEvent.keyDown(corner(), { key: "ArrowRight" });
    fireEvent.keyDown(corner(), { key: "ArrowRight" });
    expect(screen.getByRole("status").textContent).toContain("it would overlap Being prepared");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Counter board" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save as a copy" })[0]!);
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith("template/new-1/board"));
    const sent = server.sent("/kitchen/templates").at(-1)?.body as {
      kind: string;
      pages: Record<string, { columns?: Record<string, unknown> }>;
    };
    expect(sent.kind).toBe("customer");
    expect(Object.keys(sent.pages.board!.columns!)).toEqual(["desk"]);
  });
});
