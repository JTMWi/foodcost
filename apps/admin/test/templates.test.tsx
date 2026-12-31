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
};
const values = ({ theme, density, font, corners, band, button, kitchen, menus }: Saved): Look => ({
  theme,
  density,
  font,
  corners,
  band,
  button,
  kitchen,
  menus,
});

const show = (kind: string | undefined, looks: Saved[], live: unknown) => {
  const go = vi.fn();
  const server = fakeServer({
    "GET /kitchen/looks": { body: { looks } },
    "GET /kitchen/look": { body: { look: live } },
    "POST /kitchen/looks": (call) => ({ status: 201, body: { look: { ...(call.body as object), id: "new-1", updatedAt: 9 } } }),
  });
  render(
    <AppearanceProvider>
      <TemplatesScreen kind={kind} go={go} />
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

  it("draws the staff templates as live pages in the business's look and opens one on the Look page", async () => {
    const { go } = show("staff", [warm], values(warm));
    await screen.findByText("Drawn in the look of this business. Sample data only.");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "List",
      "Form",
      "Detail",
      "Kitchen display",
      "Your templates",
    ]);
    const pictures = screen.getAllByRole("img", { name: "Preview" });
    // The four standard templates and the one saved look, every one in the live look.
    expect(pictures).toHaveLength(5);
    expect(pictures.every((p) => p.querySelector(".bo-sample")?.getAttribute("data-fc-theme") === "menu")).toBe(true);
    expect(within(pictures[0]!).getByText("Add an ingredient")).toBeTruthy();
    expect(within(pictures[1]!).getByText("Counted in stock")).toBeTruthy();
    expect(within(pictures[3]!).getByText("Table 4")).toBeTruthy();
    // A template opens on the Look page on its own sample page; a saved look opens under its id.
    fireEvent.click(screen.getAllByRole("button", { name: "Open in the editor" })[3]!);
    expect(go).toHaveBeenLastCalledWith("look/live/kitchen");
    expect(screen.getByText("Warm bistro")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Open in the editor" })[4]!);
    expect(go).toHaveBeenLastCalledWith("look/l-warm/list");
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
    const pictures = screen.getAllByRole("img", { name: "Preview" });
    expect(pictures).toHaveLength(3);
    expect(pictures[0]!.querySelector(".bo-till--grid")).not.toBeNull();
    expect(pictures[1]!.querySelector(".bo-till--top")).not.toBeNull();
    expect(pictures[2]!.querySelector(".bo-till--focus")).not.toBeNull();
    expect(within(pictures[0]!).getByText("Pay")).toBeTruthy();
    expect(pictures[0]!.querySelector(".bo-sample")?.getAttribute("data-fc-theme")).toBe("ticket");
    expect(screen.getByText(/No template of your own yet/)).toBeTruthy();
    cleanup();
    show("customer", [], null);
    const customer = await screen.findAllByRole("img", { name: "Preview" });
    expect(customer).toHaveLength(2);
    expect(within(customer[0]!).getByText("Starters")).toBeTruthy();
    expect(within(customer[1]!).getByText("Order for pickup")).toBeTruthy();
    // A guest's phone has no sidebar of ours.
    expect(customer[1]!.querySelector(".fc-sidebar")).toBeNull();
  });

  it("creates a new template as a copy of a saved look and opens it in the editor", async () => {
    const { server, go } = show("backOffice", [warm], values(warm));
    await screen.findByText("Your templates");
    fireEvent.click(screen.getByRole("button", { name: "Create new template" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Summer terrace" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Start from" })).getByRole("button", { name: "A copy of Warm bistro" }));
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith("look/new-1/list"));
    expect(
      server
        .sent("/kitchen/looks")
        .filter((c) => c.method === "POST")
        .at(-1)?.body,
    ).toEqual({ ...values(warm), name: "Summer terrace" });
  });

  it("creates a blank template from the standard look", async () => {
    const { server, go } = show("staff", [], null);
    await screen.findByText("Your templates");
    fireEvent.click(screen.getByRole("button", { name: "Create new template" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Plain" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith("look/new-1/list"));
    expect(server.sent("/kitchen/looks").at(-1)?.body).toEqual({
      theme: "ticket",
      density: "comfortable",
      font: null,
      corners: null,
      band: null,
      button: null,
      kitchen: null,
      menus: null,
      name: "Plain",
    });
  });
});
