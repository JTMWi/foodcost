import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { dayName } from "../src/days.ts";
import type { Shift } from "../src/roster.ts";
import { ShiftForm } from "../src/screens/Shift.tsx";
import { fakeServer } from "./server.ts";

/* One shift: what the form sends when a planner adds, repeats, changes, copies or takes off. 5 January 2027 is a Tuesday. */
const base = {
  "GET /kitchen/sites": {
    body: [
      { id: "s1", name: "Main" },
      { id: "s2", name: "Bar" },
    ],
  },
  "GET /kitchen/positions": {
    body: [
      { id: "c1", name: "Cook" },
      { id: "c2", name: "Server" },
    ],
  },
  "GET /kitchen/people": {
    body: {
      people: [
        { id: "p1", name: "Ann" },
        { id: "p2", name: "Bob" },
      ],
    },
  },
};
const planned: Shift = {
  id: "x",
  siteId: "s2",
  positionId: "c2",
  staffId: "p2",
  day: "2027-01-05",
  startMin: 540,
  endMin: 780,
  breakMin: 15,
  note: "Terrace",
  start: "09:00",
  end: "13:00",
  minutes: 225,
  seriesId: null,
  state: "same",
  told: null,
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const days = {
  "GET /kitchen/roster/templates": {
    body: {
      templates: [
        {
          id: "t1",
          name: "Busy day",
          kind: "day",
          items: [
            { offset: 0, position_id: "c1", start_min: 540, end_min: 780, break_min: 30, hide_end: 1, available: 0 },
            { offset: 0, position_id: null, start_min: 1020, end_min: 1320, break_min: 0 },
          ],
        },
      ],
    },
  },
};
const saved = { status: 201, body: { shifts: [], made: 1, published: null, why: null } };

/** The fields a shift cannot be saved without: the form is not sent while one is empty. */
function fillRequired() {
  for (const [label, value] of [
    ["Start", "09:00"],
    ["Site", "s1"],
  ] as const) {
    const box = screen.getByLabelText(label) as HTMLInputElement;
    if (!box.value) fireEvent.change(box, { target: { value } });
  }
}

describe("a new shift", () => {
  it("sends what was filled in as a draft and goes back to that week", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/shifts": saved });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    expect(((await screen.findByLabelText("Date")) as HTMLInputElement).value).toBe("2027-01-05");
    type("Start", "09:00");
    type("End", "13:00");
    type("Break in minutes", "30");
    type("Position", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Ann" }));
    fireEvent.click(screen.getByRole("button", { name: "Bob" }));
    type("Note", "Terrace");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    // Tuesday the 5th is in the week of Monday the 4th.
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-04"));
    expect(server.sent("/kitchen/shifts")[0]!.body).toEqual({
      siteId: "s1",
      day: "2027-01-05",
      start: "09:00",
      end: "13:00",
      breakMinutes: 30,
      positionId: "c1",
      staffIds: ["p1", "p2"],
      note: "Terrace",
      hideEnd: false,
      available: true,
    });
  });

  it("has the fields in the order of the spec, each with a label", async () => {
    fakeServer({ ...base, ...days });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Date");
    type("Repeat", "week-1");
    const order = ["Date", "Shift", "Start", "End", "Open ended", "Repeat", "Until", "Site", "Position", "Shift is available", "Note"];
    const places = order.map((label) => screen.getByLabelText(label === "Open ended" ? /^Open ended/ : label));
    for (let i = 1; i < places.length; i++)
      expect(places[i - 1]!.compareDocumentPosition(places[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, order[i]).toBeTruthy();
    // Every select and chip group is named.
    for (const select of document.querySelectorAll("select")) expect(select.labels?.length, select.outerHTML).toBeGreaterThan(0);
    expect(screen.getByRole("group", { name: "Employees" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Days" })).toBeTruthy();
    expect(document.querySelectorAll("hr.sh-divider")).toHaveLength(3);
  });

  it("starts from a saved day's shift and fills in what it names", async () => {
    const server = fakeServer({ ...base, ...days, "POST /kitchen/shifts": saved });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Date");
    await screen.findByRole("option", { name: "Busy day, 09:00–13:00" });
    expect(server.sent("/kitchen/roster/templates")[0]!.path).toBe("/kitchen/roster/templates?siteId=s1&kind=day&items=1");
    type("Shift", "t1/0");
    expect((screen.getByLabelText("Start") as HTMLInputElement).value).toBe("09:00");
    expect((screen.getByLabelText("End") as HTMLInputElement).value).toBe("13:00");
    expect((screen.getByLabelText("Position") as HTMLSelectElement).value).toBe("c1");
    expect((screen.getByLabelText("Break in minutes") as HTMLInputElement).value).toBe("30");
    expect((screen.getByLabelText(/^Open ended/) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Shift is available") as HTMLSelectElement).value).toBe("no");
    type("Shift", "t1/1");
    expect((screen.getByLabelText("Start") as HTMLInputElement).value).toBe("17:00");
    expect((screen.getByLabelText("Position") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText(/^Open ended/) as HTMLInputElement).checked).toBe(false);
  });

  it("says where saved days come from when there are none", async () => {
    fakeServer({ ...base, "GET /kitchen/roster/templates": { body: { templates: [] } } });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Date");
    expect(await screen.findByText("Saved days with shifts show up here. Save one from the roster.")).toBeTruthy();
  });

  it("hides the end from staff and makes an unavailable open shift when asked", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/shifts": saved });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Date");
    type("Start", "22:00");
    type("End", "02:00");
    fireEvent.click(screen.getByLabelText(/^Open ended/));
    type("Shift is available", "no");
    expect(screen.getByText("Nobody chosen: this makes an open shift.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(server.sent("/kitchen/shifts")).toHaveLength(1));
    expect(server.sent("/kitchen/shifts")[0]!.body).toMatchObject({ staffIds: [], hideEnd: true, available: false, end: "02:00" });
  });

  it("saves and publishes in one go", async () => {
    const server = fakeServer({
      ...base,
      "POST /kitchen/shifts": { status: 201, body: { shifts: [], published: { blocked: 0, told: 1 }, why: null } },
    });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Date");
    type("Start", "09:00");
    type("End", "13:00");
    fireEvent.click(screen.getByRole("button", { name: "Save and publish" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-04"));
    expect(server.sent("/kitchen/shifts")[0]!.body).toMatchObject({ publish: true });
  });

  it("stays and says why when a check keeps the new shifts as drafts", async () => {
    fakeServer({
      ...base,
      "POST /kitchen/shifts": {
        status: 201,
        body: {
          shifts: [],
          published: { blocked: 1, told: 0 },
          why: "1 shift is blocked by a check. Change it, or have an owner or admin let it through with a reason; then publish.",
        },
      },
    });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Date");
    fireEvent.click(screen.getByRole("button", { name: "Save and publish" }));
    expect((await screen.findByRole("alert")).textContent).toContain("1 shift is blocked by a check");
    expect(go).not.toHaveBeenCalled();
  });

  it("warns for each person who said they can't work then, and saves all the same", async () => {
    const said = (patch: object) => ({
      kind: "unavailable",
      day: null,
      weekday: null,
      startsOn: null,
      endsOn: null,
      start: null,
      end: null,
      startMin: null,
      endMin: null,
      ...patch,
    });
    const server = fakeServer({
      ...base,
      "POST /kitchen/shifts": saved,
      "GET /kitchen/availability": ({ path }: { path: string }) => ({
        body: {
          availability: path.endsWith("p1")
            ? [
                said({ staffId: "p1", weekday: 1, start: "08:00", end: "10:00", startMin: 480, endMin: 600 }),
                said({ staffId: "p1", day: "2027-01-06" }),
              ]
            : [said({ staffId: "p2", day: "2027-01-05" })],
        },
      }),
    });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Date");
    type("Start", "09:00");
    type("End", "13:00");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ann" }));
    expect((await screen.findByRole("status")).textContent).toBe(
      "Ann said they can't work then (08:00–10:00). You can still plan the shift.",
    );
    expect(server.sent("/kitchen/availability")[0]!.path).toBe("/kitchen/availability?staffId=p1");
    fireEvent.click(screen.getByRole("button", { name: "Bob" }));
    await waitFor(() => expect(screen.getAllByRole("status")).toHaveLength(2));
    expect(screen.getAllByRole("status")[1]!.textContent).toBe("Bob said they can't work then (all day). You can still plan the shift.");
    // From 10:00 on Ann is free again.
    type("Start", "10:00");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    // Taking Bob off the list takes his warning away.
    fireEvent.click(screen.getByRole("button", { name: "Bob" }));
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bob" }));
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.sent("/kitchen/shifts")[0]!.body).toMatchObject({ staffIds: ["p1", "p2"], day: "2027-01-05" });
  });

  it("is an open shift without a position or break when those are left alone, at the site the roster showed", async () => {
    window.localStorage.setItem("shifts.roster.site", "s2");
    const server = fakeServer({ ...base, "POST /kitchen/shifts": saved });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Date");
    type("Start", "22:00");
    type("End", "02:00");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.sent("/kitchen/shifts")[0]!.body).toEqual({
      siteId: "s2",
      day: "2027-01-05",
      start: "22:00",
      end: "02:00",
      breakMinutes: 0,
      positionId: null,
      staffIds: [],
      note: "",
      hideEnd: false,
      available: true,
    });
  });

  it("repeats on chosen weekdays until a day, and 1 year fills in the last day", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/shifts": saved });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Date");
    expect(screen.queryByLabelText("Until")).toBeNull();
    expect(screen.queryByRole("group", { name: "Days" })).toBeNull();
    type("Start", "09:00");
    type("End", "13:00");
    type("Repeat", "week-2");
    fireEvent.click(screen.getByRole("button", { name: "Mon" }));
    fireEvent.click(screen.getByRole("button", { name: "Fri" }));
    type("Until", "2027-03-02");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(server.sent("/kitchen/shifts")).toHaveLength(1));
    expect((server.sent("/kitchen/shifts")[0]!.body as { repeat: unknown }).repeat).toEqual({
      every: "week",
      interval: 2,
      until: "2027-03-02",
      weekdays: [0, 4],
    });

    // A month repeat has no weekdays; "1 year" ends it a year after the first day, less a day.
    type("Repeat", "month-2");
    expect(screen.queryByRole("group", { name: "Days" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 year" }));
    expect((screen.getByLabelText("Until") as HTMLInputElement).value).toBe("2028-01-04");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(server.sent("/kitchen/shifts")).toHaveLength(2));
    expect((server.sent("/kitchen/shifts")[1]!.body as { repeat: unknown }).repeat).toEqual({
      every: "month",
      interval: 2,
      until: "2028-01-04",
    });
  });

  it("puts what the server refuses under the field it is about", async () => {
    fakeServer({
      ...base,
      "POST /kitchen/shifts": { status: 400, body: { error: "Ann already works on 2027-01-05 from 08:00 to 12:00.", field: "staffId" } },
    });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Date");
    fillRequired();
    fireEvent.click(screen.getByRole("button", { name: "Ann" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    // The form names people in one place: a refusal about a person shows as a note under the chips.
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Ann already works on 2027-01-05 from 08:00 to 12:00.");
  });

  it("shows a refusal about the repeat on the screen when the repeat fields are closed", async () => {
    fakeServer({ ...base, "POST /kitchen/shifts": { status: 400, body: { error: "Something about the day.", field: "nothing-here" } } });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Date");
    fillRequired();
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Something about the day.");
  });

  it("shows the position as fixed to someone who may not choose it", async () => {
    fakeServer(base);
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} role="cook" />);
    await screen.findByLabelText("Date");
    expect((screen.getByLabelText("Position") as HTMLSelectElement).disabled).toBe(true);
  });
});

describe("a planned shift", () => {
  it("opens with what was planned and sends the change", async () => {
    const server = fakeServer({ ...base, "GET /kitchen/shifts/x": { body: planned }, "PUT /kitchen/shifts/x": { body: {} } });
    const go = vi.fn();
    render(<ShiftForm id="x" day="2027-01-01" go={go} />);
    expect(await screen.findByRole("heading", { name: `${dayName("2027-01-05")}, 09:00–13:00` })).toBeTruthy();
    expect((screen.getByLabelText("Site") as HTMLSelectElement).value).toBe("s2");
    expect((screen.getByLabelText("Person") as HTMLSelectElement).value).toBe("p2");
    expect((screen.getByLabelText("Break in minutes") as HTMLInputElement).value).toBe("15");
    // A shift that doesn't repeat is not asked how far a change goes, and can't be made to repeat afterwards.
    expect(screen.queryByLabelText("Change")).toBeNull();
    expect(screen.queryByLabelText("Repeat")).toBeNull();
    type("Date", "2027-01-13");
    type("Person", "");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Back to the week the shift moved to.
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-11"));
    expect(server.sent("/kitchen/shifts/x").find((c) => c.method === "PUT")!.body).toEqual({
      siteId: "s2",
      day: "2027-01-13",
      start: "09:00",
      end: "13:00",
      breakMinutes: 15,
      positionId: "c2",
      staffId: null,
      note: "Terrace",
      hideEnd: false,
      available: true,
    });
  });

  it("asks how far a change to a repeating shift goes, for saving and for taking off", async () => {
    const server = fakeServer({
      ...base,
      "GET /kitchen/shifts/x": { body: { ...planned, seriesId: "r1" } },
      "PUT /kitchen/shifts/x": { body: {} },
      "DELETE /kitchen/shifts/x": { body: { removed: 3 } },
    });
    const go = vi.fn();
    render(<ShiftForm id="x" day="2027-01-05" go={go} />);
    expect(((await screen.findByLabelText("Change")) as HTMLSelectElement).value).toBe("one");
    type("Change", "following");
    type("Start", "10:00");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(server.calls.find((c) => c.method === "PUT")!.body).toMatchObject({ start: "10:00", end: "13:00", scope: "following" });

    fireEvent.click(screen.getByRole("button", { name: "Take off the roster" }));
    expect(server.calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, take it off" }));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(2));
    expect(server.calls.find((c) => c.method === "DELETE")!.path).toBe("/kitchen/shifts/x?scope=following");
  });

  it("takes off just this one without naming how far", async () => {
    const server = fakeServer({
      ...base,
      "GET /kitchen/shifts/x": { body: planned },
      "DELETE /kitchen/shifts/x": { body: { removed: 1 } },
    });
    const go = vi.fn();
    render(<ShiftForm id="x" day="2027-01-05" go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Take off the roster" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, take it off" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-04"));
    expect(server.calls.find((c) => c.method === "DELETE")!.path).toBe("/kitchen/shifts/x");
  });

  it("saves the same shift once more on another day as a new one", async () => {
    const server = fakeServer({
      ...base,
      "GET /kitchen/shifts/x": { body: { ...planned, seriesId: "r1" } },
      "POST /kitchen/shifts": { status: 201, body: {} },
    });
    const go = vi.fn();
    render(<ShiftForm id="x" day="2027-01-05" go={go} />);
    await screen.findByLabelText("Change");
    type("Date", "2027-01-06");
    fireEvent.click(screen.getByRole("button", { name: "Save as a new shift" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-04"));
    // A new shift of its own: no repeat, nothing about how far.
    expect(server.sent("/kitchen/shifts")[0]!.body).toEqual({
      siteId: "s2",
      day: "2027-01-06",
      start: "09:00",
      end: "13:00",
      breakMinutes: 15,
      positionId: "c2",
      staffId: "p2",
      note: "Terrace",
      hideEnd: false,
      available: true,
    });
  });

  it("says what staff were told while a change waits", async () => {
    const told = {
      siteId: "s2",
      positionId: "c2",
      staffId: "p1",
      day: "2027-01-04",
      startMin: 1080,
      endMin: 1500,
      breakMin: 0,
      note: null,
    };
    fakeServer({ ...base, "GET /kitchen/shifts/x": { body: { ...planned, state: "changed", told } } });
    render(<ShiftForm id="x" day="2027-01-05" go={vi.fn()} />);
    // 1500 minutes is 01:00 on the next day.
    expect((await screen.findByRole("status")).textContent).toBe(
      `Staff were told: ${dayName("2027-01-04")}, 18:00 to 01:00, Ann. They keep seeing that until you publish.`,
    );
    cleanup();
    fakeServer({ ...base, "GET /kitchen/shifts/x": { body: { ...planned, state: "never" } } });
    render(<ShiftForm id="x" day="2027-01-05" go={vi.fn()} />);
    expect((await screen.findByRole("status")).textContent).toBe("Not published yet: staff don't see this shift.");
  });

  it("offers only to put back a shift that was taken off", async () => {
    const server = fakeServer({
      ...base,
      "GET /kitchen/shifts/x": { body: { ...planned, state: "removed" } },
      "POST /kitchen/shifts/x/restore": { body: {} },
    });
    const go = vi.fn();
    render(<ShiftForm id="x" day="2027-01-05" go={go} />);
    expect((await screen.findByRole("status")).textContent).toBe(
      "This shift was taken off the roster. Staff still see it until you publish.",
    );
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Put back on the roster" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-04"));
    expect(server.sent("/kitchen/shifts/x/restore")).toHaveLength(1);
  });

  it("says so when the shift is gone, with a way back", async () => {
    fakeServer({
      ...base,
      "GET /kitchen/shifts/x": { status: 400, body: { error: "That shift isn't on the roster any more.", field: "id" } },
    });
    const go = vi.fn();
    render(<ShiftForm id="x" day="2027-01-05" go={go} />);
    expect((await screen.findByRole("alert")).textContent).toBe("That shift isn't on the roster any more.");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(go).toHaveBeenCalledWith("roster/week/2027-01-04");
  });
});

describe("a planner who plans only some people", () => {
  it("is offered only the people, positions and sites in reach", async () => {
    rememberAccess("chef", ["roster.write"], ["chef"], { all: false, positions: ["c1"], sites: ["s1"] });
    fakeServer({
      ...base,
      "GET /kitchen/people": {
        body: {
          people: [
            { id: "p1", name: "Ann", positionIds: ["c1"] },
            { id: "p2", name: "Bob", positionIds: ["c1", "c2"] },
            { id: "p3", name: "Cy", positionIds: [] },
          ],
        },
      },
    });
    render(<ShiftForm id={null} day="2027-01-05" go={() => {}} role="chef" />);
    expect(await screen.findByRole("button", { name: "Ann" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Bob" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cy" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Server" })).toBeNull();
    expect(screen.getByRole("option", { name: "Cook" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Bar" })).toBeNull();
    rememberAccess("chef", ["roster.write"], ["chef"], { all: true, positions: [], sites: [] });
  });
});
