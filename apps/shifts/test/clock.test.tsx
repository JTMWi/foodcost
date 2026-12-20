import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { duration, timeOfDay, type BoardRow, type MyClock, type Timesheet } from "../src/clocking.ts";
import { AttendanceScreen } from "../src/screens/Attendance.tsx";
import { ClockBoard, ClockPerson } from "../src/screens/Clock.tsx";
import { ClockCard } from "../src/screens/ClockCard.tsx";
import { MyHours, TimesheetDetail, TimesheetList } from "../src/screens/Timesheets.tsx";
import { fakeServer } from "./server.ts";

/* The clock screens: what a person does, what a manager sees and fixes. Amounts are worked by hand. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const at = (h: number, m = 0) => new Date(2027, 0, 4, h, m).getTime();
const out: MyClock = {
  me: { id: "p1", name: "Ann" },
  status: { status: "out", since: null, siteId: null, shiftId: null, day: null, workedMin: 0, todayMin: 0, forgotten: false },
  sites: [
    { id: "s1", name: "Main" },
    { id: "s2", name: "Bar" },
  ],
  openTasks: 0,
  canClock: true,
};
const inside = (patch: Partial<MyClock> = {}): MyClock => ({
  ...out,
  status: { status: "in", since: at(9, 12), siteId: "s1", shiftId: null, day: "2027-01-04", workedMin: 60, todayMin: 75, forgotten: false },
  ...patch,
});

describe("the clock card", () => {
  it("clocks in at the chosen place, then offers a break and clock out", async () => {
    let state = out;
    const server = fakeServer({
      "GET /kitchen/my/clock": () => ({ body: state }),
      "POST /kitchen/my/clock": () => {
        state = inside();
        return { body: { status: state.status } };
      },
    });
    render(<ClockCard />);
    expect(await screen.findByText("You are not clocked in.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Where are you?"), { target: { value: "s2" } });
    fireEvent.click(screen.getByRole("button", { name: "Clock in" }));
    expect(await screen.findByText(`Clocked in since ${timeOfDay(at(9, 12))}. Worked so far today: 1:15.`)).toBeTruthy();
    const sent = server.sent("/kitchen/my/clock").find((c) => c.method === "POST")!.body as Record<string, string>;
    expect(sent).toMatchObject({ action: "in", siteId: "s2" });
    expect(sent.eventId).toMatch(/\S{8,}/);
    expect(screen.getByRole("button", { name: "Start break" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clock out" })).toBeTruthy();
  });

  it("asks about open tasks before clocking out, and sends the answer", async () => {
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: inside({ openTasks: 2 }) },
      "POST /kitchen/my/clock": { body: { status: out.status } },
    });
    render(<ClockCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Clock out" }));
    expect(screen.getByText("You have 2 tasks still open today. Were they done?")).toBeTruthy();
    expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, done. Clock out" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/my/clock").find((c) => c.method === "POST")!.body).toMatchObject({ action: "out", tasksDone: true });
  });

  it("clocks out at once when no task is open, and says so when the break is on", async () => {
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: inside({ status: { ...inside().status!, status: "break", since: at(12) } }) },
      "POST /kitchen/my/clock": { body: {} },
    });
    render(<ClockCard />);
    expect(await screen.findByText(`On a break since ${timeOfDay(at(12))}.`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "End break" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/my/clock").find((c) => c.method === "POST")!.body).toMatchObject({ action: "break_end" });
  });

  it("sends the same id again after no answer, and shows the server's words when it refuses", async () => {
    let n = 0;
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: out },
      "POST /kitchen/my/clock": () =>
        ++n === 1 ? "no signal" : n === 2 ? { status: 400, body: { error: "You are already clocked in. Clock out first." } } : { body: {} },
    });
    render(<ClockCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Clock in" }));
    expect(await screen.findByText(/may or may not have been saved|could not tell/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clock in" }));
    expect(await screen.findByText("You are already clocked in. Clock out first.")).toBeTruthy();
    const ids = server
      .sent("/kitchen/my/clock")
      .filter((c) => c.method === "POST")
      .map((c) => (c.body as { eventId: string }).eventId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    // The server answered, so the next try is a new one.
    fireEvent.click(screen.getByRole("button", { name: "Clock in" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").filter((c) => c.method === "POST")).toHaveLength(3));
    expect((server.sent("/kitchen/my/clock").filter((c) => c.method === "POST")[2]!.body as { eventId: string }).eventId).not.toBe(ids[0]);
  });

  it("shows a forgotten clock-out, and nothing for a login without a person or a role that can't clock", async () => {
    fakeServer({ "GET /kitchen/my/clock": { body: { ...out, status: { ...out.status!, forgotten: true } } } });
    const first = render(<ClockCard />);
    expect(await screen.findByText(/never closed/)).toBeTruthy();
    first.unmount();
    fakeServer({ "GET /kitchen/my/clock": { body: { me: null } } });
    const second = render(<ClockCard />);
    await waitFor(() => expect(second.container.textContent).toBe(""));
    second.unmount();
    fakeServer({ "GET /kitchen/my/clock": { body: { ...out, canClock: false } } });
    const third = render(<ClockCard />);
    await waitFor(() => expect(third.container.textContent).toBe(""));
  });
});

const row = (patch: Partial<BoardRow>): BoardRow => ({
  staffId: "p1",
  name: "Ann",
  siteId: "s1",
  shift: { id: "sh1", positionId: "c1", startMin: 540, endMin: 1020 },
  status: "waiting",
  since: null,
  workedMin: 0,
  stillIn: false,
  fromDay: null,
  noShift: false,
  absence: null,
  events: [],
  ...patch,
});

describe("the day board", () => {
  it("lists who is in, late, done and away, with the shift and what to look at", async () => {
    fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main", archived: false }] },
      "GET /kitchen/clock/board": {
        body: {
          day: "2027-01-04",
          rows: [
            row({ staffId: "p1", name: "Ann", status: "in", since: at(9, 12), stillIn: true }),
            row({ staffId: "p2", name: "Bob", status: "late", shift: { id: "sh2", positionId: null, startMin: 600, endMin: 780 } }),
            row({ staffId: "p3", name: "Cy", status: "done", workedMin: 458, shift: null, noShift: true }),
            row({ staffId: "p4", name: "Dee", status: "absent", absence: "sick" }),
          ],
        },
      },
    });
    const go = vi.fn();
    render(<ClockBoard day="2027-01-04" go={go} />);
    expect(await screen.findByText("Ann")).toBeTruthy();
    const lines = [...document.querySelectorAll(".fc-line")].map((l) => l.textContent);
    expect(lines[0]).toContain(`In since ${timeOfDay(at(9, 12))}`);
    expect(lines[0]).toContain("Shift 09:00–17:00");
    expect(lines[0]).toContain("Still in, long after the shift");
    expect(lines[1]).toContain("Late, not in yet");
    expect(lines[2]).toContain(`Done, ${duration(458)}`);
    expect(lines[2]).toContain("No shift planned");
    expect(lines[3]).toContain("Away: Sick");
    fireEvent.click(screen.getByText("Bob"));
    expect(go).toHaveBeenCalledWith("clock/2027-01-04/p2");
    fireEvent.click(screen.getByRole("button", { name: "Day after" }));
    expect(go).toHaveBeenCalledWith("clock/2027-01-05");
    fireEvent.click(screen.getByRole("button", { name: "Day before" }));
    expect(go).toHaveBeenCalledWith("clock/2027-01-03");
  });

  it("says when nobody has a shift or a clock-in", async () => {
    fakeServer({ "GET /kitchen/sites": { body: [] }, "GET /kitchen/clock/board": { body: { day: "2027-01-04", rows: [] } } });
    render(<ClockBoard day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Nobody has a shift or a clock-in on this day.")).toBeTruthy();
  });

  it("asks for one site when there are several", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": {
        body: [
          { id: "s1", name: "Main", archived: false },
          { id: "s2", name: "Bar", archived: false },
        ],
      },
      "GET /kitchen/clock/board": { body: { day: "2027-01-04", rows: [] } },
    });
    render(<ClockBoard day="2027-01-04" go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Site"), { target: { value: "s2" } });
    await waitFor(() => expect(server.calls.some((c) => c.path === "/kitchen/clock/board?day=2027-01-04&siteId=s2")).toBe(true));
  });
});

describe("one person's day", () => {
  const events = [
    { id: "e1", type: "clock.in", at: at(9, 12), corrected: false },
    { id: "e2", type: "clock.out", at: at(17, 20), corrected: true },
  ];
  const serve = (extra: Record<string, never> = {}) =>
    fakeServer({
      "GET /kitchen/clock/board": { body: { day: "2027-01-04", rows: [row({ status: "done", workedMin: 488, events })] } },
      "GET /kitchen/positions": { body: [{ id: "c1", name: "Cook", archived: false, people: 1 }] },
      "GET /kitchen/absences": { body: { absences: [] } },
      ...extra,
    });

  it("changes a time with a reason and sends exactly that", async () => {
    const server = serve({ "POST /kitchen/clock/corrections": { body: { eventId: "c1" } } } as never);
    render(<ClockPerson day="2027-01-04" staffId="p1" go={vi.fn()} />);
    expect((await screen.findAllByText("Clocked in")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("moved by a manager")[0]).toBeTruthy();
    fireEvent.change(screen.getByLabelText("New time for Clocked out"), { target: { value: "17:00" } });
    fireEvent.change(screen.getByLabelText("Why is it changed? (Clocked out)"), { target: { value: "Left on time" } });
    fireEvent.click(screen.getByRole("button", { name: `Change Clocked out, ${timeOfDay(at(17, 20))}` }));
    expect(await screen.findByText("Changed. The old time is kept in the record with your reason.")).toBeTruthy();
    expect(server.sent("/kitchen/clock/corrections")[0]!.body).toEqual({
      staffId: "p1",
      day: "2027-01-04",
      eventId: "e2",
      time: "17:00",
      reason: "Left on time",
    });
  });

  it("shows the server's reason when a change is refused, under the field", async () => {
    serve({
      "POST /kitchen/clock/corrections": {
        status: 400,
        body: { error: "Write why the time is changed: the reason is kept.", field: "reason" },
      },
    } as never);
    render(<ClockPerson day="2027-01-04" staffId="p1" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: `Take away Clocked in, ${timeOfDay(at(9, 12))}` }));
    expect((await screen.findAllByText("Write why the time is changed: the reason is kept.")).length).toBeGreaterThan(0);
  });

  it("writes in a missing time, after midnight when asked", async () => {
    const server = serve({ "POST /kitchen/clock/corrections": { body: {} } } as never);
    render(<ClockPerson day="2027-01-04" staffId="p1" go={vi.fn()} />);
    await screen.findByText("Write in a missing time");
    fireEvent.change(screen.getByLabelText("What is missing?"), { target: { value: "break.start" } });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "01:15" } });
    fireEvent.click(screen.getByLabelText("After midnight, on the next day"));
    fireEvent.change(screen.getByLabelText("Why is it changed? (Write in a missing time)"), { target: { value: "Forgot" } });
    fireEvent.click(screen.getByRole("button", { name: "Write it in" }));
    await waitFor(() => expect(server.sent("/kitchen/clock/corrections")).toHaveLength(1));
    expect(server.sent("/kitchen/clock/corrections")[0]!.body).toEqual({
      staffId: "p1",
      day: "2027-01-04",
      as: "break.start",
      time: "01:15",
      onDay: "2027-01-05",
      reason: "Forgot",
    });
  });

  it("marks a shift as away, keeps no note for a sick day, and lists who could take it", async () => {
    const server = serve({
      "POST /kitchen/absences": { body: { absence: { id: "a1" } } },
      "GET /kitchen/absences/candidates/sh1": { body: { candidates: [{ staffId: "p9", name: "Zed" }] } },
    } as never);
    render(<ClockPerson day="2027-01-04" staffId="p1" go={vi.fn()} />);
    await screen.findByText("Away from this shift");
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "no_show" } });
    fireEvent.change(screen.getByLabelText("Note (not kept for a sick day)"), { target: { value: "Did not answer" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark as away" }));
    await waitFor(() => expect(server.sent("/kitchen/absences").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/absences").find((c) => c.method === "POST")!.body).toEqual({
      shiftId: "sh1",
      kind: "no_show",
      note: "Did not answer",
    });
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "sick" } });
    expect(screen.queryByLabelText("Note (not kept for a sick day)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark as away" }));
    await waitFor(() => expect(server.sent("/kitchen/absences").filter((c) => c.method === "POST")).toHaveLength(2));
    expect(server.sent("/kitchen/absences").filter((c) => c.method === "POST")[1]!.body).toEqual({
      shiftId: "sh1",
      kind: "sick",
      note: "",
    });
    fireEvent.click(screen.getByRole("button", { name: "Who could take it" }));
    expect(await screen.findByText("Zed")).toBeTruthy();
  });

  it("takes an existing mark off", async () => {
    const server = fakeServer({
      "GET /kitchen/clock/board": { body: { day: "2027-01-04", rows: [row({ status: "absent", absence: "sick" })] } },
      "GET /kitchen/positions": { body: [] },
      "GET /kitchen/absences": { body: { absences: [{ id: "a1", staffId: "p1", kind: "sick" }] } },
      "DELETE /kitchen/absences/a1": { body: {} },
    });
    render(<ClockPerson day="2027-01-04" staffId="p1" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Take off the mark: Sick" }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("says when the person has nothing on that day", async () => {
    fakeServer({
      "GET /kitchen/clock/board": { body: { day: "2027-01-04", rows: [] } },
      "GET /kitchen/positions": { body: [] },
      "GET /kitchen/absences": { body: { absences: [] } },
    });
    render(<ClockPerson day="2027-01-04" staffId="nobody" go={vi.fn()} />);
    expect(await screen.findByText("That person has nothing on this day.")).toBeTruthy();
  });
});

const sheet = (patch: Partial<Timesheet> = {}): Timesheet => ({
  staffId: "p1",
  name: "Ann",
  weekStart: "2027-01-04",
  weekEnd: "2027-01-10",
  status: "open",
  remark: "I stayed to clean",
  approvedBy: null,
  approvedAt: null,
  lines: [
    {
      day: "2027-01-04",
      plannedMin: 450,
      workedMin: 458,
      shifts: [{ id: "sh1", siteId: "s1", startMin: 540, endMin: 1020, breakMin: 30 }],
      sessions: [{ siteId: "s1", inAt: at(9, 12), outAt: at(17, 20), breakMin: 30, workedMin: 458, corrected: true }],
      absence: null,
      flags: [],
    },
    { day: "2027-01-05", plannedMin: 240, workedMin: 0, shifts: [], sessions: [], absence: null, flags: ["no_clock"] },
  ],
  plannedMin: 690,
  workedMin: 458,
  notReady: null,
  ...patch,
});

describe("timesheets", () => {
  it("lists the week with its totals and whether it is approved", async () => {
    fakeServer({
      "GET /kitchen/timesheets": { body: { sheets: [sheet(), sheet({ staffId: "p2", name: "Bob", status: "approved", lines: [] })] } },
    });
    const go = vi.fn();
    render(<TimesheetList week="2027-01-04" go={go} />);
    expect(await screen.findByText("Ann")).toBeTruthy();
    const lines = [...document.querySelectorAll(".fc-line")].map((l) => l.textContent);
    expect(lines[0]).toContain("Planned 11:30, worked 7:38");
    expect(lines[0]).toContain("Open");
    expect(lines[1]).toContain("Approved");
    fireEvent.click(screen.getByText("Ann"));
    expect(go).toHaveBeenCalledWith("timesheets/2027-01-04/p1");
    fireEvent.click(screen.getByRole("button", { name: "Week after" }));
    expect(go).toHaveBeenCalledWith("timesheets/2027-01-11");
    expect(screen.getByRole("link", { name: "Download the approved hours (CSV)" }).getAttribute("href")).toBe(
      "/api/kitchen/hours-export?from=2027-01-04&to=2027-01-10",
    );
  });

  it("shows planned against worked, flags, and approves a finished week", async () => {
    let current = sheet();
    const server = fakeServer({
      "GET /kitchen/timesheets/p1": () => ({ body: { sheet: current } }),
      "POST /kitchen/timesheets/p1/approve": () => {
        current = sheet({ status: "approved", approvedAt: at(12) });
        return { body: { sheet: current } };
      },
    });
    render(<TimesheetDetail week="2027-01-04" staffId="p1" role="manager" go={vi.fn()} />);
    expect(await screen.findByText("Week total: planned 11:30, worked 7:38")).toBeTruthy();
    expect(screen.getByText("Planned, but no clock times")).toBeTruthy();
    expect(
      screen.getByText(`${timeOfDay(at(9, 12))} to ${timeOfDay(at(17, 20))}, break 0:30, worked 7:38 · moved by a manager`),
    ).toBeTruthy();
    expect(screen.getByText("Remark from Ann: I stayed to clean")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve this week" }));
    expect(await screen.findByText("Approved. The week is locked.")).toBeTruthy();
    expect(server.sent("/kitchen/timesheets/p1/approve")[0]!.body).toEqual({ week: "2027-01-04" });
    // A manager can't open it again; only an owner or admin.
    expect(screen.queryByRole("button", { name: "Open this week again" })).toBeNull();
  });

  it("can't approve a week that is not ready, and shows why", async () => {
    fakeServer({
      "GET /kitchen/timesheets/p1": {
        body: { sheet: sheet({ notReady: "Someone is still clocked in. Correct the missing clock-out first." }) },
      },
    });
    render(<TimesheetDetail week="2027-01-04" staffId="p1" role="manager" go={vi.fn()} />);
    expect(await screen.findByText("Someone is still clocked in. Correct the missing clock-out first.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Approve this week" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lets an owner open an approved week again", async () => {
    let current = sheet({ status: "approved", approvedAt: at(12) });
    const server = fakeServer({
      "GET /kitchen/timesheets/p1": () => ({ body: { sheet: current } }),
      "POST /kitchen/timesheets/p1/reopen": () => {
        current = sheet();
        return { body: {} };
      },
    });
    render(<TimesheetDetail week="2027-01-04" staffId="p1" role="owner" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open this week again" }));
    expect(await screen.findByText("Opened again.")).toBeTruthy();
    expect(server.sent("/kitchen/timesheets/p1/reopen")).toHaveLength(1);
  });

  it("shows a person their own week, saves their remark and shows their figures", async () => {
    const server = fakeServer({
      "GET /kitchen/my/timesheet": { body: { sheet: sheet() } },
      "GET /kitchen/my/attendance": {
        body: {
          people: [
            {
              staffId: "p1",
              name: "Ann",
              shifts: 5,
              cancelled: 1,
              noShow: 0,
              sick: 1,
              other: 0,
              earlyIn: 2,
              lateIn: 1,
              earlyOut: 0,
              lateOut: 3,
            },
          ],
        },
      },
      "PUT /kitchen/my/timesheet/remark": { body: {} },
    });
    render(<MyHours week="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("5 shifts, away 2, early in 2, late in 1, early out 0, late out 3")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your remark on this week"), { target: { value: "Cleaned up" } });
    fireEvent.click(screen.getByRole("button", { name: "Save remark" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/my/timesheet/remark")[0]!.body).toEqual({ week: "2027-01-04", remark: "Cleaned up" });
  });

  it("tells a login that is nobody in the staff list so, and locks an approved week's remark", async () => {
    fakeServer({ "GET /kitchen/my/timesheet": { body: { sheet: null } }, "GET /kitchen/my/attendance": { body: { people: [] } } });
    const first = render(<MyHours week="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText(/isn't linked to a person/)).toBeTruthy();
    first.unmount();
    fakeServer({
      "GET /kitchen/my/timesheet": { body: { sheet: sheet({ status: "approved" }) } },
      "GET /kitchen/my/attendance": { body: { people: [] } },
    });
    render(<MyHours week="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Approved")).toBeTruthy();
    expect(screen.queryByLabelText("Your remark on this week")).toBeNull();
  });
});

describe("attendance figures", () => {
  const people = [
    { staffId: "p1", name: "Ann", shifts: 8, cancelled: 1, noShow: 0, sick: 2, other: 0, earlyIn: 1, lateIn: 3, earlyOut: 0, lateOut: 1 },
  ];
  it("lists counts per person for the period, and lets an owner change the limit", async () => {
    const server = fakeServer({
      "GET /kitchen/attendance": { body: { from: "2026-11-02", to: "2026-11-29", lateMinutes: 5, people } },
      "PUT /kitchen/clock/settings": { body: { lateMinutes: 10 } },
    });
    render(<AttendanceScreen from="2026-11-02" role="owner" go={vi.fn()} />);
    expect(await screen.findByText("Shifts over: 8")).toBeTruthy();
    expect(screen.getByText("Away: cancelled 1, did not come 0, sick 2, other 0")).toBeTruthy();
    expect(screen.getByText("Clock-in early 1, late 3. Clock-out early 0, late 1.")).toBeTruthy();
    expect(server.calls.find((c) => c.path.startsWith("/kitchen/attendance"))!.path).toBe(
      "/kitchen/attendance?from=2026-11-02&to=2026-11-29",
    );
    fireEvent.change(screen.getByLabelText("Early and late count from (minutes)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/clock/settings")).toHaveLength(1));
    expect(server.sent("/kitchen/clock/settings")[0]!.body).toEqual({ lateMinutes: 10 });
  });
  it("leaves the limit to owners and admins", async () => {
    fakeServer({ "GET /kitchen/attendance": { body: { from: "2026-11-02", to: "2026-11-29", lateMinutes: 5, people: [] } } });
    render(<AttendanceScreen from="2026-11-02" role="manager" go={vi.fn()} />);
    expect(await screen.findByText("Nothing to count in this period.")).toBeTruthy();
    expect(screen.queryByLabelText("Early and late count from (minutes)")).toBeNull();
  });
});
