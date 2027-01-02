import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider, type Look } from "@foodcost/ui";
import { TemplatesScreen } from "../src/screens/Templates.tsx";
import { fakeServer } from "./server.ts";

/* Management > Templates (plan "Framework for making templates", first step): the four kinds, their templates as live pages. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Saved = Look & { id: string; name: string; updatedAt: number };
const warm: Saved = {
  id: "l-warm",
  name: "Warm bistro",
  updatedAt: 1,
  theme: "menu",
  density: "compact",
  font: null,
  corners: "round",
  band: { color: "#1f3d2b", text: "#ffffff" },
  button: null,
  kitchen: null,
  menus: null,
  sizes: null,
};
const values = ({ theme, density, font, corners, band, button, kitchen, menus, sizes }: Saved): Look => ({
  theme,
  density,
  font,
  corners,
  band,
  button,
  kitchen,
  menus,
  sizes,
});

/** A template the business saved: the standard staff arrangement with the help line under the action menu of the list page. */
const tidy = {
  id: "t-tidy",
  name: "Tidy lists",
  updatedAt: 2,
  kind: "staff",
  sidebar: "open",
  pages: {
    list: { filters: ["helpLine"], body: ["search", "filterRow", "content"], sidePanel: [], foot: [] },
    form: { filters: [], body: ["content"], sidePanel: [], foot: [] },
    detail: { filters: [], body: ["figuresStrip", "content"], sidePanel: [], foot: [] },
  },
};

const show = (
  kind: string | undefined,
  looks: Saved[],
  live: unknown,
  templates: object[] = [],
  editorOn = true,
  liveTemplate: object | null = null,
) => {
  const go = vi.fn();
  const server = fakeServer({
    "GET /kitchen/looks": { body: { looks } },
    "GET /kitchen/look": { body: { look: live } },
    "GET /kitchen/templates": editorOn
      ? { body: { templates } }
      : { status: 403, body: { error: "The template editor is switched off for this business.", appOff: "templates" } },
    "GET /kitchen/template": { body: { template: liveTemplate } },
    "DELETE /kitchen/template": { body: { template: null } },
    "POST /kitchen/looks": (call) => ({ status: 201, body: { look: { ...(call.body as object), id: "new-1", updatedAt: 9 } } }),
    "POST /kitchen/templates": (call) => ({ status: 201, body: { template: { ...(call.body as object), id: "new-2", updatedAt: 9 } } }),
  });
  render(
    <AppearanceProvider>
      <TemplatesScreen kind={kind} go={go} editorOn={editorOn} />
    </AppearanceProvider>,
  );
  return { server, go };
};

