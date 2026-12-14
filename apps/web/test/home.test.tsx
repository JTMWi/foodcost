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

  it("shows a planner's counts with links, and nothing for a part that is empty", async () => {
    fakeServer({
      "GET /kitchen/my/home": { body: answer },
      "GET /kitchen/my/home/planner": {
        body: {
          planner: {
            board: { in: 3, break: 1, waiting: 2, late: 1, missed: 0, stillIn: 0 },
            asks: { timeOff: 2, swaps: 1, shiftRequests: 0 },
            reminders: { dimona: 0, flexiOk: 0, expiring: 0, blocked: 0 },
          },
        },
      },
    });
    show(apps(true));
    // In now = 3 in + 1 on a break.
    expect(await screen.findByText("In right now")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getByText("2 still to come, 1 late, 0 did not come")).toBeTruthy();
    expect(screen.getByText("3 answers wait for you")).toBeTruthy();
    expect(screen.getByText("Time off 2, swaps 1, open shift requests 0")).toBeTruthy();
    expect(screen.queryByText(/due soon/)).toBeNull();
    expect(screen.queryByText(/still clocked in/)).toBeNull();
  });

  it("shows what runs low, what is on order and the dishes sold today, and sends the hours the phone's day has had", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 14, 9, 30) });
    const server = fakeServer({
      "GET /kitchen/my/home": { body: answer },
      "GET /kitchen/home": {
        body: {
          kitchen: {
            low: { count: 7, names: ["Flour", "Salt", "Leeks", "Butter", "Eggs"] },
            orders: { waiting: 2, drafts: 1 },
            sold: { entries: 3, dishes: 11 },
            suppliers: { raised: 2, names: ["Metro", "Bakker Jan"] },
          },
        },
      },
    });
    show(apps(true));
    expect(await screen.findByText("7 items are running low")).toBeTruthy();
    expect(screen.getByText("Flour, Salt, Leeks, Butter, Eggs and more")).toBeTruthy();
    expect(screen.getByText("2 orders are on their way")).toBeTruthy();
    expect(screen.getByText("1 more order is made but not sent yet.")).toBeTruthy();
    expect(screen.getByText("11 dishes sold today")).toBeTruthy();
    const raised = screen.getByText("2 suppliers raised prices").closest("a");
    expect(raised?.getAttribute("href")).toBe("#prices/supplier-prices");
    expect(screen.getByText("In the last 30 days: Metro, Bakker Jan.")).toBeTruthy();
    // 09:30 is the tenth hour of the day.
    expect(server.sent("/kitchen/home")[0]?.path).toBe("/kitchen/home?hours=10");
  });

  it("shows a student's hours against the limit, planned shifts apart, and warns near and over it", async () => {
    const student = { year: 2026, limit: 650, clockedHours: 400, elsewhereHours: 100, plannedHours: 120, warn: true, over: false };
    fakeServer({ "GET /kitchen/my/home": { body: { ...answer, student, extra: { year: 2026, days: 12, limit: 50 } } } });
    show(apps(true));
    // 400 clocked + 100 elsewhere = 500 of 650; 120 more planned; the bar says the same in words.
    expect(await screen.findByText("500 of 650 h used")).toBeTruthy();
    expect(screen.getByText("400 h clocked, 100 h at other employers")).toBeTruthy();
    expect(screen.getByText("120 h more planned")).toBeTruthy();
    expect(screen.getByRole("meter", { name: "Student hours in 2026" }).getAttribute("aria-valuenow")).toBe("500");
    expect(screen.getByText(/You are close to the limit/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("12 of 50")).toBeTruthy();
  });

  it("says plainly when the planned shifts would pass the student limit", async () => {
    const student = { year: 2026, limit: 650, clockedHours: 600, elsewhereHours: 40, plannedHours: 30, warn: false, over: true };
    fakeServer({ "GET /kitchen/my/home": { body: { ...answer, student, extra: null } } });
    show(apps(true));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "With the planned shifts you pass the limit of 650 hours. Ask your manager.",
    );
    expect(screen.queryByText(/close to the limit/)).toBeNull();
  });

  it("shows only the greeting for a login with no staff record", async () => {
    const server = fakeServer({ "GET /kitchen/my/home": { body: { me: null } } });
    show(apps(true));
    await vi.waitFor(() => expect(server.sent("/kitchen/my/home")).toHaveLength(1));
    expect(screen.queryByText("Next shift")).toBeNull();
    expect(screen.queryByText("This month")).toBeNull();
  });

  it("asks only for the kitchen's counts, never for shifts, and points to the tabs when shift planning is off", async () => {
    const server = fakeServer({});
    show(apps(false));
    expect(await screen.findByText(/Recipes, prices, the menu and stock are on the tabs below/)).toBeTruthy();
    expect(server.calls.map((c) => c.path.split("?")[0])).toEqual(["/kitchen/home"]);
  });
});
