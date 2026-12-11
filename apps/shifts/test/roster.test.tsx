import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dateName, dayName } from "../src/days.ts";
import type { Shift } from "../src/roster.ts";
import { hoursText, Roster } from "../src/screens/Roster.tsx";
import { fakeServer } from "./server.ts";

/* The roster of a week: what a planner sees, filters, publishes and copies. 4 January 2027 is a Monday. */
const owner = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };
const sites = [
  { id: "s1", name: "Main" },
  { id: "s2", name: "Bar" },
];
const positions = [
  { id: "c1", name: "Cook" },
  { id: "c2", name: "Server" },
];
const people = [
  { id: "p1", name: "Ann", contract: { kind: "fixed" } },
  { id: "p2", name: "Bob", contract: { kind: "student" } },
];
const shift = (id: string, patch: Partial<Shift>): Shift => ({
  id,
  siteId: "s1",
  positionId: null,
  staffId: null,
  day: "2027-01-04",
  startMin: 0,
  endMin: 0,
  breakMin: 0,
  note: null,
  start: "09:00",
  end: "12:00",
  minutes: 180,
  seriesId: null,
  state: "same",
  told: null,
  ...patch,
});
const week = [
  shift("a", { staffId: "p1", positionId: "c1", start: "18:00", end: "23:00", seriesId: "r1" }),
  shift("b", { day: "2027-01-05", positionId: "c2", note: "Terrace", state: "never" }),
  shift("c", { day: "2027-01-06", staffId: "p2", positionId: "c1", start: "10:00", end: "14:00", state: "changed" }),
  shift("d", { day: "2027-01-06", staffId: "gone", start: "12:00", end: "15:00", state: "removed" }),
];
const hours = [
  // 15 h 30 planned on a contract of 20 hours; 10 hours planned on one of 8.
  { staffId: "p1", minutes: 930, shifts: 3, contractMinutes: 1200, overMinutes: -270 },
  { staffId: "p2", minutes: 600, shifts: 1, contractMinutes: 480, overMinutes: 120 },
];
const routes = (shifts: Shift[] = week) => ({
  "GET /kitchen/sites": { body: sites },
  "GET /kitchen/positions": { body: positions },
  "GET /kitchen/people": { body: { people } },
  "GET /kitchen/roster": { body: { shifts } },
  "GET /kitchen/roster/hours": { body: { people: shifts.length ? hours : [] } },
});
const dayOf = (iso: string) => within(screen.getByRole("region", { name: dayName(iso) }));

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the roster of a week", () => {
  it("shows each day's shifts with who, what and whether staff know", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-06" go={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: `${dateName("2027-01-04")} to ${dateName("2027-01-10")}` })).toBeTruthy();
    await waitFor(() => expect(dayOf("2027-01-04").getByRole("link", { name: /18:00–23:00/ }).textContent).toMatch(/Ann · Cook/));
    expect(dayOf("2027-01-04").getByRole("link", { name: /18:00–23:00/ }).textContent).not.toMatch(/Not published|Changed|Taken off/);
    expect(dayOf("2027-01-05").getByRole("link", { name: /09:00–12:00/ }).textContent).toMatch(
      /Open shift · Server · Terrace.*Not published$/,
    );
    expect(dayOf("2027-01-06").getByRole("link", { name: /10:00–14:00/ }).textContent).toMatch(/Bob · Cook.*Changed$/);
    expect(dayOf("2027-01-06").getByRole("link", { name: /12:00–15:00/ }).textContent).toMatch(/Someone who left.*Taken off$/);
    expect(dayOf("2027-01-07").getByText("No shifts")).toBeTruthy();
    expect(screen.getAllByRole("region")).toHaveLength(7);
    // The whole week of the first site, from its Monday.
    expect(server.calls.find((c) => c.path.startsWith("/kitchen/roster?"))?.path).toBe(
      "/kitchen/roster?from=2027-01-04&to=2027-01-10&siteId=s1",
    );
    expect(server.calls.find((c) => c.path.startsWith("/kitchen/roster/hours"))?.path).toBe("/kitchen/roster/hours?day=2027-01-04");
    expect(screen.getByRole("status").textContent).toBe(
      "Not published yet: 1 new, 1 changed, 1 taken off. Staff see none of this until you publish.",
    );
    expect(
      dayOf("2027-01-08")
        .getByRole("link", { name: `Add a shift on ${dayName("2027-01-08")}` })
        .getAttribute("href"),
    ).toBe("#roster/shift/new/2027-01-08");
  });

  it("adds up the week's hours against the contract and marks who is over", async () => {
    fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("15 h 30")).toBeTruthy();
    expect(screen.getByText("20 h a week on the contract")).toBeTruthy();
    expect(screen.getByText("10 h")).toBeTruthy();
    expect(screen.getByText("8 h a week on the contract, 2 h over")).toBeTruthy();
    expect(hoursText(930)).toBe("15 h 30");
    expect(hoursText(485)).toBe("8 h 05");
    expect(hoursText(0)).toBe("0 h");
  });

  it("publishes on the second tap and says how many people have news", async () => {
    const server = fakeServer({
      ...routes(),
      "POST /kitchen/roster/publish": { body: { new: 1, changed: 1, removed: 1, staffIds: ["p1", "p2"] } },
    });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(server.sent("/kitchen/roster/publish")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell staff now" }));
    expect(await screen.findByText("Published. 2 people have something new to see.")).toBeTruthy();
    expect(server.sent("/kitchen/roster/publish")[0]!.body).toEqual({ siteId: "s1", from: "2027-01-04", to: "2027-01-10" });
    // The roster is read again after it.
    await waitFor(() => expect(server.sent("/kitchen/roster")).toHaveLength(2));
  });

  it("combines the filters and remembers them", async () => {
    fakeServer(routes());
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Position"), { target: { value: "c1" } });
    expect(dayOf("2027-01-05").getByText("No shifts fit the filters")).toBeTruthy();
    expect(dayOf("2027-01-04").getAllByRole("link", { name: /–/ })).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Person"), { target: { value: "p2" } });
    expect(dayOf("2027-01-04").getByText("No shifts fit the filters")).toBeTruthy();
    expect(dayOf("2027-01-06").getAllByRole("link", { name: /–/ })).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: "fixed" } });
    expect(screen.queryAllByRole("link", { name: /–/ })).toHaveLength(0);
    // What is hidden still waits to be published.
    expect(screen.getByRole("status").textContent).toMatch(/1 new, 1 changed, 1 taken off/);
    expect(JSON.parse(window.localStorage.getItem("shifts.roster.filters")!)).toEqual({
      positionId: "c1",
      who: "p2",
      kind: "fixed",
      repeat: "",
    });

    first.unmount();
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Filters (some shifts are hidden)")).toBeTruthy();
    expect((screen.getByLabelText("Person") as HTMLSelectElement).value).toBe("p2");
    fireEvent.click(screen.getByRole("button", { name: "Show all shifts" }));
    await waitFor(() => expect(screen.getAllByRole("link", { name: /–/ })).toHaveLength(4));
    fireEvent.change(screen.getByLabelText("One-off or repeating"), { target: { value: "repeat" } });
    expect(screen.getAllByRole("link", { name: /–/ }).map((a) => a.getAttribute("href"))).toEqual(["#roster/shift/a"]);
    fireEvent.change(screen.getByLabelText("One-off or repeating"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Person"), { target: { value: "open" } });
    expect(screen.getAllByRole("link", { name: /–/ }).map((a) => a.getAttribute("href"))).toEqual(["#roster/shift/b"]);
  });

  it("moves a week at a time, or a day in the day view", async () => {
    const server = fakeServer(routes());
    const go = vi.fn();
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Later" }));
    fireEvent.click(screen.getByRole("button", { name: "Earlier" }));
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    fireEvent.click(await screen.findByRole("link", { name: /18:00–23:00/ }));
    expect(go.mock.calls.map((c) => c[0])).toEqual([
      "roster/week/2027-01-11",
      "roster/week/2026-12-28",
      "roster/day/2027-01-04",
      "roster/shift/a",
    ]);

    first.unmount();
    go.mockClear();
    server.calls.length = 0;
    render(<Roster company={owner} view="day" day="2027-01-06" go={go} />);
    expect(await screen.findByRole("heading", { name: dateName("2027-01-06") })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(1));
    expect(server.calls.find((c) => c.path.startsWith("/kitchen/roster?"))?.path).toBe(
      "/kitchen/roster?from=2027-01-06&to=2027-01-06&siteId=s1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(go.mock.calls.map((c) => c[0])).toEqual(["roster/day/2027-01-07", "roster/week/2027-01-04"]);
  });

  it("shows another site and opens with it the next time", async () => {
    const server = fakeServer(routes());
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Site"), { target: { value: "s2" } });
    await waitFor(() => expect(server.calls.some((c) => c.path === "/kitchen/roster?from=2027-01-04&to=2027-01-10&siteId=s2")).toBe(true));
    first.unmount();
    server.calls.length = 0;
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    await waitFor(() => expect(server.sent("/kitchen/roster")).toHaveLength(1));
    expect(server.sent("/kitchen/roster")[0]!.path).toMatch(/siteId=s2$/);
  });

  it("offers to copy last week into an empty week", async () => {
    const server = fakeServer({ ...routes([]), "POST /kitchen/roster/copy-week": { status: 201, body: { copied: 3, open: 1 } } });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy last week" }));
    expect(
      await screen.findByText(
        "3 shifts copied. They are not published yet. 1 of them became an open shift, because the person already works then.",
      ),
    ).toBeTruthy();
    expect(server.sent("/kitchen/roster/copy-week")[0]!.body).toEqual({ siteId: "s1", from: "2026-12-28", to: "2027-01-04" });
  });

  it("says so when there was nothing to copy, and shows the server's reason when a publish fails", async () => {
    fakeServer({
      ...routes([]),
      "POST /kitchen/roster/copy-week": { status: 201, body: { copied: 0, open: 0 } },
    });
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy last week" }));
    expect(await screen.findByText("Last week has no shifts at this site, so nothing was copied.")).toBeTruthy();
    first.unmount();
    fakeServer({ ...routes(), "POST /kitchen/roster/publish": { status: 403, body: { error: "Your role can't do that." } } });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell staff now" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Your role can't do that.");
  });

  it("gives someone who only reads the same week without anything to change", async () => {
    fakeServer({
      ...routes(),
      "GET /kitchen/people": { body: { people: people.map(({ contract: _c, ...p }) => p) } },
      "GET /kitchen/roster/hours": {
        body: { people: [{ staffId: "p1", minutes: 930, shifts: 3, contractMinutes: null, overMinutes: null }] },
      },
    });
    render(<Roster company={{ ...owner, role: "viewer" }} view="week" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("18:00–23:00")).toBeTruthy();
    expect(dayOf("2027-01-04").getByText("18:00–23:00")).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy last week" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Not published yet: 1 new, 1 changed, 1 taken off.");
    // No contracts in a reader's answers: no contract filter, and the hours stand alone.
    expect(screen.queryByLabelText("Contract")).toBeNull();
    expect(screen.getByText("15 h 30")).toBeTruthy();
    expect(screen.getByText("3 shifts")).toBeTruthy();
  });

  it("prints the week", async () => {
    fakeServer(routes());
    const print = vi.fn();
    vi.stubGlobal("print", print);
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledOnce();
  });

  it("asks for a site before anything else", async () => {
    fakeServer({ ...routes(), "GET /kitchen/sites": { body: [] } });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Add a site first: a roster is planned per site.")).toBeTruthy();
  });
});
