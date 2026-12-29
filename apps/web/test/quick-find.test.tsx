import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* Find and go: Ctrl K opens a box that finds a recipe, an ingredient or a tab by a few letters. */
beforeEach(() => {
  window.location.hash = "#recipes";
  // jsdom has no modal dialogs: opening one only needs to mark it open.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

const me = {
  user: { id: "u1", name: "Ann Peeters", email: "ann@example.com", twoFactorEnabled: true },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role: "owner", currency: "EUR", permissions: [] },
};

describe("find and go", () => {
  it("opens on Ctrl K, finds a recipe and an ingredient without accents, and takes the link", async () => {
    fakeServer({
      "GET /me": { body: me },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false, tasks: false } },
      "GET /kitchen/open-on": { body: { openOn: null, options: [] } },
      "GET /kitchen/recipes": {
        body: [
          { id: "r1", name: "Crème brûlée" },
          { id: "r2", name: "Tomato soup" },
        ],
      },
      "GET /kitchen/ingredients": {
        body: [
          { id: "i1", name: "Creme fraiche" },
          { id: "i2", name: "Salt" },
        ],
      },
    });
    render(
      <AppearanceProvider>
        <App />
      </AppearanceProvider>,
    );
    await waitFor(() => expect(document.querySelector(".fc-app nav, .fc-sidebar, nav")).toBeTruthy());
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const box = await screen.findByLabelText("Type a recipe, an ingredient or a screen", {}, { timeout: 10_000 });
    fireEvent.change(box, { target: { value: "creme" } });
    const find = within(screen.getByRole("dialog", { name: "Find and go" }));
    const link = await find.findByRole("link", { name: /Crème brûlée/ });
    expect(link.getAttribute("href")).toBe("#recipes/r1");
    expect(find.getByRole("link", { name: /Creme fraiche/ }).getAttribute("href")).toBe("#prices/i1");
    expect(find.queryByRole("link", { name: /Tomato soup/ })).toBeNull();
    fireEvent.change(box, { target: { value: "zzz" } });
    await waitFor(() => expect(find.getByText("Nothing with that name.")).toBeTruthy());
  }, 20_000);

  it("is a search bar on Home and finds the screens and settings of the menus", async () => {
    window.location.hash = "#home";
    fakeServer({
      "GET /me": { body: me },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false, tasks: false } },
      "GET /kitchen/open-on": { body: { openOn: null, options: [] } },
      "GET /kitchen/recipes": { body: [] },
      "GET /kitchen/ingredients": { body: [] },
    });
    render(
      <AppearanceProvider>
        <App />
      </AppearanceProvider>,
    );
    const bar = await screen.findByLabelText("Find a screen, setting or recipe", {}, { timeout: 10_000 });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Nothing is listed until the box is used; a click or focus opens the dropdown with every screen, and Escape closes it.
    expect(screen.queryByRole("link", { name: /Suppliers/ })).toBeNull();
    fireEvent.focus(bar);
    expect((await screen.findByRole("link", { name: /Suppliers/ })).closest(".fc-findbar__list")).toBeTruthy();
    fireEvent.keyDown(bar, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("link", { name: /Suppliers/ })).toBeNull());
    fireEvent.change(bar, { target: { value: "supplier" } });
    const link = await screen.findByRole("link", { name: /Suppliers/ });
    expect(link.getAttribute("href")).toBe("#prices/vendors");
    // A screen carries no label beside its name.
    expect(link.textContent).toBe("Suppliers");
  }, 20_000);
});
