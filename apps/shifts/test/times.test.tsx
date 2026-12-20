import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, dateName, today } from "../src/days.ts";
import type { Availability, TimeOff } from "../src/mine.ts";
import { entryText, TimesForm } from "../src/screens/Times.tsx";
import { fakeServer } from "./server.ts";

/* When someone can work and their days off: a person's own, and a planner's view of one person. */
const entry = (patch: Partial<Availability>): Availability => ({
  id: "a1",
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
  note: null,
  ...patch,
});
const off = (patch: Partial<TimeOff>): TimeOff => ({
  id: "t1",
  staffId: "p1",
  from: addDays(today(), 10),
  to: addDays(today(), 12),
  note: null,
  status: "asked",
  answer: null,
  ...patch,
});
const mondays = entry({ weekday: 0, start: "09:00", end: "12:00", startMin: 540, endMin: 720, note: "class" });
const mine = (availability: Availability[] = [mondays], timeOff: TimeOff[] = []) => ({
  me: { id: "p1", name: "Ann" },
  availability,
  timeOff,
});
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("an entry in words", () => {
  it("names the day, or the weekday with its first and last day", () => {
    expect(entryText(entry({ day: "2027-01-05" }))).toBe(`Can't work on ${dateName("2027-01-05")}`);
    expect(entryText(entry({ kind: "available", weekday: 5 }))).toBe("Can work every Saturday");
    expect(entryText(entry({ weekday: 0, startsOn: "2027-01-04" }))).toBe(`Can't work every Monday from ${dateName("2027-01-04")}`);
    expect(entryText(entry({ weekday: 0, endsOn: "2027-03-01" }))).toBe(`Can't work every Monday until ${dateName("2027-03-01")}`);
    expect(entryText(entry({ weekday: 6, startsOn: "2027-01-04", endsOn: "2027-03-01" }))).toBe(
      `Can't work every Sunday from ${dateName("2027-01-04")} until ${dateName("2027-03-01")}`,
    );
  });
});

