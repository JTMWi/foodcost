import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Checks, ChecksLine, RemindersList, Rules } from "../src/screens/Checks.tsx";
import { fakeServer } from "./server.ts";

/* The checks screen: what blocks and warns in a week, letting a shift through, and what the planner is reminded of. 4 January 2027 is a Monday. */
const blocked = {
  checked: true,
  blocked: 1,
  findings: [
    {
      check: "student_contract",
      level: "block",
      overridden: false,
      shiftId: "s1",
      staffId: "ann",
      day: "2027-01-05",
      message: "Ann has no signed student contract on record for 2027-01-05.",
    },
    {
      check: "student_enrolment",
      level: "warn",
      overridden: false,
      shiftId: "s1",
      staffId: "ann",
      day: "2027-01-05",
      message: "Ann has no enrolment certificate on record for 2027-01-05.",
    },
    {
      check: "break_missing",
      level: "warn",
      overridden: false,
      shiftId: "s2",
      staffId: "bob",
      day: "2027-01-07",
      message: "This shift is longer than 6 hours and has no break.",
    },
  ],
  overrides: [],
};
const through = {
  ...blocked,
  blocked: 0,
  findings: blocked.findings.map((f) => (f.check === "student_contract" ? { ...f, overridden: true } : f)),
  overrides: [{ shiftId: "s1", reason: "Contract is signed, scan follows" }],
};
const counters = {
  year: 2027,
  counters: {
    students: [{ staffId: "ann", name: "Ann", planned: 4, elsewhere: 640, total: 644, limit: 650, ordinary: false }],
    extras: [{ staffId: "bob", name: "Bob", days: 41, limit: 50 }],
    extraDays: { days: 41, limit: 200 },
    overtime: [{ staffId: "cy", name: "Cy", minutes: 630, limitMinutes: 21600 }],
  },
};
const late = {
  late: [
    {
      eventId: "e1",
      shiftId: "s9",
      staffId: "cy",
      name: "Cy",
      day: "2027-01-06",
      toldOn: "2027-01-05",
      kind: "owed",
      workingDays: 1,
      notice: 3,
    },
  ],
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the checks of a week", () => {
  it("shows what blocks and what warns, per shift, and asks for the week of the day and the site of the roster", async () => {
    window.localStorage.setItem("shifts.roster.site", "main 1");
    const server = fakeServer({
      "GET /kitchen/roster/checks": { body: blocked },
      "GET /kitchen/roster/late": { body: late },
      "GET /kitchen/roster/counters": { body: counters },
    });
    const go = vi.fn();
    render(<Checks role="manager" day="2027-01-06" go={go} />);
    expect(await screen.findByText(/Ann has no signed student contract/)).toBeTruthy();
    const asked = server.sent("/kitchen/roster/checks")[0]!.path;
    expect(asked).toContain("from=2027-01-04&to=2027-01-10");
    expect(screen.getAllByText("Blocks publishing")).toHaveLength(1);
    expect(screen.getAllByText("Warning")).toHaveLength(2);
    // A manager can't let it through, and is told who can.
    expect(screen.getByText("An owner or admin can let it through with a reason.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Let it through" })).toBeNull();
    // Told late and the counters, as the server counted them.
    expect(await screen.findByText(/Cy, Jan 6, 2027: taken off on Jan 5, 2027, 1 working days ahead where 3 are asked/)).toBeTruthy();
    expect(screen.getByText("Ann: 644 of 650 student hours")).toBeTruthy();
    expect(screen.getByText("4 planned here, 640 elsewhere")).toBeTruthy();
    expect(screen.getByText("Bob: 41 of 50 days as an extra")).toBeTruthy();
    expect(screen.getByText("The business: 41 of 200 days with extras")).toBeTruthy();
    expect(screen.getByText("Cy: 10.5 of 360 hours above contract")).toBeTruthy();
    expect(server.sent("/kitchen/roster/counters")[0]!.path).toBe("/kitchen/roster/counters?year=2027");

    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(go).toHaveBeenCalledWith("roster/checks/2027-01-11");
    fireEvent.click(screen.getByRole("button", { name: "Dimona list" }));
    expect(go).toHaveBeenCalledWith("roster/dimona/2027-01-04");
  });

  it("lets an owner let a blocked shift through with a reason, and block it again", async () => {
    let now: unknown = blocked;
    const server = fakeServer({
      "GET /kitchen/roster/checks": () => ({ body: now }),
      "GET /kitchen/roster/late": { body: { late: [] } },
      "GET /kitchen/roster/counters": {
        body: { year: 2027, counters: { students: [], extras: [], extraDays: { days: 0, limit: 200 }, overtime: [] } },
      },
      "POST /kitchen/shifts/s1/override": (call) => {
        if ((call.body as { reason: string }).reason.length < 5)
          return { status: 400, body: { error: "Write why this shift may go ahead: the reason is kept.", field: "reason" } };
        now = through;
        return { status: 201, body: {} };
      },
      "DELETE /kitchen/shifts/s1/override": () => {
        now = blocked;
        return { body: { ok: true } };
      },
    });
    render(<Checks role="owner" day="2027-01-04" go={vi.fn()} />);
    const why = (await screen.findByLabelText("Why may the shift of Tue, Jan 5 go ahead?")) as HTMLInputElement;
    expect(await screen.findByText("Nobody is on a student or extra contract or above contract hours this year.")).toBeTruthy();
    // The server says what is wrong with a reason that is too short; it shows with that shift.
    fireEvent.click(screen.getByRole("button", { name: "Let it through" }));
    expect(await screen.findByText("Write why this shift may go ahead: the reason is kept.")).toBeTruthy();
    fireEvent.change(why, { target: { value: "Contract is signed, scan follows" } });
    fireEvent.click(screen.getByRole("button", { name: "Let it through" }));
    expect(await screen.findByText("Let through: Contract is signed, scan follows")).toBeTruthy();
    expect(server.sent("/kitchen/shifts/s1/override")[1]!.body).toEqual({ reason: "Contract is signed, scan follows" });
    expect(screen.queryByText("Blocks publishing")).toBeNull();
    expect(screen.getByText("Let through")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Block it again" }));
    expect(await screen.findByText("Blocks publishing")).toBeTruthy();
    expect(server.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("says so when the business is in a country without rules, and asks a reader for nothing more", async () => {
    const server = fakeServer({ "GET /kitchen/roster/checks": { body: { checked: false, blocked: 0, findings: [], overrides: [] } } });
    render(<Checks role="viewer" day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText(/The checks know the rules of Belgium only/)).toBeTruthy();
    expect(server.calls.map((c) => c.path.split("?")[0])).toEqual(["/kitchen/roster/checks"]);
    expect(screen.queryByRole("button", { name: "Dimona list" })).toBeNull();
  });
});

describe("the numbers the checks use", () => {
  it("shows each value with its source and says which are not certain", async () => {
    fakeServer({
      "GET /kitchen/roster/rules": {
        body: {
          rules: [
            {
              id: "student.hoursPerYear",
              value: 650,
              from: "2025-01-01",
              what: "Hours a student may work in a year at the lower contributions",
              source: "RSZ",
              checked: "2026-12-12",
            },
            {
              id: "notice.workingDays",
              value: 3,
              from: "2023-01-01",
              what: "Working days of notice for a changing part-time roster",
              source: "PC 302",
              checked: "2026-12-12",
              doubt: "The law says 7.",
            },
          ],
        },
      },
    });
    render(<Rules role="viewer" go={vi.fn()} />);
    expect(await screen.findByText("Hours a student may work in a year at the lower contributions")).toBeTruthy();
    expect(screen.getByText("650, from Jan 1, 2025")).toBeTruthy();
    expect(screen.getByText("Source: RSZ. Read on Dec 12, 2026.")).toBeTruthy();
    expect(screen.getByText("Not certain: The law says 7.")).toBeTruthy();
  });
});

describe("which checks are on", () => {
  const rule = {
    id: "student.hoursPerYear",
    value: 650,
    from: "2025-01-01",
    what: "Hours a student may work",
    source: "RSZ",
    checked: "2026-12-12",
  };
  const checks = [
    { id: "student_contract", level: "block", on: true },
    { id: "rest_daily", level: "warn", on: false },
    { id: "break_missing", level: "warn", on: true },
  ];
  it("lets an owner switch a check off and on, sending the whole list of what is off", async () => {
    const server = fakeServer({
      "GET /kitchen/roster/rules": { body: { rules: [rule], checks } },
      "PUT /kitchen/roster/checks": (call) =>
        (call.body as { off: string[] }).off.includes("break_missing")
          ? { status: 400, body: { error: "Choose the checks from the list." } }
          : { body: {} },
    });
    render(<Rules role="owner" go={vi.fn()} />);
    const contract = (await screen.findByLabelText(/^Student without a student contract on record/)) as HTMLInputElement;
    const rest = screen.getByLabelText(/^Too little rest between two days/) as HTMLInputElement;
    expect([contract.checked, rest.checked]).toEqual([true, false]);
    fireEvent.click(contract);
    await waitFor(() => expect(contract.checked).toBe(false));
    expect(server.sent("/kitchen/roster/checks")[0]!.body).toEqual({ off: ["student_contract", "rest_daily"] });
    fireEvent.click(rest);
    await waitFor(() => expect(rest.checked).toBe(true));
    expect(server.sent("/kitchen/roster/checks")[1]!.body).toEqual({ off: ["student_contract"] });
    // What the server refuses stays as it was, and says why.
    const pause = screen.getByLabelText(/^Long shift without a break/) as HTMLInputElement;
    fireEvent.click(pause);
    expect(await screen.findByText("Choose the checks from the list.")).toBeTruthy();
    expect(pause.checked).toBe(true);
  });
  it("only tells a manager which are off", async () => {
    fakeServer({ "GET /kitchen/roster/rules": { body: { rules: [rule], checks } } });
    render(<Rules role="manager" go={vi.fn()} />);
    expect(
      await screen.findByText("An owner or admin can switch a check off for this business. Off: Too little rest between two days."),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("the line on the roster", () => {
  const line = async (body: unknown) => {
    fakeServer({ "GET /kitchen/roster/checks": { body } });
    const go = vi.fn();
    render(<ChecksLine from="2027-01-04" to="2027-01-10" siteId="s1" version={1} go={go} />);
    return go;
  };
  it("counts blocked shifts first, then warnings, and leads to the checks", async () => {
    const go = await line(blocked);
    fireEvent.click(await screen.findByRole("button", { name: "Checks: 1 shift is blocked" }));
    expect(go).toHaveBeenCalledWith("roster/checks/2027-01-04");
    cleanup();
    await line(through);
    expect(await screen.findByRole("button", { name: "Checks: 2 warnings" })).toBeTruthy();
    cleanup();
    await line({ checked: true, blocked: 0, findings: [], overrides: [] });
    expect(await screen.findByRole("button", { name: "Checks" })).toBeTruthy();
  });
  it("shows nothing where nothing is checked or the server has no answer", async () => {
    await line({ checked: false, blocked: 0, findings: [], overrides: [] });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    fakeServer({});
    render(<ChecksLine from="2027-01-04" to="2027-01-10" siteId="s1" version={1} go={vi.fn()} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("reminders on the first screen", () => {
  const reminders = {
    dimona: [{}, {}],
    blocked: 1,
    flexiOk: [{ staffId: "cy", name: "Cy", quarter: "2027-Q2" }],
    expiring: [{ staffId: "ann", name: "Ann", kind: "student_contract", to: "2027-03-20" }],
  };
  it("lists what is due and leads an owner to the person's papers", async () => {
    fakeServer({ "GET /kitchen/roster/reminders": { body: { reminders } } });
    const go = vi.fn();
    render(<RemindersList role="owner" go={go} />);
    expect(await screen.findByText("2 Dimona declarations to do by tomorrow")).toBeTruthy();
    expect(screen.getByText("1 shift in the next 14 days is blocked")).toBeTruthy();
    fireEvent.click(screen.getByText("Cy: no flexi-job OK on file for 2027-Q2"));
    expect(go).toHaveBeenCalledWith("people/cy/papers");
    expect(screen.getByText("Ann: student contract runs out on Mar 20, 2027")).toBeTruthy();
  });
  it("leads a manager to the list of people, and shows nothing when nothing is due", async () => {
    fakeServer({ "GET /kitchen/roster/reminders": { body: { reminders } } });
    const go = vi.fn();
    render(<RemindersList role="manager" go={go} />);
    fireEvent.click(await screen.findByText("Cy: no flexi-job OK on file for 2027-Q2"));
    expect(go).toHaveBeenCalledWith("people");
    cleanup();
    fakeServer({ "GET /kitchen/roster/reminders": { body: { reminders: { dimona: [], blocked: 0, flexiOk: [], expiring: [] } } } });
    const { container } = render(<RemindersList role="owner" go={vi.fn()} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