describe("the Templates gallery", () => {
  it("offers the four kinds of screen first", () => {
    show(undefined, [], null);
    expect(screen.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      [expect.stringContaining("Back office"), "#templates/backOffice"],
      [expect.stringContaining("Staff screens"), "#templates/staff"],
      [expect.stringContaining("Customer screens"), "#templates/customer"],
      [expect.stringContaining("Till and CheckOut"), "#templates/till"],
    ]);
  });

  it("draws the staff templates from their arrangement in the business's look and opens them in the editor", async () => {
    const { go } = show("staff", [warm], values(warm), [tidy]);
    await screen.findByText("Drawn in the look of this business. Sample data only.");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "List",
      "Form",
      "Detail",
      "Kitchen display",
      "Your templates",
    ]);
    const pictures = screen.getAllByRole("img", { name: "Preview" });
    // The three pages of the template file, the kitchen display, and the saved template: every one in the live look.
    expect(pictures).toHaveLength(5);
    expect(pictures.every((p) => p.querySelector(".bo-sample")?.getAttribute("data-fc-theme") === "menu")).toBe(true);
    expect(within(pictures[0]!).getByText("Add an ingredient")).toBeTruthy();
    expect(within(pictures[1]!).getByText("Counted in stock")).toBeTruthy();
    expect(within(pictures[3]!).getByText("Table 4")).toBeTruthy();
    // The saved template is drawn from its own data: its help line stands under the action menu.
    expect(screen.getByText("Tidy lists")).toBeTruthy();
    expect(within(pictures[4]!).getByText("Prices are per pack as bought. Tap a row to change it.")).toBeTruthy();
    expect(within(pictures[0]!).queryByText("Prices are per pack as bought. Tap a row to change it.")).toBeNull();
    // A page of the template file opens in the editor on that page; the kitchen display still opens on the Look page.
    const open = screen.getAllByRole("button", { name: "Open in the editor" });
    fireEvent.click(open[2]!);
    expect(go).toHaveBeenLastCalledWith("template/standard-staff/detail");
    fireEvent.click(open[3]!);
    expect(go).toHaveBeenLastCalledWith("look/live/kitchen");
    fireEvent.click(open[4]!);
    expect(go).toHaveBeenLastCalledWith("template/t-tidy/list");
  });

  it("with the editor off, shows the standard templates to look at, never asks for the library, and offers the way back to the standard arrangement", async () => {
    const { server, go } = show("staff", [warm], values(warm), [tidy], false, tidy);
    await screen.findByText("Drawn in the look of this business. Sample data only.");
    expect(
      screen.getByText("The template editor is switched off for this business, so these templates can be looked at but not changed."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Switch it on under Apps." }).getAttribute("href")).toBe("#apps");
    // The pages of the template file have no button; the kitchen display still opens on the Look page; the library is not asked for.
    expect(screen.getAllByRole("button", { name: "Open in the editor" })).toHaveLength(1);
    expect(screen.queryByText("Your templates")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create new template" })).toBeNull();
    expect(server.sent("/kitchen/templates")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Open in the editor" }));
    expect(go).toHaveBeenLastCalledWith("look/live/kitchen");
    // A template of the business's own is in use: it can be put back, once.
    fireEvent.click(await screen.findByRole("button", { name: "Back to the standard arrangement" }));
    await screen.findByText("The pages follow the standard arrangement again.");
    expect(server.sent("/kitchen/template").filter((c) => c.method === "DELETE")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Back to the standard arrangement" })).toBeNull();
  });

  it("draws the back office template at desk width with the saved template's folded sidebar", async () => {
    const { go } = show("backOffice", [], null, [{ ...tidy, id: "t-rail", name: "Rail", kind: "backOffice", sidebar: "folded" }]);
    await screen.findByText("Your templates");
    const pictures = screen.getAllByRole("img", { name: "Preview" });
    expect(pictures).toHaveLength(2);
    expect(pictures[0]!.querySelector(".bo-sample--desk")).not.toBeNull();
    expect(pictures[0]!.querySelector(".bo-sample")?.getAttribute("data-fc-sidebar-fold")).toBeNull();
    expect(pictures[1]!.querySelector(".bo-sample")?.getAttribute("data-fc-sidebar-fold")).toBe("folded");
    fireEvent.click(screen.getAllByRole("button", { name: "Open in the editor" })[0]!);
    expect(go).toHaveBeenLastCalledWith("template/standard-backOffice/list");
  });

  it("shows the till arrangements and the customer pages in the standard look when the business has none", async () => {
    show("till", [], null);
    await screen.findByText("Drawn in the standard look, because this business has not chosen one yet. Sample data only.");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Grid with the ticket at the right",
      "Ticket across the top",
      "One big ticket",
      "Your templates",
    ]);
    // The till's order screen is drawn from template data (sixth step): its three regions on the desk's grid, through the CSSOM, no sidebar.
    const pictures = screen.getAllByRole("img", { name: "Preview" });
    expect(pictures).toHaveLength(3);
    const ticket = (i: number) => pictures[i]!.querySelector<HTMLElement>('[data-region="ticket"]')!;
    expect(pictures[0]!.querySelector(".fc-arr--placed")?.getAttribute("data-width")).toBe("desk");
    expect([ticket(0).style.getPropertyValue("--fc-arr-col"), ticket(0).style.getPropertyValue("--fc-arr-span")]).toEqual(["9", "4"]);
    expect([ticket(1).style.getPropertyValue("--fc-arr-row"), ticket(1).style.getPropertyValue("--fc-arr-span")]).toEqual(["1", "12"]);
    expect([ticket(2).style.getPropertyValue("--fc-arr-col"), ticket(2).style.getPropertyValue("--fc-arr-span")]).toEqual(["1", "7"]);
    expect(within(pictures[0]!).getByText("Pay")).toBeTruthy();
    expect(pictures[0]!.querySelector(".fc-sidebar")).toBeNull();
    expect(pictures[0]!.querySelector(".bo-sample")?.getAttribute("data-fc-theme")).toBe("ticket");
    expect(screen.getByText(/No template of your own yet/)).toBeTruthy();
    cleanup();
    show("customer", [], null);
    const customer = await screen.findAllByRole("img", { name: "Preview" });
    expect(customer).toHaveLength(3);
    expect(within(customer[0]!).getByText("Starters")).toBeTruthy();
    expect(within(customer[1]!).getByText("Order for pickup")).toBeTruthy();
    // A guest's phone has no sidebar of ours.
    expect(customer[1]!.querySelector(".fc-sidebar")).toBeNull();
    // The wait time screen is drawn from template data (eighth step): three columns on the desk's grid, no sidebar.
    const board = customer[2]!;
    expect(within(board).getByText("Ready for pickup")).toBeTruthy();
    expect(board.querySelector(".fc-sidebar")).toBeNull();
    expect(board.querySelector<HTMLElement>('[data-region="ready"]')!.style.getPropertyValue("--fc-arr-col")).toBe("9");
  });

  it("opens each till arrangement in the editor on the order screen, and creates a new till template from the standard one", async () => {
    const { server, go } = show("till", [warm], values(warm));
    await screen.findByText("Your templates");
    const open = screen.getAllByRole("button", { name: "Open in the editor" });
    expect(open).toHaveLength(3);
    fireEvent.click(open[0]!);
    expect(go).toHaveBeenLastCalledWith("template/standard-till/order");
    fireEvent.click(open[1]!);
    expect(go).toHaveBeenLastCalledWith("template/ready-tillTicketTop/order");
    fireEvent.click(open[2]!);
    expect(go).toHaveBeenLastCalledWith("template/ready-tillFocus/order");
    fireEvent.click(screen.getByRole("button", { name: "Create new template" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Summer terrace" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await vi.waitFor(() => expect(go).toHaveBeenLastCalledWith("template/new-2/order"));
    expect(server.sent("/kitchen/templates").at(-1)?.body).toEqual({
      kind: "till",
      sidebar: "open",
      menus: "locked",
      pages: { order: { filters: [], body: [], sidePanel: [], foot: [], menus: null } },
      name: "Summer terrace",
    });
  });

  it("creates a new back office template from the standard arrangement, or as a copy, and opens it in the editor", async () => {
    const { server, go } = show("backOffice", [], null, [{ ...tidy, id: "t-rail", name: "Rail", kind: "backOffice", sidebar: "folded" }]);
    await screen.findByText("Your templates");
    fireEvent.click(screen.getByRole("button", { name: "Create new template" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Plain" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith("template/new-2/list"));
    expect(server.sent("/kitchen/templates").at(-1)?.body).toEqual({
      kind: "backOffice",
      sidebar: "open",
      menus: "locked",
      pages: {
        list: { filters: [], body: ["search", "filterRow", "content"], sidePanel: [], foot: [], menus: null },
        form: { filters: [], body: ["content"], sidePanel: [], foot: [], menus: null },
        detail: { filters: [], body: ["figuresStrip", "content"], sidePanel: [], foot: [], menus: null },
      },
      name: "Plain",
    });
    cleanup();
    vi.unstubAllGlobals();
    const again = show("backOffice", [], null, [{ ...tidy, id: "t-rail", name: "Rail", kind: "backOffice", sidebar: "folded" }]);
    await screen.findByText("Your templates");
    fireEvent.click(screen.getByRole("button", { name: "Create new template" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Rail two" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Start from" })).getByRole("button", { name: "A copy of Rail" }));
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await vi.waitFor(() => expect(again.go).toHaveBeenCalledWith("template/new-2/list"));
    expect(again.server.sent("/kitchen/templates").at(-1)?.body).toEqual({
      kind: "backOffice",
      sidebar: "folded",
      menus: "locked",
      pages: tidy.pages,
      name: "Rail two",
    });
  });
});
