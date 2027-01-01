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
        .getAllByRole("button", { name: /^Move / })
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
});
