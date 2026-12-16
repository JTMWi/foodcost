import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayName } from "../src/days.ts";
import { changeOf, dropAt, dropKey, dropOf } from "../src/move.tsx";
import type { Shift } from "../src/roster.ts";
import { Roster } from "../src/screens/Roster.tsx";
import { fakeServer, type Call } from "./server.ts";

/* Moving a shift on the roster by hand: picked up and put down with buttons, or dragged. 4 January 2027 is a Monday. */
const owner = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };
const people = [
  { id: "p1", name: "Ann", positionIds: [], archived: false },
  { id: "p2", name: "Bob", positionIds: [], archived: false },
  { id: "p3", name: "Old Cy", positionIds: [], archived: true },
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
  shift("a", { staffId: "p1", start: "18:00", end: "23:00" }),
  shift("b", { day: "2027-01-05", state: "never" }),
  shift("r", { day: "2027-01-06", staffId: "p2", seriesId: "r1" }),
  shift("d", { day: "2027-01-07", staffId: "p2", start: "12:00", end: "15:00", state: "removed" }),
];
const routes = (more: Record<string, { status?: number; body?: unknown } | ((call: Call) => { body?: unknown })> = {}) => ({
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  "GET /kitchen/positions": { body: [] },
  "GET /kitchen/people": { body: { people } },
  "GET /kitchen/roster": { body: { shifts: week } },
  "GET /kitchen/roster/hours": { body: { people: [] } },
  "GET /kitchen/roster/templates": { body: { templates: [] } },
  "GET /kitchen/roster/labour": { body: { minutes: 0, openMinutes: 0, cents: null, hidden: false, noWage: 0, days: [] } },
  "GET /kitchen/roster/labour/markups": { body: { markups: {}, mayChange: false } },
  "GET /kitchen/roster/checks": { body: { findings: [] } },
  "PUT /kitchen/shifts/a": { body: {} },
  "PUT /kitchen/shifts/b": { body: {} },
  "PUT /kitchen/shifts/r": { body: {} },
  ...more,
});
const dayOf = (iso: string) => within(screen.getByRole("region", { name: dayName(iso) }));
const bar = () => within(screen.getByRole("region", { name: "Move a shift" }));
const grip = (name: string) => screen.findByRole("button", { name });
const said = () => screen.getAllByRole("status").map((n) => n.textContent);
const dayChecks = (server: ReturnType<typeof fakeServer>) =>
  server.calls.filter((c) => /roster\/checks\?from=(\S{10})&to=\1&/.test(c.path));
const puts = (server: ReturnType<typeof fakeServer>) => server.calls.filter((c) => c.method === "PUT");

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("where a shift can be let go", () => {
  it("names a day or a person, and changes nothing when the shift is already there", () => {
    const s = { day: "2027-01-04", staffId: "p1" };
    expect(dropOf(dropKey({ kind: "day", day: "2027-01-05" }))).toEqual({ kind: "day", day: "2027-01-05" });
    expect(dropOf(dropKey({ kind: "person", staffId: null }))).toEqual({ kind: "person", staffId: null });
    expect(dropOf("day:soon")).toBeNull();
    expect(dropOf(null)).toBeNull();
    expect(changeOf(s, { kind: "day", day: "2027-01-06" })).toEqual({ change: { day: "2027-01-06" }, back: { day: "2027-01-04" } });
    expect(changeOf(s, { kind: "person", staffId: null })).toEqual({ change: { staffId: null }, back: { staffId: "p1" } });
    expect(changeOf(s, { kind: "day", day: "2027-01-04" })).toBeNull();
    expect(changeOf(s, { kind: "person", staffId: "p1" })).toBeNull();
    // A browser that can't say what is under a point drops nowhere.
    expect(dropAt(10, 10)).toBeNull();
  });
});

