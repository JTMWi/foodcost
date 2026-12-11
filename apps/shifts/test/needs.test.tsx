import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NeedsForm } from "../src/screens/Needs.tsx";
import { fakeServer } from "./server.ts";

/* Staffing needs: how many people per position and weekday, and what the form sends. Monday is 0. */
const routes = {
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
  "GET /kitchen/roster/needs": {
    body: {
      needs: [
        { positionId: "c1", weekday: 0, count: 2 },
        { positionId: "c2", weekday: 4, count: 1 },
      ],
    },
  },
};
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("staffing needs", () => {
  it("shows what the site needs and sends every need that is not empty", async () => {
    const server = fakeServer({ ...routes, "PUT /kitchen/roster/needs": { body: { needs: [] } } });
    render(<NeedsForm go={vi.fn()} />);
    await waitFor(() => expect(field("Cook, Monday").value).toBe("2"));
    expect(field("Server, Friday").value).toBe("1");
    expect(field("Cook, Tuesday").value).toBe("");
    // Seven days for each of the two positions.
    expect(screen.getAllByRole("textbox")).toHaveLength(14);
    expect(server.sent("/kitchen/roster/needs")[0]!.path).toBe("/kitchen/roster/needs?siteId=s1");

    fireEvent.change(field("Cook, Tuesday"), { target: { value: "1" } });
    fireEvent.change(field("Server, Friday"), { target: { value: "" } });
    fireEvent.change(field("Server, Sunday"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved. The roster marks the days that are short.")).toBeTruthy();
    expect(server.calls.find((c) => c.method === "PUT")!.body).toEqual({
      siteId: "s1",
      needs: [
        { positionId: "c1", weekday: 0, count: 2 },
        { positionId: "c1", weekday: 1, count: 1 },
      ],
    });
    // Typing again takes the "Saved" away: it would no longer be true.
    fireEvent.change(field("Cook, Monday"), { target: { value: "3" } });
    expect(screen.queryByText(/^Saved/)).toBeNull();
  });

  it("sends what isn't a number as typed and shows what the server says about it", async () => {
    const server = fakeServer({
      ...routes,
      "PUT /kitchen/roster/needs": {
        status: 400,
        body: { error: "Give the number of people as a whole number from 0 to 99.", field: "needs" },
      },
    });
    render(<NeedsForm go={vi.fn()} />);
    await waitFor(() => expect(field("Cook, Monday").value).toBe("2"));
    fireEvent.change(field("Cook, Monday"), { target: { value: "two" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Give the number of people as a whole number from 0 to 99.");
    expect((server.calls.find((c) => c.method === "PUT")!.body as { needs: { count: unknown }[] }).needs[0]!.count).toBe("two");
    expect(screen.queryByText(/^Saved/)).toBeNull();
  });

  it("reads another site's needs when it is chosen, and goes back to the roster", async () => {
    const server = fakeServer(routes);
    const go = vi.fn();
    render(<NeedsForm go={go} />);
    await waitFor(() => expect(field("Cook, Monday").value).toBe("2"));
    fireEvent.change(screen.getByLabelText("Site"), { target: { value: "s2" } });
    await waitFor(() => expect(server.sent("/kitchen/roster/needs").at(-1)!.path).toBe("/kitchen/roster/needs?siteId=s2"));
    expect(window.localStorage.getItem("shifts.roster.site")).toBe("s2");
    fireEvent.click(screen.getByRole("button", { name: "Back to the roster" }));
    expect(go).toHaveBeenCalledWith("roster");
  });

  it("asks for positions first when there are none", async () => {
    fakeServer({ ...routes, "GET /kitchen/positions": { body: [] }, "GET /kitchen/roster/needs": { body: { needs: [] } } });
    render(<NeedsForm go={vi.fn()} />);
    expect(await screen.findByText("Add positions first: needs are per position.")).toBeTruthy();
  });
});
