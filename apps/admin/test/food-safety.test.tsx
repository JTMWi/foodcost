import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FoodSafetyScreen } from "../src/screens/FoodSafety.tsx";
import { fakeServer } from "./server.ts";

/* Food safety (ADR 0051): places and their limits, how records are kept, and a reading corrected with the first figure kept. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fridge = { id: "p1", siteId: "s1", name: "Walk-in fridge", kind: "fridge", minC: null, maxC: 7, checksPerDay: 2 };
const reading = {
  id: "r1",
  pointId: "p1",
  celsius: 9,
  at: Date.now() - 3600_000,
  source: "typed",
  note: null,
  outOfRange: true,
  previousCelsius: null,
};
const answers = {
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  "GET /kitchen/food-safety/points": { body: [fridge] },
  "GET /kitchen/food-safety/readings": { body: [reading] },
  "GET /kitchen/food-safety/settings": { body: { mode: "simple", keepMonths: null, keepMonthsNow: 6 } },
};

describe("the Food safety screen", () => {
  it("adds a place with the starting limit of its kind", async () => {
    const server = fakeServer({ ...answers, "POST /kitchen/food-safety/points": { status: 201, body: { id: "p2" } } });
    render(<FoodSafetyScreen />);
    await screen.findAllByText("Walk-in fridge");
    fireEvent.click(screen.getByRole("button", { name: "Add a place" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Chest freezer" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "freezer" } });
    expect((screen.getByLabelText(/Highest allowed/) as HTMLInputElement).value).toBe("-18");
    fireEvent.click(screen.getByRole("button", { name: "Save place" }));
    await waitFor(() => expect(server.sent("/kitchen/food-safety/points").find((c) => c.method === "POST")).toBeTruthy());
    expect(server.sent("/kitchen/food-safety/points").find((c) => c.method === "POST")?.body).toEqual({
      siteId: "s1",
      name: "Chest freezer",
      kind: "freezer",
      minC: null,
      maxC: -18,
      checksPerDay: 1,
    });
  });

  it("refuses a limit that is not a number before sending", async () => {
    const server = fakeServer(answers);
    render(<FoodSafetyScreen />);
    await screen.findAllByText("Walk-in fridge");
    fireEvent.click(screen.getByRole("button", { name: "Add a place" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Cold room" } });
    fireEvent.change(screen.getByLabelText(/Highest allowed/), { target: { value: "cold" } });
    fireEvent.click(screen.getByRole("button", { name: "Save place" }));
    expect(await screen.findByText("Type a limit as a number in °C, or leave it empty.")).toBeTruthy();
    expect(server.sent("/kitchen/food-safety/points").filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("saves the way of working and the months to keep", async () => {
    const server = fakeServer({
      ...answers,
      "PUT /kitchen/food-safety/settings": { body: { mode: "full", keepMonths: 24, keepMonthsNow: 24 } },
    });
    render(<FoodSafetyScreen />);
    await screen.findAllByText("Walk-in fridge");
    fireEvent.change(screen.getByLabelText("Way of working"), { target: { value: "full" } });
    fireEvent.change(screen.getByLabelText(/Months to keep readings/), { target: { value: "24" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(server.sent("/kitchen/food-safety/settings").find((c) => c.method === "PUT")?.body).toEqual({ mode: "full", keepMonths: 24 }),
    );
  });

  it("corrects a reading", async () => {
    const server = fakeServer({ ...answers, "PUT /kitchen/food-safety/readings/r1": { body: { ok: true } } });
    render(<FoodSafetyScreen />);
    const line = await screen.findByText(/9 °C, outside the limit/);
    fireEvent.click(line);
    const form = screen.getByLabelText("Corrected temperature in °C").closest("form")!;
    fireEvent.change(within(form).getByLabelText("Corrected temperature in °C"), { target: { value: "6,5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(server.sent("/kitchen/food-safety/readings/r1")[0]?.body).toEqual({ celsius: 6.5, note: null }));
  });
});
