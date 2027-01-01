import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppsScreen } from "../src/screens/Apps.tsx";
import { fakeServer } from "./server.ts";

/* An owner or admin switches apps on and off in the back office; switching one off closes it for everyone. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Licence = { needed: boolean; licence: object | null; endsSoon: boolean };
const show = (apps: Record<string, boolean>, licence: Licence = { needed: false, licence: null, endsSoon: false }) => {
  const server = fakeServer({
    "GET /kitchen/apps": { body: apps },
    "PUT /kitchen/apps": (call) => ({ body: { ...apps, ...(call.body as object) } }),
    "GET /kitchen/apps/licence": { body: licence },
    "POST /kitchen/apps/licence": (call) =>
      (call.body as { code: string }).code === "FCTP1.good.sig"
        ? {
            body: {
              needed: true,
              licence: { customer: "Café Léon", vat: "BE0123456749", made: "2027-01-01", until: "2028-01-31", ended: false, daysLeft: 395 },
              endsSoon: false,
              apps: { ...apps, templates: true },
            },
          }
        : {
            status: 400,
            body: { error: "That is not a licence code for the template editor. Check it and type it again.", field: "code" },
          },
  });
  const changed = vi.fn();
  render(<AppsScreen onChanged={changed} />);
  return { server, changed };
};

describe("the Apps screen", () => {
  it("sends the choice for the tasks add-on when shift planning is on, and tells the page", async () => {
    const { server, changed } = show({ kitchen: true, inventory: true, shifts: true, tasks: false });
    const group = await screen.findByRole("group", { name: "Tasks (add-on for shift planning)" });
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/apps").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ tasks: true });
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it("offers the tasks add-on only while shift planning is on, and the Stock app only with food costing", async () => {
    show({ kitchen: false, inventory: true, shifts: false, tasks: false });
    await screen.findByRole("group", { name: "Food costing" });
    expect(screen.queryByText("Tasks (add-on for shift planning)")).toBeNull();
    expect(screen.queryByText("Stock app (part of stock)")).toBeNull();
    expect(screen.queryByText("Stock (add-on for food costing)")).toBeNull();
    expect(screen.queryByText("Till (add-on for food costing)")).toBeNull();
    // Store screens stand on nothing: offered whatever else is on.
    expect(screen.getByRole("group", { name: "Store screens" })).toBeTruthy();
  });

  it("switches stock, the till and the store screens, and offers the Stock app only while stock is on", async () => {
    const { server } = show({ kitchen: true, stock: true, inventory: true, shifts: false, tasks: false, screens: true, till: true });
    fireEvent.click(
      within(await screen.findByRole("group", { name: "Stock (add-on for food costing)" })).getByRole("button", { name: "Off" }),
    );
    await waitFor(() => expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ stock: false }));
    fireEvent.click(within(screen.getByRole("group", { name: "Till (add-on for food costing)" })).getByRole("button", { name: "Off" }));
    await waitFor(() => expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ till: false }));
    fireEvent.click(within(screen.getByRole("group", { name: "Store screens" })).getByRole("button", { name: "Off" }));
    await waitFor(() => expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ screens: false }));
    cleanup();
    show({ kitchen: true, stock: false, inventory: false, shifts: false, tasks: false, screens: true, till: true });
    await screen.findByRole("group", { name: "Stock (add-on for food costing)" });
    expect(screen.queryByText("Stock app (part of stock)")).toBeNull();
  });

  it("hides the Dimona list for the business, only offered while shift planning is on", async () => {
    const { server } = show({ kitchen: true, inventory: true, shifts: true, tasks: false, dimona: true });
    const group = await screen.findByRole("group", { name: "Dimona list (part of shift planning)" });
    fireEvent.click(within(group).getByRole("button", { name: "Off" }));
    await waitFor(() => expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ dimona: false }));
    cleanup();
    show({ kitchen: true, inventory: true, shifts: false, tasks: false, dimona: true });
    await screen.findByRole("group", { name: "Food costing" });
    expect(screen.queryByText("Dimona list (part of shift planning)")).toBeNull();
  });

  it("offers the template editor as a switch where the server asks for no licence code", async () => {
    const { server } = show({ kitchen: true, inventory: true, shifts: false, tasks: false });
    const group = await screen.findByRole("group", { name: "Template editor" });
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/apps").at(-1)?.body).toEqual({ templates: true }));
    expect(screen.queryByLabelText("Licence code")).toBeNull();
  });

  it("where the server asks for a licence code, takes the code instead of the switch, shows the refusal, and then whom it is licensed to", async () => {
    const { server, changed } = show(
      { kitchen: true, inventory: true, shifts: false, tasks: false },
      { needed: true, licence: null, endsSoon: false },
    );
    await screen.findByText("This server asks for a licence code for the template editor. Enter it below.");
    expect(screen.queryByRole("group", { name: "Template editor" })).toBeNull();
    const field = screen.getByLabelText("Licence code");
    fireEvent.change(field, { target: { value: "FCTP1.bad.sig" } });
    fireEvent.click(screen.getByRole("button", { name: "Enter the code" }));
    await screen.findByText("That is not a licence code for the template editor. Check it and type it again.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(field, { target: { value: " FCTP1.good.sig " } });
    fireEvent.click(screen.getByRole("button", { name: "Enter the code" }));
    await screen.findByText(/^Licensed to Café Léon until .*2028\.$/);
    expect(server.sent("/kitchen/apps/licence").at(-1)?.body).toEqual({ code: "FCTP1.good.sig" });
    // With a code that holds, the switch is offered again (off and on while it holds), and the page is told.
    expect(screen.getByRole("group", { name: "Template editor" })).toBeTruthy();
    expect(changed).toHaveBeenCalled();
  });

  it("says when the licence ends soon or has ended", async () => {
    show(
      { kitchen: true, inventory: true, shifts: false, tasks: false, templates: true },
      {
        needed: true,
        licence: { customer: "Café Léon", vat: null, made: "2027-01-01", until: "2027-01-20", ended: false, daysLeft: 19 },
        endsSoon: true,
      },
    );
    await screen.findByText(
      /^Licensed to Café Léon until .*2027: that is soon\. Ask for a new code before then, or the editor closes on that day\.$/,
    );
    cleanup();
    show(
      { kitchen: true, inventory: true, shifts: false, tasks: false },
      {
        needed: true,
        licence: { customer: "Café Léon", vat: null, made: "2026-01-01", until: "2026-12-31", ended: true, daysLeft: 0 },
        endsSoon: false,
      },
    );
    await screen.findByText(
      /^The licence of Café Léon ended on .*2026\. The editor is closed until a new code is entered; what was made keeps being drawn\.$/,
    );
    expect(screen.queryByRole("group", { name: "Template editor" })).toBeNull();
    expect(screen.getByLabelText("Licence code")).toBeTruthy();
  });

  it("shows what the server said when a switch can't be changed", async () => {
    fakeServer({
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false, tasks: false } },
      "PUT /kitchen/apps": { status: 403, body: { error: "Only an owner or admin may do this." } },
    });
    render(<AppsScreen onChanged={vi.fn()} />);
    const group = await screen.findByRole("group", { name: "Shift planning" });
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    expect(await screen.findByText("Only an owner or admin may do this.")).toBeTruthy();
  });
});
