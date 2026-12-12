import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("a new shift", () => {
  it("sends what was filled in and goes back to that week", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/shifts": { status: 201, body: {} } });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    expect(((await screen.findByLabelText("Day")) as HTMLInputElement).value).toBe("2027-01-05");
    type("Start", "09:00");
    type("End", "13:00");
    type("Break in minutes", "30");
    type("Position", "c1");
    type("Person", "p1");
    type("Note", "Terrace");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Tuesday the 5th is in the week of Monday the 4th.
    await waitFor(() => expect(go).toHaveBeenCalledWith("roster/week/2027-01-04"));
    expect(server.sent("/kitchen/shifts")[0]!.body).toEqual({
      siteId: "s1",
      day: "2027-01-05",
      start: "09:00",
      end: "13:00",
      breakMinutes: 30,
      positionId: "c1",
      staffId: "p1",
      note: "Terrace",
    });
  });

  it("warns when the person said they can't work then, and saves all the same", async () => {
    const said = (patch: object) => ({
      staffId: "p1",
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
      "POST /kitchen/shifts": { status: 201, body: {} },
      // Tuesdays 08:00 to 10:00, and all of Wednesday the 6th.
      "GET /kitchen/availability": {
        body: {
          availability: [said({ weekday: 1, start: "08:00", end: "10:00", startMin: 480, endMin: 600 }), said({ day: "2027-01-06" })],
        },
      },
    });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Day");
    type("Start", "09:00");
    type("End", "13:00");
    expect(screen.queryByRole("status")).toBeNull();
    type("Person", "p1");
    expect((await screen.findByRole("status")).textContent).toBe(
      "Ann said they can't work then (08:00–10:00). You can still plan the shift.",
    );
    expect(server.sent("/kitchen/availability")[0]!.path).toBe("/kitchen/availability?staffId=p1");
    // From 10:00 on the Tuesday is free; the Wednesday is off all day.
    type("Start", "10:00");
    expect(screen.queryByRole("status")).toBeNull();
    type("Day", "2027-01-06");
    expect(screen.getByRole("status").textContent).toBe("Ann said they can't work then (all day). You can still plan the shift.");
    // An open shift has nobody to warn about.
    type("Person", "");
    expect(screen.queryByRole("status")).toBeNull();
    type("Person", "p1");
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.sent("/kitchen/shifts")[0]!.body).toMatchObject({ staffId: "p1", day: "2027-01-06" });
  });

  it("is an open shift without a position or break when those are left alone, at the site the roster showed", async () => {
    window.localStorage.setItem("shifts.roster.site", "s2");
    const server = fakeServer({ ...base, "POST /kitchen/shifts": { status: 201, body: {} } });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Day");
    type("Start", "22:00");
    type("End", "02:00");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.sent("/kitchen/shifts")[0]!.body).toEqual({
      siteId: "s2",
      day: "2027-01-05",
      start: "22:00",
      end: "02:00",
      breakMinutes: 0,
      positionId: null,
      staffId: null,
      note: "",
    });
  });

  it("repeats until a day or a number of times", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/shifts": { status: 201, body: {} } });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Day");
    expect(screen.queryByLabelText("Until")).toBeNull();
    type("Start", "09:00");
    type("End", "13:00");
    type("Repeat", "week-2");
    type("Until", "2027-03-02");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/shifts")).toHaveLength(1));
    expect((server.sent("/kitchen/shifts")[0]!.body as { repeat: unknown }).repeat).toEqual({
      every: "week",
      interval: 2,
      until: "2027-03-02",
      count: null,
    });

    type("Repeat", "month-1");
    type("Until", "");
    type("Number of times", "6");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/shifts")).toHaveLength(2));
    expect((server.sent("/kitchen/shifts")[1]!.body as { repeat: unknown }).repeat).toEqual({
      every: "month",
      interval: 1,
      until: null,
      count: 6,
    });
  });

  it("puts what the server refuses under the field it is about", async () => {
    fakeServer({
      ...base,
      "POST /kitchen/shifts": { status: 400, body: { error: "Ann already works on 2027-01-05 from 08:00 to 12:00.", field: "staffId" } },
    });
    const go = vi.fn();
    render(<ShiftForm id={null} day="2027-01-05" go={go} />);
    await screen.findByLabelText("Day");
    type("Person", "p1");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByLabelText("Person").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText("Ann already works on 2027-01-05 from 08:00 to 12:00.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it("shows a refusal about the repeat on the screen when the repeat fields are closed", async () => {
    fakeServer({ ...base, "POST /kitchen/shifts": { status: 400, body: { error: "Something about the day.", field: "nothing-here" } } });
    render(<ShiftForm id={null} day="2027-01-05" go={vi.fn()} />);
    await screen.findByLabelText("Day");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Something about the day.");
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
    type("Day", "2027-01-13");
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
    type("Day", "2027-01-06");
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
