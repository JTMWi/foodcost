import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, dateName, dayName, today } from "../src/days.ts";
import type { MyRoster, ToldShift } from "../src/mine.ts";
import { MyShifts } from "../src/screens/Mine.tsx";
import { fakeServer } from "./server.ts";

/* A person's own screen. Days are counted from today, as the screen does. */
const cook = { id: "co1", name: "Bistro", role: "cook", currency: "EUR" };
const now = today();
const day = (n: number) => addDays(now, n);
const told = (id: string, patch: Partial<ToldShift>): ToldShift => ({
  id,
  siteId: "s1",
  positionId: null,
  staffId: "me",
  day: day(1),
  startMin: 540,
  endMin: 780,
  breakMin: 0,
  note: null,
  ...patch,
});
const roster = (patch: Partial<MyRoster> = {}): MyRoster => ({
  me: { id: "me", name: "Ann" },
  shifts: [told("later", { day: day(8), startMin: 1080, endMin: 1500, positionId: "c1", note: "Bring your knives" }), told("first", {})],
  colleagues: [told("bob", { staffId: "p2", startMin: 840, endMin: 1080 })],
  open: [told("o1", { staffId: null, day: day(3), positionId: "c1" }), told("o2", { staffId: null, day: day(4) })],
  requests: [],
  notices: [],
  names: { staff: { p2: "Bob" }, positions: { c1: "Cook" }, sites: { s1: "Main" } },
  ...patch,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("my shifts", () => {
  it("asks for the next six weeks and shows my shifts in order, with who else works", async () => {
    const server = fakeServer({ "GET /kitchen/my/roster": { body: roster() } });
    render(<MyShifts company={cook} go={vi.fn()} />);
    expect(await screen.findByText("Coming up")).toBeTruthy();
    expect(server.calls[0]!.path).toBe(`/kitchen/my/roster?from=${now}&to=${day(41)}&today=${now}`);
    const lines = [...document.querySelectorAll(".fc-line")].map((l) => l.textContent);
    // Tomorrow 09:00 to 13:00 first; the later one runs past midnight.
    expect(lines[0]).toBe(`${dayName(day(1))}Main09:00–13:00`);
    expect(lines[1]).toBe(`${dayName(day(8))}Cook · Main · Bring your knives18:00–01:00`);
    expect(screen.getByText("Who else works")).toBeTruthy();
    expect(lines[2]).toBe(`${dayName(day(1))}Bob · Main14:00–18:00`);
  });

  it("shows only the start of an open-ended shift", async () => {
    fakeServer({
      "GET /kitchen/my/roster": {
        body: roster({ shifts: [told("long", { startMin: 1020, endMin: 1020, hideEnd: true })], colleagues: [], open: [] }),
      },
    });
    render(<MyShifts company={cook} go={vi.fn()} />);
    await screen.findByText("Coming up");
    expect([...document.querySelectorAll(".fc-line")].map((l) => l.textContent)).toEqual([`${dayName(day(1))}Mainfrom 17:00`]);
  });

  it("tells a login that is nobody in the staff list what to do", async () => {
    fakeServer({ "GET /kitchen/my/roster": { body: { me: null } } });
    render(<MyShifts company={cook} go={vi.fn()} />);
    expect(await screen.findByText(/isn't linked to a person in the staff list yet/)).toBeTruthy();
    expect(screen.queryByText("Coming up")).toBeNull();
  });

  it("says so when nothing is planned, and leaves out what isn't there", async () => {
    fakeServer({ "GET /kitchen/my/roster": { body: roster({ shifts: [], colleagues: [], open: [] }) } });
    render(<MyShifts company={cook} go={vi.fn()} />);
    expect(await screen.findByText("No shifts for you in the next six weeks.")).toBeTruthy();
    expect(screen.queryByText("Who else works")).toBeNull();
    expect(screen.queryByText("Open shifts")).toBeNull();
  });

  it("shows what a publish changed for me until I confirm it", async () => {
    let seen = false;
    const notice = {
      eventId: "e1",
      at: 1,
      siteId: "s1",
      from: day(0),
      to: day(6),
      seenAt: null as number | null,
      changes: [
        { shiftId: "first", kind: "new" as const, before: null, after: told("first", {}) },
        { shiftId: "x", kind: "changed" as const, before: told("x", { day: day(2) }), after: told("x", { day: day(2), startMin: 600 }) },
        { shiftId: "y", kind: "removed" as const, before: told("y", { day: day(5) }), after: null },
      ],
    };
    const server = fakeServer({
      "GET /kitchen/my/roster": () => ({
        body: roster({
          notices: [
            { ...notice, seenAt: seen ? 5 : null },
            { ...notice, eventId: "old", seenAt: 2 },
          ],
        }),
      }),
      "POST /kitchen/my/notices/e1/seen": () => {
        seen = true;
        return { body: { seenAt: 5 } };
      },
    });
    render(<MyShifts company={cook} go={vi.fn()} />);
    const title = `The roster of ${dateName(day(0))} to ${dateName(day(6))} changed for you`;
    const news = within(await screen.findByRole("region", { name: title }));
    expect(news.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      `New: ${dayName(day(1))}, 09:00–13:00`,
      `Changed: ${dayName(day(2))}, 10:00–13:00 (was ${dayName(day(2))}, 09:00–13:00)`,
      `No longer yours: ${dayName(day(5))}, 09:00–13:00`,
    ]);
    // The one already confirmed isn't shown again.
    expect(screen.getAllByRole("button", { name: "I've seen this" })).toHaveLength(1);
    fireEvent.click(news.getByRole("button", { name: "I've seen this" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: title })).toBeNull());
    expect(server.sent("/kitchen/my/notices/e1/seen")).toHaveLength(1);
  });

  it("asks for an open shift and takes the request back", async () => {
    let requests: MyRoster["requests"] = [];
    const server = fakeServer({
      "GET /kitchen/my/roster": () => ({ body: roster({ requests }) }),
      "POST /kitchen/my/shift-requests": () => {
        requests = [{ id: "r1", shiftId: "o1", status: "asked" }];
        return { status: 201, body: { request: requests[0] } };
      },
      "DELETE /kitchen/my/shift-requests/r1": () => {
        requests = [];
        return { body: {} };
      },
    });
    render(<MyShifts company={cook} go={vi.fn()} />);
    const when = `${dayName(day(3))}, 09:00–13:00`;
    fireEvent.click(await screen.findByRole("button", { name: `Ask for the shift on ${when}` }));
    expect(await screen.findByText("Asked. Your manager answers; you see the answer here.")).toBeTruthy();
    const post = server.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe(`/kitchen/my/shift-requests?today=${now}`);
    expect(post.body).toEqual({ shiftId: "o1" });
    expect(screen.getByText("Asked")).toBeTruthy();
    // The other open shift can still be asked for; this one can only be taken back.
    expect(screen.queryByRole("button", { name: `Ask for the shift on ${when}` })).toBeNull();
    expect(screen.getByRole("button", { name: `Ask for the shift on ${dayName(day(4))}, 09:00–13:00` })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Take back my request for ${when}` }));
    expect(await screen.findByText("Request taken back.")).toBeTruthy();
    expect(server.calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/kitchen/my/shift-requests/r1"]);
  });

  it("shows the manager's answer on a request, and why asking failed", async () => {
    fakeServer({
      "GET /kitchen/my/roster": {
        body: roster({
          requests: [
            { id: "r1", shiftId: "o1", status: "refused" },
            { id: "r2", shiftId: "o2", status: "accepted" },
          ],
        }),
      },
    });
    render(<MyShifts company={cook} go={vi.fn()} />);
    expect(await screen.findByText("Not given to you")).toBeTruthy();
    expect(screen.getByText("Yours once the roster is published")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Ask for the shift/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Take back/ })).toBeNull();
    cleanup();

    fakeServer({
      "GET /kitchen/my/roster": { body: roster() },
      "POST /kitchen/my/shift-requests": {
        status: 400,
        body: { error: "This shift is for the position Cook, which isn't one of yours. Ask your manager." },
      },
    });
    render(<MyShifts company={cook} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: `Ask for the shift on ${dayName(day(3))}, 09:00–13:00` }));
    expect((await screen.findByRole("alert")).textContent).toContain("which isn't one of yours");
  });

  it("leads to the times and days off", async () => {
    fakeServer({ "GET /kitchen/my/roster": { body: roster() } });
    const go = vi.fn();
    render(<MyShifts company={cook} go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "When I can work and days off" }));
    expect(go).toHaveBeenCalledWith("my/times");
  });
});