describe("when I can work", () => {
  it("lists what I said and adds one day with times", async () => {
    const server = fakeServer({
      "GET /kitchen/my/availability": { body: mine() },
      "POST /kitchen/my/availability": { status: 201, body: {} },
    });
    render(<TimesForm staffId={null} go={vi.fn()} />);
    expect(await screen.findByText("Can't work every Monday")).toBeTruthy();
    expect(screen.getByText("class")).toBeTruthy();
    expect(screen.getByText("09:00–12:00")).toBeTruthy();
    type("Day", "2027-02-03");
    type("From time", "18:00");
    type("Until time", "23:00");
    type("Note (optional)", "dentist");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(server.sent("/kitchen/my/availability")).toHaveLength(3));
    expect(server.calls.find((c) => c.method === "POST")!.body).toEqual({
      kind: "unavailable",
      day: "2027-02-03",
      start: "18:00",
      end: "23:00",
      note: "dentist",
    });
    // The form is empty again for the next one.
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("");
  });

  it("adds a weekday for every week, whole day when no times are typed", async () => {
    const server = fakeServer({
      "GET /kitchen/my/availability": { body: mine([]) },
      "POST /kitchen/my/availability": { status: 201, body: {} },
    });
    render(<TimesForm staffId={null} go={vi.fn()} />);
    expect(await screen.findByText("Nothing said yet.")).toBeTruthy();
    type("What", "available");
    type("When", "week");
    fireEvent.click(screen.getByLabelText("Saturday"));
    fireEvent.click(screen.getByLabelText("Sunday"));
    type("From (optional)", "2027-03-01");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "POST")).toBe(true));
    // Saturday is 5, counted from Monday.
    await waitFor(() => expect(server.calls.filter((c) => c.method === "POST")).toHaveLength(2));
    const posts = server.calls.filter((c) => c.method === "POST");
    expect(posts[0]!.body).toEqual({
      kind: "available",
      weekday: 5,
      startsOn: "2027-03-01",
      endsOn: null,
      start: null,
      end: null,
      note: "",
    });
    expect((posts[1]!.body as { weekday: number }).weekday).toBe(6);
  });

  it("puts what is wrong under its field and deletes an entry", async () => {
    const server = fakeServer({
      "GET /kitchen/my/availability": { body: mine() },
      "POST /kitchen/my/availability": { status: 400, body: { error: "Type a day, like 2027-01-31.", field: "day" } },
      "DELETE /kitchen/my/availability/a1": { body: {} },
    });
    render(<TimesForm staffId={null} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.getByLabelText("Day").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete: Can't work every Monday" }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(server.calls.find((c) => c.method === "DELETE")!.path).toBe("/kitchen/my/availability/a1");
  });

  it("asks for days off, shows the answer and takes a request back", async () => {
    const past = off({ id: "old", from: addDays(today(), -9), to: addDays(today(), -8), status: "approved" });
    const refused = off({
      id: "t2",
      from: addDays(today(), 20),
      to: addDays(today(), 20),
      status: "refused",
      answer: "Too busy",
      note: "party",
    });
    const server = fakeServer({
      "GET /kitchen/my/availability": { body: mine([], [past, off({}), refused]) },
      "POST /kitchen/my/time-off": { status: 201, body: {} },
      "DELETE /kitchen/my/time-off/t1": { body: {} },
    });
    render(<TimesForm staffId={null} go={vi.fn()} />);
    const days = `${dateName(addDays(today(), 10))} to ${dateName(addDays(today(), 12))}`;
    expect(await screen.findByText(days)).toBeTruthy();
    expect(screen.getByText("Waiting for an answer")).toBeTruthy();
    expect(screen.getByText("Refused")).toBeTruthy();
    expect(screen.getByText("party · Too busy")).toBeTruthy();
    // Days off that are over aren't listed.
    expect(screen.queryByText("Approved")).toBeNull();
    type("First day", "2027-07-01");
    type("Last day (empty for one day)", "2027-07-14");
    type("Note for your manager (optional)", "holiday");
    fireEvent.click(screen.getByRole("button", { name: "Ask for these days" }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "POST")).toBe(true));
    expect(server.calls.find((c) => c.method === "POST")!.body).toEqual({ from: "2027-07-01", to: "2027-07-14", note: "holiday" });
    fireEvent.click(screen.getByRole("button", { name: `Take back: ${days}` }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(server.calls.find((c) => c.method === "DELETE")!.path).toBe("/kitchen/my/time-off/t1");
  });

  it("tells a login that is nobody in the staff list what to do", async () => {
    fakeServer({ "GET /kitchen/my/availability": { body: { me: null, availability: [], timeOff: [] } } });
    render(<TimesForm staffId={null} go={vi.fn()} />);
    expect(await screen.findByText(/isn't linked to a person in the staff list yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });
});

describe("a planner on one person's times", () => {
  it("reads that person's entries and writes with their id; days off are approved at once", async () => {
    const server = fakeServer({
      "GET /kitchen/availability": { body: { availability: [mondays] } },
      "GET /kitchen/time-off": { body: { timeOff: [off({ status: "approved" })] } },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
      "POST /kitchen/availability": { status: 201, body: {} },
      "POST /kitchen/time-off": { status: 201, body: {} },
    });
    const go = vi.fn();
    render(<TimesForm staffId="p1" go={go} />);
    expect(await screen.findByRole("heading", { name: "When Ann can work" })).toBeTruthy();
    expect(server.calls.map((c) => c.path).sort()).toEqual([
      "/kitchen/availability?staffId=p1",
      "/kitchen/people",
      "/kitchen/time-off?staffId=p1",
    ]);
    expect(screen.getByText("Approved")).toBeTruthy();
    type("Day", "2027-02-03");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(server.sent("/kitchen/availability")).toHaveLength(3));
    expect(server.calls.find((c) => c.method === "POST" && c.path === "/kitchen/availability")!.body).toMatchObject({
      staffId: "p1",
      kind: "unavailable",
      day: "2027-02-03",
    });
    type("First day", "2027-07-01");
    fireEvent.click(screen.getByRole("button", { name: "Write down as approved" }));
    await waitFor(() => expect(server.calls.some((c) => c.path === "/kitchen/time-off" && c.method === "POST")).toBe(true));
    expect(server.calls.find((c) => c.path === "/kitchen/time-off" && c.method === "POST")!.body).toEqual({
      staffId: "p1",
      from: "2027-07-01",
      to: null,
      note: "",
    });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(go).toHaveBeenCalledWith("roster/asks");
  });
});
