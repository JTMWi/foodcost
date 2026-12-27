import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FreeScreen } from "../src/screens/Free.tsx";
import { fakeServer } from "./server.ts";

/* The "Who is free" screen. 4 January 2027 is a Monday. */
afterEach(cleanup);
const people = [
  { id: "p1", name: "Ann", positionIds: ["c1"], archived: false },
  { id: "p2", name: "Bob", positionIds: ["c2"], archived: false },
  { id: "p3", name: "Old", positionIds: [], archived: true },
];
const roster = {
  shifts: [{ id: "a", staffId: "p2", day: "2027-01-05", startMin: 540, endMin: 720, state: "same" }],
  marks: [{ staffId: "p1", day: "2027-01-06", kind: "unavailable", startMin: null, endMin: null, note: null }],
  timeOff: [],
};
const server = () =>
  fakeServer({
    "GET /kitchen/people": { body: { people } },
    "GET /kitchen/positions": {
      body: [
        { id: "c1", name: "Cook" },
        { id: "c2", name: "Server" },
      ],
    },
    "GET /kitchen/roster": { body: roster },
  });

describe("who is free", () => {
  it("asks for the days picked and shows each person's days in words", async () => {
    const s = server();
    render(<FreeScreen from="2027-01-04" go={() => {}} />);
    const row = within((await screen.findByText("Ann")).closest("tr")!);
    expect(row.getByText("Can't work")).toBeTruthy();
    expect(within(screen.getByText("Bob").closest("tr")!).getByText("Has a shift 09:00–12:00")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
    expect(s.calls.find((c) => c.path.startsWith("/kitchen/roster"))!.path).toBe("/kitchen/roster?from=2027-01-04&to=2027-01-10");
  });

  it("keeps only people free on every day, and can cut by position", async () => {
    server();
    render(<FreeScreen from="2027-01-04" go={() => {}} />);
    await screen.findByText("Ann");
    fireEvent.click(screen.getByLabelText("Only people free on every day"));
    expect(screen.getByText("Nobody is free on every one of these days.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Only people free on every day"));
    fireEvent.change(screen.getByLabelText("Position"), { target: { value: "c2" } });
    await waitFor(() => expect(screen.queryByText("Ann")).toBeNull());
    expect(screen.getByText("Bob")).toBeTruthy();
  });
});
