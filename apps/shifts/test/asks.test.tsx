import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dateName, dayName, today } from "../src/days.ts";
import { Asks } from "../src/screens/Asks.tsx";
import { fakeServer } from "./server.ts";

/* What waits for a planner: days off, requests for open shifts, and who has seen a publish. */
const now = today();
const d10 = addDays(now, 10);
const d12 = addDays(now, 12);
const days = `${dateName(d10)} to ${dateName(d12)}`;
const base = {
  "GET /kitchen/swaps": { body: { taken: [], open: [] } },
  "GET /kitchen/sites": {
    body: [
      { id: "s1", name: "Main" },
      { id: "s2", name: "Bar" },
    ],
  },
  "GET /kitchen/people": {
    body: {
      people: [
        { id: "p1", name: "Ann", archived: false },
        { id: "p2", name: "Bob", archived: false },
        { id: "p3", name: "Old", archived: true },
      ],
    },
  },
  "GET /kitchen/positions": { body: [{ id: "c1", name: "Cook" }] },
  "GET /kitchen/time-off": {
    body: {
      timeOff: [
        { id: "t1", staffId: "p1", from: d10, to: d12, note: "wedding", status: "asked", answer: null },
        { id: "t2", staffId: "p2", from: d10, to: d10, note: null, status: "approved", answer: null },
      ],
    },
  },
  "GET /kitchen/shift-requests": {
    body: {
      requests: [{ id: "r1", shiftId: "o1", staffId: "p2", status: "asked" }],
      shifts: [{ id: "o1", siteId: "s2", positionId: "c1", staffId: null, day: addDays(now, 3), startMin: 600, endMin: 840 }],
    },
  },
  "GET /kitchen/roster/seen": {
    body: {
      publishes: [
        {
          eventId: "e1",
          at: Date.UTC(2027, 0, 2, 12),
          from: "2027-01-04",
          to: "2027-01-10",
          people: [
            { staffId: "p2", seenAt: null },
            { staffId: "p1", seenAt: 5 },
            { staffId: "gone", seenAt: null },
          ],
        },
      ],
    },
  },
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("requests and days off", () => {
  it("lists only what waits for an answer, from today on", async () => {
    const server = fakeServer(base);
    render(<Asks go={vi.fn()} />);
    expect(await screen.findByText("wedding")).toBeTruthy();
    expect(server.sent("/kitchen/time-off")[0]!.path).toBe(`/kitchen/time-off?from=${now}`);
    // Bob's days off are approved already: nothing to answer.
    expect(screen.getAllByRole("button", { name: /^Approve / })).toHaveLength(1);
    expect(screen.getByText(`Bob asks for ${dayName(addDays(now, 3))}, 10:00–14:00`)).toBeTruthy();
    expect(screen.getByText("Cook · Bar")).toBeTruthy();
  });

  it("approves days off with an answer and says how many shifts are still planned", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/time-off/t1/answer": { body: { planned: 2 } } });
    render(<Asks go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Answer for Ann (optional)"), { target: { value: "Enjoy" } });
    fireEvent.click(screen.getByRole("button", { name: `Approve Ann, ${days}` }));
    expect(
      await screen.findByText("Approved. Ann still has 2 shifts in those days: take them off or give them to someone else."),
    ).toBeTruthy();
    expect(server.calls.find((c) => c.method === "POST")!.body).toEqual({ approve: true, answer: "Enjoy" });
  });

  it("refuses days off, and approves without shifts in the way", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/time-off/t1/answer": { body: { planned: 0 } } });
    render(<Asks go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: `Refuse Ann, ${days}` }));
    expect(await screen.findByText("Refused. Ann sees your answer.")).toBeTruthy();
    expect(server.calls.find((c) => c.method === "POST")!.body).toEqual({ approve: false, answer: "" });
    fireEvent.click(screen.getByRole("button", { name: `Approve Ann, ${days}` }));
    expect(await screen.findByText("Approved. Ann can't be planned on those days.")).toBeTruthy();
  });

  it("gives an open shift to who asked, or says no", async () => {
    const server = fakeServer({ ...base, "POST /kitchen/shift-requests/r1/answer": { body: { accepted: true } } });
    render(<Asks go={vi.fn()} />);
    const shift = `${dayName(addDays(now, 3))}, 10:00–14:00`;
    fireEvent.click(await screen.findByRole("button", { name: `Give it to Bob: ${shift}` }));
    expect(await screen.findByText("Bob has the shift. Publish the roster to tell them.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `No to Bob: ${shift}` }));
    expect(await screen.findByText("Answered no. The shift stays open.")).toBeTruthy();
    expect(server.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ accept: true }, { accept: false }]);
  });

  it("shows the server's reason when an answer can't be given", async () => {
    fakeServer({
      ...base,
      "POST /kitchen/shift-requests/r1/answer": { status: 400, body: { error: "Bob already works on that day from 09:00 to 15:00." } },
    });
    render(<Asks go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Give it to Bob/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Bob already works");
  });

  it("shows who has seen the last publish of the site chosen", async () => {
    const server = fakeServer(base);
    render(<Asks go={vi.fn()} />);
    const publish = within(await screen.findByRole("region", { name: /^Published / }));
    expect([...publish.getByText(/^Published /).parentElement!.querySelectorAll(".fc-line")].map((l) => l.textContent)).toEqual([
      "AnnSeen",
      "BobNot yet",
      "Someone who leftNot yet",
    ]);
    expect(server.sent("/kitchen/roster/seen").map((c) => c.path)).toEqual(["/kitchen/roster/seen?siteId=s1"]);
    fireEvent.change(screen.getByLabelText("Site"), { target: { value: "s2" } });
    await waitFor(() => expect(server.sent("/kitchen/roster/seen").at(-1)!.path).toBe("/kitchen/roster/seen?siteId=s2"));
  });

  it("says so when nothing waits", async () => {
    fakeServer({
      ...base,
      "GET /kitchen/time-off": { body: { timeOff: [] } },
      "GET /kitchen/shift-requests": { body: { requests: [], shifts: [] } },
      "GET /kitchen/roster/seen": { body: { publishes: [] } },
    });
    render(<Asks go={vi.fn()} />);
    expect(await screen.findByText("Nobody is waiting for an answer about days off.")).toBeTruthy();
    expect(screen.getByText("Nobody asked for an open shift.")).toBeTruthy();
    expect(await screen.findByText("Nothing was published at this site yet.")).toBeTruthy();
  });

  it("opens one person's times and days off, people who left not offered", async () => {
    fakeServer(base);
    const go = vi.fn();
    render(<Asks go={go} />);
    const person = (await screen.findByLabelText("Person")) as HTMLSelectElement;
    expect([...person.options].map((o) => o.textContent)).toEqual(["Ann", "Bob"]);
    fireEvent.change(person, { target: { value: "p2" } });
    fireEvent.click(screen.getByRole("button", { name: "Open their times and days off" }));
    expect(go).toHaveBeenCalledWith("roster/times/p2");
    fireEvent.click(screen.getByRole("button", { name: "Back to the roster" }));
    expect(go).toHaveBeenCalledWith("roster");
  });
});
