import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dateName, dayName } from "../src/days.ts";
import type { Shift } from "../src/roster.ts";
import { rememberTemplates, standardTemplate } from "@foodcost/ui";
import { hoursText, Roster } from "../src/screens/Roster.tsx";
import { fakeServer } from "./server.ts";

/* The roster of a week: what a planner sees, filters, publishes and copies. 4 January 2027 is a Monday. */
const owner = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };
const sites = [
  { id: "s1", name: "Main" },
  { id: "s2", name: "Bar" },
];
const positions = [
  { id: "c1", name: "Cook", color: 4 },
  { id: "c2", name: "Server", color: 7 },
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
  "GET /kitchen/roster/templates": { body: { templates: [] } },
  "GET /kitchen/roster/labour": { body: { minutes: 0, openMinutes: 0, cents: null, hidden: false, noWage: 0, days: [] } },
  "GET /kitchen/roster/labour/markups": { body: { markups: {}, mayChange: false } },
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
    // A shift has an edge in its position's colour; the edge is dashed while staff were not told. "Not published" is no
    // longer written on the shift for the eye: the words are there only for whoever can't see the edge.
    const edgeOf = (day: string, times: RegExp) =>
      dayOf(day).getByRole("link", { name: times }).closest(".sh-shift")!.className.replace(" sh-shiftrow", "");
    expect(edgeOf("2027-01-04", /18:00–23:00/)).toBe("sh-shift sh-pos--4");
    expect(edgeOf("2027-01-05", /09:00–12:00/)).toBe("sh-shift sh-pos--7 sh-shift--draft");
    expect(edgeOf("2027-01-06", /10:00–14:00/)).toBe("sh-shift sh-pos--4 sh-shift--draft");
    expect(edgeOf("2027-01-06", /12:00–15:00/)).toBe("sh-shift sh-shift--draft");
    expect(dayOf("2027-01-05").getByText("Not published").className).toBe("fc-visually-hidden");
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

  it("keeps the week buttons, Publish and the check result in the bar at the top, and marks a shift a check stops", async () => {
    fakeServer({
      ...routes(),
      "GET /kitchen/roster/checks": {
        body: {
          checked: true,
          blocked: 1,
          overrides: [],
          findings: [
            {
              check: "rest",
              level: "block",
              overridden: false,
              shiftId: "a",
              staffId: "p1",
              day: "2027-01-04",
              message: "Too little rest.",
            },
            { check: "rest", level: "block", overridden: true, shiftId: "c", staffId: "p2", day: "2027-01-06", message: "Let through." },
            { check: "hours", level: "warn", overridden: false, shiftId: "b", staffId: "", day: "2027-01-05", message: "A warning." },
          ],
        },
      },
    });
    const { container } = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    const bar = within((await screen.findByRole("button", { name: "Publish" })).closest(".fc-header__action-menu") as HTMLElement);
    expect(bar.getByRole("button", { name: "Earlier" })).toBeTruthy();
    expect(bar.getByRole("button", { name: "Later" })).toBeTruthy();
    // Publish is the one filled button of the bar.
    expect(bar.getByRole("button", { name: "Publish" }).className).toBe("fc-button");
    await waitFor(() => expect(container.querySelector(".fc-header__action-menu")!.textContent).toMatch(/1 shift/));
    // Only the shift a check stops is marked: not one that was let through, not one with a warning.
    expect(dayOf("2027-01-04").getByText(/Stopped by a check/)).toBeTruthy();
    expect(screen.getAllByText(/Stopped by a check/)).toHaveLength(1);
  });

  it("tells what to declare to the RSZ right after a publish, with the way to the list", async () => {
    const go = vi.fn();
    const server = fakeServer({
      ...routes(),
      "POST /kitchen/roster/publish": { body: { new: 2, changed: 0, removed: 0, staffIds: ["p1"] } },
      "GET /kitchen/dimona": {
        body: {
          lines: [
            { status: "todo", draft: false },
            { status: "change", draft: false },
            { status: "filed", draft: false },
            { status: "todo", draft: true },
          ],
          missingNumbers: [],
        },
      },
    });
    render(<Roster company={owner} view="week" day="2027-01-04" go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell staff now" }));
    expect(await screen.findByText("2 Dimona lines to file or change for what you just published.")).toBeTruthy();
    expect(server.sent("/kitchen/dimona")[0]!.path).toBe("/kitchen/dimona?from=2027-01-04&to=2027-01-10");
    fireEvent.click(screen.getByRole("button", { name: "Open the Dimona list" }));
    expect(go).toHaveBeenCalledWith("dimona/2027-01-04");
  });

  it("says nothing of Dimona when nothing is to be declared, or nobody was told", async () => {
    const quiet = fakeServer({
      ...routes(),
      "POST /kitchen/roster/publish": { body: { new: 1, changed: 0, removed: 0, staffIds: ["p1"] } },
      "GET /kitchen/dimona": { body: { lines: [{ status: "filed", draft: false }], missingNumbers: [] } },
    });
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell staff now" }));
    await screen.findByText("Published. 1 person has something new to see.");
    await waitFor(() => expect(quiet.sent("/kitchen/dimona")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Open the Dimona list" })).toBeNull();
    first.unmount();
    const nobody = fakeServer({
      ...routes(),
      "POST /kitchen/roster/publish": { body: { new: 0, changed: 0, removed: 0, staffIds: [] } },
    });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell staff now" }));
    await screen.findByText(/^Published\./);
    expect(nobody.sent("/kitchen/dimona")).toHaveLength(0);
  });

  it("puts the site, the view and the filters under the action menu when the business's template says so", async () => {
    fakeServer(routes());
    const standard = standardTemplate("staff");
    rememberTemplates({
      staff: { ...standard, pages: { ...standard.pages, list: { filters: ["filterRow"], body: ["content"], sidePanel: [], foot: [] } } },
    });
    try {
      render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
      const site = await screen.findByLabelText("Site");
      expect(site.closest(".fc-arr__filters")).toBeTruthy();
      expect(screen.getByRole("group", { name: "View" }).closest(".fc-arr__filters")).toBeTruthy();
      expect(screen.getByLabelText("Position").closest(".fc-arr__filters")).toBeTruthy();
      // The week itself stays in the body.
      await waitFor(() => expect(dayOf("2027-01-04").getAllByRole("link", { name: /–/ }).length).toBeGreaterThan(0));
      expect(dayOf("2027-01-04").getAllByRole("link", { name: /–/ })[0]!.closest("main.fc-body")).toBeTruthy();
    } finally {
      rememberTemplates({});
    }
  });

  it("combines the filters and remembers them", async () => {
    fakeServer(routes());
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Position"), { target: { value: "c1" } });
    // The filters show before the week's shifts have come; wait for them, not for luck.
    await waitFor(() => expect(dayOf("2027-01-04").getAllByRole("link", { name: /–/ }).length).toBeGreaterThan(0));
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
    expect(go.mock.calls.map((c) => c[0])).toEqual(["roster/day/2027-01-07", "roster/week/2027-01-06"]);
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
    expect(screen.queryByRole("button", { name: "Staffing needs" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Requests and days off/ })).toBeNull();
    expect(screen.queryByText("Templates")).toBeNull();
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

  it("marks a public holiday and what a day is short of", async () => {
    fakeServer({
      ...routes([]),
      "GET /kitchen/roster": {
        body: {
          shifts: [],
          holidays: [{ day: "2027-01-01", name: "New Year's Day" }],
          short: [{ day: "2027-01-01", positionId: "c1", needed: 2, planned: 1 }],
        },
      },
    });
    render(<Roster company={owner} view="week" day="2027-01-01" go={vi.fn()} />);
    expect(await screen.findByText("New Year's Day")).toBeTruthy();
    expect(dayOf("2027-01-01").getByText("New Year's Day")).toBeTruthy();
    expect(dayOf("2027-01-01").getByText("Short: Cook, 1 of 2 planned")).toBeTruthy();
    expect(dayOf("2026-12-31").queryByText(/^Short/)).toBeNull();
  });

  it("shows a month as a calendar of days, and publishes the month itself", async () => {
    const server = fakeServer({
      ...routes(),
      "GET /kitchen/roster": {
        body: {
          shifts: week,
          holidays: [{ day: "2027-01-01", name: "New Year's Day" }],
          short: [{ day: "2027-01-01", positionId: "c1", needed: 1, planned: 0 }],
        },
      },
      "POST /kitchen/roster/publish": { body: { staffIds: [] } },
    });
    const go = vi.fn();
    render(<Roster company={owner} view="month" day="2027-01-15" go={go} />);
    expect(await screen.findByRole("heading", { name: "January 2027" })).toBeTruthy();
    // Whole weeks: Monday 28 December to Sunday 31 January is five of them.
    expect(await screen.findAllByRole("gridcell")).toHaveLength(35);
    expect(server.sent("/kitchen/roster")[0]!.path).toBe("/kitchen/roster?from=2026-12-28&to=2027-01-31&siteId=s1");
    expect(server.sent("/kitchen/roster/hours")).toHaveLength(0);
    const cell = (iso: string) => screen.getByRole("gridcell", { name: new RegExp(`^${dayName(iso)}:`) });
    expect(cell("2027-01-04").getAttribute("aria-label")).toBe(`${dayName("2027-01-04")}: 1 shift`);
    expect(cell("2027-01-05").getAttribute("aria-label")).toBe(`${dayName("2027-01-05")}: 1 shift, 1 open, 1 not published`);
    // One shift changed and one taken off: one shift of work, two things to publish.
    expect(cell("2027-01-06").getAttribute("aria-label")).toBe(`${dayName("2027-01-06")}: 1 shift, 2 not published`);
    expect(cell("2027-01-01").getAttribute("aria-label")).toBe(`${dayName("2027-01-01")}: No shifts, Short, New Year's Day`);
    expect(cell("2026-12-28").className).toContain("sh-cell--outside");
    expect(cell("2027-01-04").className).not.toContain("sh-cell--outside");
    fireEvent.click(cell("2027-01-05"));
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    fireEvent.click(screen.getByRole("button", { name: "Earlier" }));
    expect(go.mock.calls.map((c) => c[0])).toEqual(["roster/day/2027-01-05", "roster/month/2027-02-01", "roster/month/2026-12-01"]);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, tell staff now" }));
    expect(await screen.findByText(/^Published\. Only open shifts changed/)).toBeTruthy();
    expect(server.sent("/kitchen/roster/publish")[0]!.body).toEqual({ siteId: "s1", from: "2027-01-01", to: "2027-01-31" });
  });

  it("shows a quarter as a list of weeks with what each holds", async () => {
    const server = fakeServer(routes());
    const go = vi.fn();
    render(<Roster company={owner} view="quarter" day="2027-02-10" go={go} />);
    expect(await screen.findByRole("heading", { name: `${dateName("2027-01-01")} to ${dateName("2027-03-31")}` })).toBeTruthy();
    // 28 December to 4 April: fourteen weeks.
    await waitFor(() => expect(screen.getAllByRole("link", { name: / to / })).toHaveLength(14));
    expect(server.sent("/kitchen/roster")[0]!.path).toBe("/kitchen/roster?from=2026-12-28&to=2027-04-04&siteId=s1");
    const first = screen.getAllByRole("link", { name: / to / })[1]!;
    // Three shifts of three hours still planned, one open; three things wait for a publish.
    expect(first.textContent).toMatch(/3 shifts · 1 open · 3 not published.*9 h$/);
    expect(screen.getAllByRole("link", { name: / to / })[2]!.textContent).toMatch(/No shifts$/);
    fireEvent.click(first);
    expect(go).toHaveBeenCalledWith("roster/week/2027-01-04");
  });

  it("keeps a day as a template, and lays it over an empty day", async () => {
    const busy = { id: "t2", siteId: "s1", name: "Busy day", kind: "day", shifts: 2 };
    const server = fakeServer({ ...routes(), "POST /kitchen/roster/templates": { status: 201, body: busy } });
    const first = render(<Roster company={owner} view="day" day="2027-01-04" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Name for this day as a template"), { target: { value: "Busy day" } });
    fireEvent.click(screen.getByRole("button", { name: "Save this day as a template" }));
    expect(await screen.findByText("This day is kept as the template Busy day.")).toBeTruthy();
    expect(server.sent("/kitchen/roster/templates").find((c) => c.method === "POST")!.body).toEqual({
      siteId: "s1",
      name: "Busy day",
      from: "2027-01-04",
      kind: "day",
    });
    first.unmount();
    const empty = fakeServer({
      ...routes([]),
      "GET /kitchen/roster/templates": { body: { templates: [busy] } },
      "POST /kitchen/roster/templates/t2/use": { status: 201, body: { copied: 2, open: 0 } },
    });
    render(<Roster company={owner} view="day" day="2027-01-13" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Use Busy day" }));
    expect(await screen.findByText("2 shifts copied. They are not published yet.")).toBeTruthy();
    expect(empty.sent("/kitchen/roster/templates")[0]!.path).toBe("/kitchen/roster/templates?siteId=s1&kind=day");
    expect(empty.sent("/kitchen/roster/templates/t2/use")[0]!.body).toEqual({ to: "2027-01-13" });
  });

  it("keeps a month as a template, and offers templates only for a day, a week or a month", async () => {
    const server = fakeServer({
      ...routes(),
      "POST /kitchen/roster/templates": { status: 201, body: { id: "t3", siteId: "s1", name: "March", kind: "month", shifts: 3 } },
    });
    const first = render(<Roster company={owner} view="month" day="2027-01-13" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Name for this month as a template"), { target: { value: "March" } });
    fireEvent.click(screen.getByRole("button", { name: "Save this month as a template" }));
    expect(await screen.findByText("This month is kept as the template March.")).toBeTruthy();
    expect(server.sent("/kitchen/roster/templates").find((c) => c.method === "POST")!.body).toMatchObject({
      kind: "month",
      from: "2027-01-01",
    });
    first.unmount();
    const q = fakeServer(routes());
    render(<Roster company={owner} view="quarter" day="2027-01-13" go={vi.fn()} />);
    await screen.findByRole("heading", { name: /2027|Jan/ });
    expect(q.sent("/kitchen/roster/templates")).toHaveLength(0);
    expect(screen.queryByText(/templates$/i)).toBeNull();
  });

  it("keeps a week as a template, and lays a template over an empty week", async () => {
    const winter = { id: "t1", siteId: "s1", name: "Winter", kind: "week", shifts: 3 };
    const server = fakeServer({ ...routes(), "POST /kitchen/roster/templates": { status: 201, body: winter } });
    const first = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Name for this week as a template"), { target: { value: "Winter" } });
    // A week with shifts can be kept, not filled from a template.
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save this week as a template" }));
    expect(await screen.findByText("This week is kept as the template Winter.")).toBeTruthy();
    expect(server.sent("/kitchen/roster/templates").find((c) => c.method === "POST")!.body).toEqual({
      siteId: "s1",
      name: "Winter",
      from: "2027-01-04",
      kind: "week",
    });
    first.unmount();

    const empty = fakeServer({
      ...routes([]),
      "GET /kitchen/roster/templates": { body: { templates: [winter] } },
      "POST /kitchen/roster/templates/t1/use": { status: 201, body: { copied: 3, open: 0 } },
      "DELETE /kitchen/roster/templates/t1": { body: {} },
    });
    render(<Roster company={owner} view="week" day="2027-01-13" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Use Winter" }));
    expect(await screen.findByText("3 shifts copied. They are not published yet.")).toBeTruthy();
    expect(empty.sent("/kitchen/roster/templates/t1/use")[0]!.body).toEqual({ to: "2027-01-11" });
    expect(empty.sent("/kitchen/roster/templates")[0]!.path).toBe("/kitchen/roster/templates?siteId=s1&kind=week");
    fireEvent.click(screen.getByRole("button", { name: "Delete Winter" }));
    expect(empty.calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete Winter" }));
    expect(await screen.findByText("The template Winter is deleted.")).toBeTruthy();
    expect(empty.calls.find((c) => c.method === "DELETE")!.path).toBe("/kitchen/roster/templates/t1");
  });

  it("draws who is away apart from what people would like, and flags a shift planned over a can't-work", async () => {
    fakeServer({
      ...routes([
        shift("a", { day: "2027-01-05", staffId: "p1", start: "10:00", end: "14:00" }),
        shift("b", { day: "2027-01-05", staffId: "p1", start: "15:00", end: "20:00" }),
      ]),
      "GET /kitchen/roster": {
        body: {
          shifts: [
            shift("a", { day: "2027-01-05", staffId: "p1", start: "10:00", end: "14:00", startMin: 600, endMin: 840 }),
            shift("b", { day: "2027-01-05", staffId: "p1", start: "15:00", end: "20:00", startMin: 900, endMin: 1200 }),
          ],
          marks: [
            { staffId: "p1", day: "2027-01-05", kind: "unavailable", startMin: 540, endMin: 720, note: null },
            { staffId: "p2", day: "2027-01-06", kind: "available", startMin: null, endMin: null, note: null },
          ],
          timeOff: [{ id: "t1", staffId: "p2", from: "2027-01-07", to: "2027-01-07", status: "approved" }],
        },
      },
    });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    await screen.findByText("10:00–14:00");
    // Said they can't work 09:00 to 12:00, and off all day, are hatched; "would like to work" is not.
    expect(dayOf("2027-01-05").getByText("Can't work: Ann (09:00–12:00)").className).toContain("sh-mark--away");
    expect(dayOf("2027-01-07").getByText("Off: Bob").className).toContain("sh-mark--away");
    expect(dayOf("2027-01-06").getByText("Would like to work: Bob").className).not.toContain("sh-mark--away");
    // Only the shift that overlaps 09:00 to 12:00 is flagged.
    expect(dayOf("2027-01-05").getByRole("link", { name: /^10:00–14:00/ }).textContent).toContain("Said they can't work");
    expect(dayOf("2027-01-05").getByRole("link", { name: /^15:00–20:00/ }).textContent).not.toContain("Said they can't work");
  });

  it("shows what people said about a day, who is off, and who asks for an open shift", async () => {
    const go = vi.fn();
    fakeServer({
      ...routes(),
      "GET /kitchen/roster": {
        body: {
          shifts: week,
          waiting: 3,
          marks: [
            { staffId: "p1", day: "2027-01-05", kind: "unavailable", startMin: 540, endMin: 720, note: null },
            { staffId: "p2", day: "2027-01-05", kind: "unavailable", startMin: null, endMin: null, note: null },
            { staffId: "p2", day: "2027-01-06", kind: "available", startMin: null, endMin: null, note: null },
          ],
          timeOff: [
            { id: "t1", staffId: "p1", from: "2027-01-07", to: "2027-01-08", status: "approved" },
            { id: "t2", staffId: "p2", from: "2027-01-08", to: "2027-01-08", status: "asked" },
          ],
          requests: [
            { id: "r1", shiftId: "b", staffId: "p1", status: "asked" },
            { id: "r2", shiftId: "b", staffId: "p2", status: "asked" },
          ],
        },
      },
    });
    render(<Roster company={owner} view="week" day="2027-01-04" go={go} />);
    await screen.findByText("18:00–23:00");
    expect(dayOf("2027-01-05").getByText("Can't work: Ann (09:00–12:00), Bob")).toBeTruthy();
    expect(dayOf("2027-01-06").getByText("Would like to work: Bob")).toBeTruthy();
    expect(dayOf("2027-01-07").getByText("Off: Ann")).toBeTruthy();
    expect(dayOf("2027-01-08").getByText("Off: Ann")).toBeTruthy();
    expect(dayOf("2027-01-08").getByText("Asked to be off: Bob")).toBeTruthy();
    expect(dayOf("2027-01-04").queryByText(/^(Off|Can't work|Asked)/)).toBeNull();
    expect(dayOf("2027-01-05").getByRole("link", { name: /^09:00–12:00/ }).textContent).toContain("2 people ask for it");
    // What waits is counted by the server, over every day.
    fireEvent.click(screen.getByRole("button", { name: "Requests and days off (3 waiting)" }));
    expect(go).toHaveBeenCalledWith("roster/asks");
  });

  it("leads a planner to the staffing needs", async () => {
    fakeServer(routes());
    const go = vi.fn();
    render(<Roster company={owner} view="week" day="2027-01-04" go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Staffing needs" }));
    expect(go).toHaveBeenCalledWith("roster/needs");
  });

  it("asks for a site before anything else", async () => {
    fakeServer({ ...routes(), "GET /kitchen/sites": { body: [] } });
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Add a site first: a roster is planned per site.")).toBeTruthy();
  });
});
