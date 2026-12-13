import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import type { Apps, Me } from "../src/api.ts";
import { Home } from "../src/screens/Home.tsx";
import { fakeServer } from "./server.ts";

/* Home: a greeting and the person's own shifts and hours, worked out by the server and drawn as they come. */
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const me: Me & { activeCompany: NonNullable<Me["activeCompany"]> } = {
  user: { id: "u1", name: "Ann Peeters", email: "ann@example.com", twoFactorEnabled: true },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role: "cook", currency: "EUR" },
};
const apps = (shifts: boolean): Apps => ({ kitchen: true, inventory: true, shifts, tasks: true });
const show = (a: Apps) =>
  render(
    <AppearanceProvider>
      <Home me={me} apps={a} />
    </AppearanceProvider>,
  );
const answer = {
  me: { id: "p1", name: "Ann" },
  next: { day: "2026-12-15", startMin: 17 * 60, endMin: 23 * 60, siteName: "Main kitchen" },
  clock: { status: "out", since: null, todayMin: 0 },
  week: { from: "2026-12-14", to: "2026-12-20", workedMin: 450, unapprovedMin: 450, plannedMin: 1440 },
  month: { workedMin: 1875, unapprovedMin: 450 },
  year: { year: 2026, workedMin: 7200, unapprovedMin: 210 },
  tasks: { open: 2 },
  canClock: true,
};

describe("Home", () => {
  it("greets by first name and shows next shift, clock and hours for the week, month and year", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 14, 9, 0) });
    const server = fakeServer({ "GET /kitchen/my/home": { body: answer } });
    show(apps(true));
    expect(await screen.findByText("Next shift")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Good morning, Ann." })).toBeTruthy();
    expect(screen.getByText(/17:00 to 23:00\. At Main kitchen/)).toBeTruthy();
    expect(screen.getByText("Not clocked in")).toBeTruthy();
    // 450 min = 7 h 30; planned 1440 min = 24 h; month 1875 min = 31 h 15 min; year 7200 min = 120 h.
    expect(screen.getByText("7 h 30 min")).toBeTruthy();
    expect(screen.getByText(/Clocked this week, 24 h planned/)).toBeTruthy();
    expect(screen.getByText("31 h 15 min")).toBeTruthy();
    expect(screen.getByText("120 h")).toBeTruthy();
    expect(screen.getByText("3 h 30 min not yet approved")).toBeTruthy();
    expect(screen.getByText("2 tasks still open today")).toBeTruthy();
    // The phone's own day is sent, not an id of anyone.
    expect(server.sent("/kitchen/my/home")[0]?.path).toBe("/kitchen/my/home?today=2026-12-14");
  });

  it("shows only the greeting for a login with no staff record", async () => {
    const server = fakeServer({ "GET /kitchen/my/home": { body: { me: null } } });
    show(apps(true));
    await vi.waitFor(() => expect(server.sent("/kitchen/my/home")).toHaveLength(1));
    expect(screen.queryByText("Next shift")).toBeNull();
    expect(screen.queryByText("This month")).toBeNull();
  });

  it("asks for nothing and points to the tabs when shift planning is off", async () => {
    const server = fakeServer({});
    show(apps(false));
    expect(await screen.findByText(/Recipes, prices, the menu and stock are on the tabs below/)).toBeTruthy();
    expect(server.calls).toHaveLength(0);
  });
});
