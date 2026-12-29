import { cleanup, render, screen, within } from "@testing-library/react";
import { setInstall } from "@foodcost/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

const me = (role: string) => ({ user: { id: "u1", name: "Ana" }, activeCompany: { id: "co1", name: "Gear Hire", role, currency: "EUR" } });

beforeEach(() => {
  window.location.hash = "";
  setInstall({ productName: "RentOut", startApp: "rental" });
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the rental app", () => {
  it("shows an owner the home screen, called RentOut, with the way to Admin", async () => {
    fakeServer({
      "GET /me": { body: me("owner") },
      "GET /kitchen/apps": { body: { rental: true } },
      "GET /rental/overview": { body: { assets: 0, bookings: 0, handoversToday: 0, returnsToday: 0, overdue: 0, requests: 0 } },
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "RentOut" })).toBeTruthy();
    expect(await screen.findByText("To hand out today: 0")).toBeTruthy();
    expect(within(screen.getByRole("navigation")).getByRole("link", { name: "Admin" }).getAttribute("href")).toBe("/#account");
  });

  it("calls the last tab You for someone who does not run the business", async () => {
    fakeServer({
      "GET /me": { body: me("cook") },
      "GET /kitchen/apps": { body: { rental: true } },
    });
    render(<App />);
    expect(await screen.findByRole("link", { name: "You" })).toBeTruthy();
  });

  it("sends someone who is signed out to the front door", async () => {
    fakeServer({ "GET /me": { status: 401, body: { error: "Sign in first." } } });
    render(<App />);
    expect((await screen.findByRole("link", { name: "Sign in" })).getAttribute("href")).toBe("/");
  });

  it("says so when rental is switched off", async () => {
    fakeServer({ "GET /me": { body: me("owner") }, "GET /kitchen/apps": { body: {} } });
    render(<App />);
    expect(await screen.findByText(/Rental is switched off/)).toBeTruthy();
  });

  it("offers whoever writes rentals the notifications page, and says plainly when the business has them off", async () => {
    fakeServer({
      "GET /me": { body: me("owner") },
      "GET /kitchen/apps": { body: { rental: true } },
      "GET /rental/overview": { body: { assets: 0, bookings: 0, handoversToday: 0, returnsToday: 0, overdue: 0, requests: 0 } },
      "GET /push": { body: { available: true, businessOn: false, publicKey: null, devices: [] } },
      "GET /push/choices": { body: { choices: { push: {} }, offered: { push: ["rentdue"] }, reminder: 0 } },
    });
    render(<App />);
    const link = await screen.findByRole("link", { name: "Notifications on this phone" });
    expect(link.getAttribute("href")).toBe("#notifications");
    window.location.hash = "notifications";
    expect(await screen.findByText(/Notifications are not switched on for this business/)).toBeTruthy();
  });
});
