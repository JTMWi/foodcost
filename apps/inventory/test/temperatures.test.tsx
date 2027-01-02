import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Temperatures } from "../src/screens/Temperatures.tsx";
import { fakeServer } from "./server.ts";

const company = { id: "co1", name: "Bistro", role: "cook", currency: "EUR" };
const fridge = { id: "p1", name: "Walk-in fridge", minC: null, maxC: 7, checksPerDay: 2 };
const freezer = { id: "p2", name: "Freezer", minC: null, maxC: -18, checksPerDay: 1 };
const due = [
  { point: fridge, perDay: 2, doneToday: 1, due: true, last: { celsius: 4, at: Date.now() - 3600_000, outOfRange: false } },
  { point: freezer, perDay: 1, doneToday: 0, due: true, last: null },
];

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Temperatures", () => {
  it("lists what is due with its limit and writes a reading with an id that makes a resend count once", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/food-safety/due": { body: due },
      "GET /kitchen/food-safety/issues": { body: [] },
      "POST /kitchen/food-safety/readings": { status: 201, body: { id: "x", outOfRange: false, issueId: null, again: false } },
    });
    render(<Temperatures company={company as never} />);
    const card = await screen.findByTestId("point-p1");
    expect(within(card).getByText("Keep at most 7 °C")).toBeTruthy();
    expect(within(card).getByText(/1 of 2 today/)).toBeTruthy();
    fireEvent.change(within(card).getByLabelText("Temperature in °C"), { target: { value: "4,5" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save reading" }));
    await waitFor(() => expect(server.sent("/kitchen/food-safety/readings")).toHaveLength(1));
    const sent = server.sent("/kitchen/food-safety/readings")[0]!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ pointId: "p1", celsius: 4.5, note: null });
    expect(typeof sent.id).toBe("string");
    expect(await screen.findByText(/Saved 4.5 °C for Walk-in fridge/)).toBeTruthy();
  });

  it("asks what was done when a reading is outside its limit, and closes the issue with those words", async () => {
    const issue = { id: "i1", pointId: "p2", pointName: "Freezer", celsius: -10, readingAt: Date.now() - 60_000 };
    let open = [issue];
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/food-safety/due": { body: due },
      "GET /kitchen/food-safety/issues": () => ({ body: open }),
      "POST /kitchen/food-safety/issues/i1/close": () => {
        open = [];
        return { body: { ok: true } };
      },
    });
    render(<Temperatures company={company as never} />);
    expect(await screen.findByText("To follow up")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByText("Write what you did before closing.")).toBeTruthy();
    expect(server.sent("/kitchen/food-safety/issues/i1/close")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("What did you do about it?"), { target: { value: "Moved the food to the other freezer" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(server.sent("/kitchen/food-safety/issues/i1/close")[0]?.body).toEqual({ action: "Moved the food to the other freezer" }),
    );
    await waitFor(() => expect(screen.queryByText("To follow up")).toBeNull());
  });

  it("refuses a figure that is not a number before sending anything", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/food-safety/due": { body: due },
      "GET /kitchen/food-safety/issues": { body: [] },
    });
    render(<Temperatures company={company as never} />);
    const card = await screen.findByTestId("point-p2");
    fireEvent.change(within(card).getByLabelText("Temperature in °C"), { target: { value: "cold" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save reading" }));
    expect(await screen.findByText(/Type the temperature as a number/)).toBeTruthy();
    expect(server.sent("/kitchen/food-safety/readings")).toHaveLength(0);
  });

  it("gives a viewer the list without boxes to write in", async () => {
    fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/food-safety/due": { body: due },
      "GET /kitchen/food-safety/issues": { body: [] },
    });
    render(<Temperatures company={{ ...company, role: "viewer" } as never} />);
    await screen.findByTestId("point-p1");
    expect(screen.queryByRole("button", { name: "Save reading" })).toBeNull();
  });
});
