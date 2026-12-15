import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/* Someone signed in who belongs to no business: only the person who starts a new install sets one up; everyone else is told whom to ask. */
beforeEach(() => {
  window.location.hash = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

const nobody = (mayCreateCompany: boolean) => ({
  user: { id: "u1", name: "Sam Cook", email: "sam@example.com", twoFactorEnabled: false },
  companies: [],
  mayCreateCompany,
  activeCompany: null,
});
const show = () =>
  render(
    <AppearanceProvider>
      <App />
    </AppearanceProvider>,
  );

describe("signed in without a business", () => {
  it("says whom to ask instead of offering to set up a business, and signs out", async () => {
    const server = fakeServer({
      "GET /setup": { body: { needsFirstUser: false, productName: "Foodcost", startApp: "kitchen", version: "1" } },
      "GET /me": { body: nobody(false) },
      "POST /auth/sign-out": { body: { success: true } },
    });
    show();
    expect(await screen.findByRole("heading", { name: "No business" })).toBeTruthy();
    expect(screen.getByText(/Ask an owner or admin of the business for a new invitation/)).toBeTruthy();
    expect(screen.getByText("sam@example.com")).toBeTruthy();
    expect(screen.queryByLabelText("Business name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(server.sent("/auth/sign-out")).toHaveLength(1));
  });

  it("still lets the person who starts a new install set up the first business", async () => {
    fakeServer({
      "GET /setup": { body: { needsFirstUser: false, productName: "Foodcost", startApp: "kitchen", version: "1" } },
      "GET /me": { body: nobody(true) },
    });
    show();
    expect(await screen.findByLabelText(/^Business name/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "No business" })).toBeNull();
  });
});
