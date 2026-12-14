import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppsScreen } from "../src/screens/Apps.tsx";
import { fakeServer } from "./server.ts";

/* An owner or admin switches apps on and off in the back office; switching one off closes it for everyone. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (apps: Record<string, boolean>) => {
  const server = fakeServer({
    "GET /kitchen/apps": { body: apps },
    "PUT /kitchen/apps": (call) => ({ body: { ...apps, ...(call.body as object) } }),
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
    expect(screen.queryByText("Stock app")).toBeNull();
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
