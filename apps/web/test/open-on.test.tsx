import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App } from "../src/App.tsx";
import { OpenOnChoice } from "../src/personal.tsx";
import { fakeServer } from "./server.ts";

/* Home dashboard plan, phase 5: each person may choose which tab the app opens on; a link to a screen still wins. */
beforeEach(() => {
  window.location.hash = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

const me = {
  user: { id: "u1", name: "Ann Peeters", email: "ann@example.com", twoFactorEnabled: true },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role: "cook", currency: "EUR", permissions: [] },
};
const apps = { kitchen: true, inventory: true, shifts: false, tasks: false };
const open = (chosen: string | null) => ({
  "GET /me": { body: me },
  "GET /kitchen/apps": { body: apps },
  "GET /kitchen/open-on": { body: { openOn: chosen, options: ["home", "recipes", "prices", "menu", "stock"] } },
});
const show = () =>
  render(
    <AppearanceProvider>
      <App />
    </AppearanceProvider>,
  );

describe("the tab the app opens on", () => {
  it("is Home until the person chooses, and then the tab they chose", async () => {
    fakeServer(open(null));
    show();
    await screen.findByRole("heading", { name: /^Good (morning|afternoon|evening), Ann\.$/ });
    expect(window.location.hash).toBe("");
    cleanup();
    fakeServer(open("stock"));
    show();
    await waitFor(() => expect(window.location.hash).toBe("#stock"));
  });

  it("does not move a phone that was opened on a link to a screen", async () => {
    window.location.hash = "#menu";
    const server = fakeServer(open("stock"));
    show();
    await waitFor(() => expect(server.calls.some((c) => c.path === "/api/kitchen/apps" || c.path.endsWith("/kitchen/apps"))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(window.location.hash).toBe("#menu");
    expect(server.sent("/kitchen/open-on")).toHaveLength(0);
  });
});

describe("the choice among personal settings", () => {
  it("shows the saved tab and saves another one, with Home meaning no choice", async () => {
    const server = fakeServer({
      "GET /kitchen/open-on": { body: { openOn: "recipes", options: [] } },
      "PUT /kitchen/open-on": (call) => ({ body: { openOn: (call.body as { openOn: string | null }).openOn, options: [] } }),
    });
    render(<OpenOnChoice />);
    const select = (await screen.findByLabelText("Open on")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("recipes"));
    fireEvent.change(select, { target: { value: "stock" } });
    await waitFor(() => expect(server.sent("/kitchen/open-on").at(-1)!.body).toEqual({ openOn: "stock" }));
    fireEvent.change(select, { target: { value: "home" } });
    await waitFor(() => expect(server.sent("/kitchen/open-on").at(-1)!.body).toEqual({ openOn: null }));
  });
});
