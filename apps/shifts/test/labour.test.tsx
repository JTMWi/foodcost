import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dateName, dayName } from "../src/days.ts";
import { Roster } from "../src/screens/Roster.tsx";
import { fakeServer } from "./server.ts";

/* The wage estimate above the week. 4 January 2027 is a Monday. The server works the figures out; the screen only words them. */
const owner = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };
const week = {
  minutes: 1230,
  openMinutes: 180,
  cents: 31218,
  hidden: false,
  noWage: 1,
  days: [
    { day: "2027-01-04", cents: 20250 },
    { day: "2027-01-05", cents: null },
  ],
};
const routes = (labour: object = week, mayChange = true) => ({
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  "GET /kitchen/positions": { body: [] },
  "GET /kitchen/people": { body: { people: [] } },
  "GET /kitchen/roster": { body: { shifts: [] } },
  "GET /kitchen/roster/hours": { body: { people: [] } },
  "GET /kitchen/roster/templates": { body: { templates: [] } },
  "GET /kitchen/roster/labour": { body: labour },
  "GET /kitchen/roster/labour/markups": { body: { markups: { OTH: 35 }, mayChange } },
  "PUT /kitchen/roster/labour/markups": { body: { markups: {} } },
});

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the wage estimate of a week", () => {
  it("says hours and about how much, what it leaves out, and that it is an estimate", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-06" go={vi.fn()} />);
    expect(await screen.findByText("Planned this week: 20 h 30, about €312 in wages.")).toBeTruthy();
    expect(screen.getByText("1 person has no wage written, so the amount is too low.")).toBeTruthy();
    expect(screen.getByText("Open shifts are counted in hours only.")).toBeTruthy();
    expect(screen.getByText(`${dayName("2027-01-04")}: €203`)).toBeTruthy();
    expect(screen.getByText(/not payroll/)).toBeTruthy();
    expect(server.calls.find((c) => c.path.startsWith("/kitchen/roster/labour?"))?.path).toBe(
      "/kitchen/roster/labour?day=2027-01-04&siteId=s1",
    );
  });

  it("gives hours only when the amount is left out", async () => {
    fakeServer(routes({ ...week, cents: null, hidden: true, noWage: 0, openMinutes: 0, days: [] }));
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Planned this week: 20 h 30.")).toBeTruthy();
    expect(screen.getByText(/fewer than three people/)).toBeTruthy();
  });

  it("sends the mark-ups typed, an empty box as none", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    const box = await screen.findByLabelText("Student (%)");
    await waitFor(() => expect((screen.getByLabelText("Fixed staff (%)") as HTMLInputElement).value).toBe("35"));
    fireEvent.change(box, { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save mark-ups" }));
    await waitFor(() => expect(server.sent("/kitchen/roster/labour/markups").filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(server.sent("/kitchen/roster/labour/markups").find((c) => c.method === "PUT")?.body).toEqual({
      markups: { OTH: 35, STU: 6, FLX: null, EXT: null },
    });
  });

  it("asks for nothing and shows nothing to a manager the owner gave no switch", async () => {
    const server = fakeServer(routes());
    render(<Roster company={{ ...owner, role: "manager" }} view="week" day="2027-01-04" go={vi.fn()} />);
    await screen.findByRole("heading", { name: `${dateName("2027-01-04")} to ${dateName("2027-01-10")}` });
    expect(server.calls.some((c) => c.path.startsWith("/kitchen/roster/labour"))).toBe(false);
    expect(screen.queryByText(/Planned this week/)).toBeNull();
  });
});