describe("moving a shift on the roster", () => {
  it("picks a shift up and puts it on another day, says what the checks think, and takes it back", async () => {
    const server = fakeServer(
      routes({
        "GET /kitchen/roster/checks": {
          body: {
            findings: [
              {
                check: "daily_rest",
                level: "block",
                overridden: false,
                shiftId: "a",
                staffId: "p1",
                day: "2027-01-06",
                message: "Ann has 9 hours of rest.",
              },
              {
                check: "week_hours",
                level: "warn",
                overridden: false,
                shiftId: "a",
                staffId: "p1",
                day: "2027-01-06",
                message: "Ann is over 38 hours.",
              },
              {
                check: "daily_rest",
                level: "block",
                overridden: true,
                shiftId: "a",
                staffId: "p1",
                day: "2027-01-06",
                message: "Let through.",
              },
              {
                check: "daily_rest",
                level: "block",
                overridden: false,
                shiftId: "b",
                staffId: "p2",
                day: "2027-01-06",
                message: "Someone else.",
              },
            ],
          },
        },
      }),
    );
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await grip("Move 18:00–23:00, Ann"));
    expect(bar().getByRole("status").textContent).toBe(
      'Moving 18:00–23:00, Ann. Choose "Move here" on a day, or the person who takes it. Escape cancels.',
    );
    // Its own day is not a place to go; every other day is.
    expect(dayOf("2027-01-04").getByRole("button", { name: "Leave it here" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Move to / })).toHaveLength(6);
    expect(screen.queryByRole("link", { name: /Add a shift/ })).toBeNull();
    fireEvent.click(dayOf("2027-01-06").getByRole("button", { name: `Move to ${dayName("2027-01-06")}` }));
    await waitFor(() => expect(puts(server)).toHaveLength(1));
    expect(puts(server)[0]).toMatchObject({ path: "/kitchen/shifts/a", body: { day: "2027-01-06" } });
    await waitFor(() =>
      expect(said()).toContain(
        `18:00–23:00, Ann moved to ${dayName("2027-01-06")}. It can't be published like this: Ann has 9 hours of rest. Mind: Ann is over 38 hours.`,
      ),
    );
    // The checks of the day it went to, at its site.
    expect(dayChecks(server)[0]?.path).toBe("/kitchen/roster/checks?from=2027-01-06&to=2027-01-06&siteId=s1");
    expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo the move" }));
    await waitFor(() => expect(puts(server)).toHaveLength(2));
    expect(puts(server)[1]).toMatchObject({ path: "/kitchen/shifts/a", body: { day: "2027-01-04" } });
    await waitFor(() => expect(said()).toContain("The shift is back where it was."));
    expect(screen.queryByRole("button", { name: "Undo the move" })).toBeNull();
  });

  it("gives a shift to someone else or to nobody, and never offers who has it or who left", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await grip("Move 18:00–23:00, Ann"));
    expect(bar().queryByRole("button", { name: "Give to Ann" })).toBeNull();
    expect(bar().queryByRole("button", { name: /Old Cy/ })).toBeNull();
    fireEvent.click(bar().getByRole("button", { name: "Give to Bob" }));
    await waitFor(() => expect(puts(server)).toHaveLength(1));
    expect(puts(server)[0]).toMatchObject({ path: "/kitchen/shifts/a", body: { staffId: "p2" } });
    await waitFor(() => expect(said()).toContain(`18:00–23:00 on ${dayName("2027-01-04")} is now Bob's.`));

    fireEvent.click(await grip("Move 18:00–23:00, Ann"));
    fireEvent.click(bar().getByRole("button", { name: "Nobody yet (open shift)" }));
    await waitFor(() => expect(puts(server)).toHaveLength(2));
    expect(puts(server)[1]?.body).toEqual({ staffId: null });
    await waitFor(() => expect(said()).toContain("18:00–23:00, Ann is now an open shift."));
    // Nobody has it, so no check is about it.
    expect(dayChecks(server)).toHaveLength(1);

    // An open shift has nobody to take it from.
    fireEvent.click(await grip("Move 09:00–12:00, Open shift"));
    expect(bar().queryByRole("button", { name: "Nobody yet (open shift)" })).toBeNull();
    expect(bar().getByRole("button", { name: "Give to Ann" })).toBeTruthy();
  });

  it("says that a moved repeat no longer follows its repeat", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await grip("Move 09:00–12:00, Bob"));
    fireEvent.click(dayOf("2027-01-08").getByRole("button", { name: /^Move to/ }));
    await waitFor(() => expect(said()).toContain(`09:00–12:00, Bob moved to ${dayName("2027-01-08")}. It no longer follows its repeat.`));
    // Only this one moves: no "following" or "all".
    expect(puts(server)[0]?.body).toEqual({ day: "2027-01-08" });
  });

  it("shows the server's reason when the move is refused, and leaves the shift where it was", async () => {
    const server = fakeServer(
      routes({ "PUT /kitchen/shifts/a": { status: 409, body: { error: "Ann already works 17:00–22:00 that day at Bar." } } }),
    );
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await grip("Move 18:00–23:00, Ann"));
    fireEvent.click(dayOf("2027-01-05").getByRole("button", { name: /^Move to/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Ann already works 17:00–22:00 that day at Bar.");
    expect(screen.queryByRole("button", { name: "Undo the move" })).toBeNull();
    expect(dayChecks(server)).toHaveLength(0);
  });

  it("cancels with Escape, with the same handle or with a button, and sends nothing", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    const handle = await grip("Move 18:00–23:00, Ann");
    fireEvent.click(handle);
    expect(handle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull();
    expect(handle.getAttribute("aria-pressed")).toBe("false");
    // The keyboard is back on the handle it left.
    expect(document.activeElement).toBe(handle);
    fireEvent.click(handle);
    fireEvent.click(handle);
    expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull();
    fireEvent.click(handle);
    fireEvent.click(bar().getByRole("button", { name: "Cancel" }));
    fireEvent.click(handle);
    fireEvent.click(dayOf("2027-01-04").getByRole("button", { name: "Leave it here" }));
    expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull();
    expect(puts(server)).toHaveLength(0);
    expect(dayOf("2027-01-05").getByRole("link", { name: /Add a shift/ })).toBeTruthy();
  });

  it("has no handle on a shift that was taken off, and none for someone who only reads", async () => {
    fakeServer(routes());
    const { unmount } = render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    await grip("Move 18:00–23:00, Ann");
    expect(screen.getAllByRole("button", { name: /^Move / })).toHaveLength(3);
    expect(dayOf("2027-01-07").queryByRole("button", { name: /^Move / })).toBeNull();
    unmount();
    render(<Roster company={{ ...owner, role: "cook" }} view="week" day="2027-01-04" go={vi.fn()} />);
    await screen.findByText(/18:00–23:00/);
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
  });

  it("offers the day before and after in the day view", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="day" day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await grip("Move 18:00–23:00, Ann"));
    expect(bar().getByRole("status").textContent).toMatch(/Choose another day, or the person who takes it/);
    expect(bar().getByRole("button", { name: `Move to ${dayName("2027-01-03")}` })).toBeTruthy();
    fireEvent.click(bar().getByRole("button", { name: `Move to ${dayName("2027-01-05")}` }));
    await waitFor(() => expect(puts(server)[0]?.body).toEqual({ day: "2027-01-05" }));
  });

  it("drags a shift with a mouse or a finger to the day or the person under the pointer", async () => {
    const server = fakeServer(routes());
    render(<Roster company={owner} view="week" day="2027-01-04" go={vi.fn()} />);
    const handle = await grip("Move 18:00–23:00, Ann");
    let under: Element | null = null;
    document.elementFromPoint = () => under;
    const pointer = (type: string, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
      Object.assign(e, { pointerId: 1, isPrimary: true });
      fireEvent(handle, e);
    };
    try {
      // A shaky tap is not a drag.
      pointer("pointerdown", 100, 100);
      pointer("pointermove", 103, 102);
      expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull();
      pointer("pointerup", 103, 102);

      pointer("pointerdown", 100, 100);
      pointer("pointermove", 100, 130);
      // The places appear while it is held; the one under the pointer is marked.
      const target = screen.getByRole("region", { name: dayName("2027-01-09") });
      under = within(target).getByText("No shifts");
      pointer("pointermove", 100, 300);
      expect(target.className).toContain("sh-daycol--over");
      pointer("pointerup", 100, 300);
      // The click a browser sends after a drag picks nothing up.
      fireEvent.click(handle);
      await waitFor(() => expect(puts(server)).toHaveLength(1));
      expect(puts(server)[0]).toMatchObject({ path: "/kitchen/shifts/a", body: { day: "2027-01-09" } });
      await waitFor(() => expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull());

      // Let go over a name.
      const again = await grip("Move 18:00–23:00, Ann");
      const drag = (type: string, x: number, y: number) => {
        const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
        Object.assign(e, { pointerId: 2, isPrimary: true });
        fireEvent(again, e);
      };
      drag("pointerdown", 100, 100);
      drag("pointermove", 100, 140);
      under = bar().getByRole("button", { name: "Give to Bob" });
      drag("pointermove", 100, 500);
      drag("pointerup", 100, 500);
      await waitFor(() => expect(puts(server)).toHaveLength(2));
      expect(puts(server)[1]?.body).toEqual({ staffId: "p2" });

      // Let go over nothing: it stays.
      const third = await grip("Move 18:00–23:00, Ann");
      under = null;
      for (const [type, y] of [
        ["pointerdown", 100],
        ["pointermove", 160],
        ["pointerup", 160],
      ] as const) {
        const e = new MouseEvent(type, { bubbles: true, clientX: 100, clientY: y, button: 0 });
        Object.assign(e, { pointerId: 3, isPrimary: true });
        fireEvent(third, e);
      }
      expect(screen.queryByRole("region", { name: "Move a shift" })).toBeNull();
      expect(puts(server)).toHaveLength(2);
    } finally {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    }
  });
});
