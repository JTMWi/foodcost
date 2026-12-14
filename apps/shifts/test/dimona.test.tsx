import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DimonaLines, DimonaList, whatOf } from "../src/screens/Dimona.tsx";
import { fakeServer } from "./server.ts";

/* The Dimona list: two weeks of lines, what each asks for, and what marking one sends. 4 January 2027 is a Monday. */
const fields = (over: object) => ({
  workerType: "EXT",
  startingDate: "2027-01-05",
  endingDate: "2027-01-05",
  startingTime: "18:00",
  endingTime: "22:00",
  plannedHoursNumber: null,
  ...over,
});
const line = (over: object) => ({
  key: "day:s1",
  kind: "day",
  staffId: "bob",
  name: "Bob",
  fields: fields({}),
  due: { day: "2027-01-05", min: 1080 },
  status: "todo",
  draft: false,
  filed: null,
  ...over,
});
const lines = [
  line({}),
  line({
    key: "quarter:c1:2027-Q1",
    kind: "quarter",
    staffId: "ann",
    name: "Ann",
    fields: fields({
      workerType: "STU",
      startingDate: "2027-01-01",
      endingDate: "2027-03-31",
      startingTime: null,
      endingTime: null,
      plannedHoursNumber: 14,
    }),
    due: { day: "2027-01-06", min: 540 },
    status: "change",
    draft: true,
    filed: {
      fields: fields({
        workerType: "STU",
        startingDate: "2027-01-01",
        endingDate: "2027-03-31",
        startingTime: null,
        endingTime: null,
        plannedHoursNumber: 13,
      }),
      at: 5,
      number: null,
    },
  }),
  line({
    key: "day:s3",
    name: "Eve",
    staffId: "eve",
    status: "cancel",
    due: { day: "2027-01-07", min: 1440 },
    fields: fields({ startingDate: "2027-01-07", endingDate: "2027-01-07" }),
  }),
  line({
    key: "hire:c9",
    kind: "hire",
    name: "Dan",
    staffId: "dan",
    status: "filed",
    fields: fields({ workerType: "OTH", startingDate: "2027-01-11", endingDate: null, startingTime: null, endingTime: null }),
  }),
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("what a line declares", () => {
  it("is said in words for each kind", () => {
    expect(whatOf("day", fields({}) as never)).toBe("Jan 5, 2027, 18:00 to 22:00");
    expect(whatOf("quarter", fields({ startingDate: "2027-01-01", endingDate: "2027-03-31", plannedHoursNumber: 14 }) as never)).toBe(
      "Jan 1, 2027 to Mar 31, 2027, 14 hours planned",
    );
    expect(whatOf("quarter", fields({ startingDate: "2027-01-10", endingDate: "2027-03-31" }) as never)).toBe(
      "Jan 10, 2027 to Mar 31, 2027",
    );
    expect(whatOf("hire", fields({ startingDate: "2027-01-11", endingDate: null }) as never)).toBe("Starts on Jan 11, 2027");
  });
});

describe("the Dimona list", () => {
  it("shows two weeks of lines with what each asks for and by when", async () => {
    const server = fakeServer({ "GET /kitchen/dimona": { body: { lines, missingNumbers: ["ann", "eve"] } } });
    const go = vi.fn();
    render(<DimonaList day="2027-01-06" go={go} />);
    expect(await screen.findByText("Bob, extra")).toBeTruthy();
    expect(server.sent("/kitchen/dimona")[0]!.path).toBe("/kitchen/dimona?from=2027-01-04&to=2027-01-17");
    expect(screen.getByText("To file before Jan 5, 2027, 18:00")).toBeTruthy();
    expect(screen.getByText("Ann, student")).toBeTruthy();
    expect(screen.getByText("Changed since it was filed. Change it before Jan 6, 2027, 09:00.")).toBeTruthy();
    expect(screen.getByText("Filed as: Jan 1, 2027 to Mar 31, 2027, 13 hours planned")).toBeTruthy();
    expect(screen.getByText("Not published yet: staff have not been told.")).toBeTruthy();
    expect(screen.getByText("No longer planned. Cancel it before the end of Jan 7, 2027.")).toBeTruthy();
    expect(screen.getByText("Dan, fixed staff")).toBeTruthy();
    expect(screen.getByText("Filed")).toBeTruthy();
    expect(screen.getByText(/No national number on file for: Ann, Eve\./)).toBeTruthy();
    // The file comes from the server, for a spreadsheet with a decimal comma.
    const file = screen.getByRole("link", { name: "Download as a file (CSV)" });
    expect(file.getAttribute("href")).toBe("/api/kitchen/dimona?from=2027-01-04&to=2027-01-17&format=csv&sep=semicolon");
    fireEvent.click(screen.getByRole("button", { name: "Two weeks later" }));
    expect(go).toHaveBeenCalledWith("dimona/2027-01-18");
  });

  it("marks a line with the days on the screen, takes a mark off again, and shows what the server refuses", async () => {
    const server = fakeServer({
      "GET /kitchen/dimona": { body: { lines, missingNumbers: [] } },
      "POST /kitchen/dimona/filed": (call) =>
        (call.body as { key: string }).key === "day:s3"
          ? { status: 400, body: { error: "That line isn't on the list any more. Open the list again." } }
          : { status: 201, body: {} },
      "POST /kitchen/dimona/unfiled": { body: { ok: true } },
    });
    render(<DimonaList day="2027-01-04" go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as filed: Bob" }));
    await screen.findByText("Bob, extra");
    expect(server.sent("/kitchen/dimona/filed")[0]!.body).toEqual({ key: "day:s1", from: "2027-01-04", to: "2027-01-17" });
    fireEvent.click(await screen.findByRole("button", { name: "Mark as changed: Ann" }));
    await screen.findByText("Bob, extra");
    expect(server.sent("/kitchen/dimona/filed")[1]!.body).toMatchObject({ key: "quarter:c1:2027-Q1" });
    fireEvent.click(await screen.findByRole("button", { name: "Take the mark off: Dan" }));
    await screen.findByText("Bob, extra");
    expect(server.sent("/kitchen/dimona/unfiled")[0]!.body).toEqual({ key: "hire:c9" });
    // The list is read again after each mark.
    expect(server.sent("/kitchen/dimona").length).toBe(4);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as cancelled: Eve" }));
    expect(await screen.findByText("That line isn't on the list any more. Open the list again.")).toBeTruthy();
  });

  it("says so when there is nothing to declare, and offers no file", async () => {
    fakeServer({ "GET /kitchen/dimona": { body: { lines: [], missingNumbers: [] } } });
    render(<DimonaList day="2027-01-04" go={vi.fn()} />);
    expect(await screen.findByText("Nothing to declare for these two weeks.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Download as a file (CSV)" })).toBeNull();
  });
});

describe("one person's Dimona lines", () => {
  it("asks for that person only and marks a line as filed", async () => {
    const server = fakeServer({
      "GET /kitchen/dimona": { body: { lines: [line({ key: "day:bob", staffId: "bob" })], missingNumbers: [] } },
      "POST /kitchen/dimona/filed": { body: {} },
    });
    render(<DimonaLines from="2026-12-21" to="2027-04-04" staffId="bob" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Mark as filed: Bob/ }));
    await screen.findByRole("button", { name: /^Mark as filed: Bob/ });
    expect(server.sent("/kitchen/dimona")[0]!.path).toBe("/kitchen/dimona?from=2026-12-21&to=2027-04-04&staffId=bob");
    expect(server.sent("/kitchen/dimona/filed")[0]!.body).toEqual({ key: "day:bob", from: "2026-12-21", to: "2027-04-04" });
  });

  it("sends the RSZ's declaration number when one is typed, trimmed, and shows the number on record", async () => {
    let filed = false;
    const server = fakeServer({
      "GET /kitchen/dimona": () => ({
        body: {
          lines: [
            filed
              ? line({
                  key: "day:bob",
                  staffId: "bob",
                  status: "filed",
                  filed: { fields: line({}).fields, at: 1, number: "DIM-2027-0001" },
                })
              : line({ key: "day:bob", staffId: "bob" }),
          ],
          missingNumbers: [],
        },
      }),
      "POST /kitchen/dimona/filed": () => {
        filed = true;
        return { status: 201, body: {} };
      },
    });
    render(<DimonaLines from="2026-12-21" to="2027-04-04" staffId="bob" />);
    const field = await screen.findByLabelText(/^RSZ declaration number for Bob, .*\(optional\)$/);
    fireEvent.change(field, { target: { value: "  DIM-2027-0001 " } });
    fireEvent.click(screen.getByRole("button", { name: /^Mark as filed: Bob/ }));
    expect(await screen.findByText("RSZ declaration number: DIM-2027-0001")).toBeTruthy();
    expect(server.sent("/kitchen/dimona/filed")[0]!.body).toEqual({
      key: "day:bob",
      from: "2026-12-21",
      to: "2027-04-04",
      number: "DIM-2027-0001",
    });
    // A filed line has no field any more.
    expect(screen.queryByLabelText(/^RSZ declaration number for/)).toBeNull();
  });

  it("says when there is nothing for the person", async () => {
    fakeServer({ "GET /kitchen/dimona": { body: { lines: [], missingNumbers: [] } } });
    render(<DimonaLines from="2026-12-21" to="2027-04-04" staffId="bob" />);
    expect(await screen.findByText("Nothing to declare for this person in this time.")).toBeTruthy();
  });
});
