import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PlanToMake } from "../src/screens/PlanToMake.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

describe("plan to make, on a recipe", () => {
  it("sends the servings and the day, then lists the plan and cancels it", async () => {
    let plans: { id: string; day: string; servings: number; note: string | null; overdue: boolean }[] = [];
    const server = fakeServer({
      "GET /kitchen/stock/production": () => ({ body: plans }),
      "POST /kitchen/stock/production": (call) => {
        const b = call.body as { servings: number; day: string; note: string | null };
        plans = [{ id: "p1", day: b.day, servings: b.servings, note: b.note, overdue: false }];
        return { status: 201, body: { id: "p1", batchId: "b1" } };
      },
      "POST /kitchen/stock/production/p1/cancel": () => {
        plans = [];
        return { body: { batchId: "b2" } };
      },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: "Plan to make this" }));
    // The servings start at what the recipe page shows.
    expect((screen.getByLabelText("Servings to make") as HTMLInputElement).value).toBe("4");
    fireEvent.change(screen.getByLabelText("Servings to make"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-16" } });
    fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "for the buffet" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    expect(await screen.findByText(/20 servings, /)).toBeTruthy();
    expect(screen.getByText("for the buffet")).toBeTruthy();
    expect(server.sent("/kitchen/stock/production").find((c) => c.method === "POST")!.body).toEqual({
      recipeId: "r1",
      servings: 20,
      day: "2026-12-16",
      note: "for the buffet",
    });
    fireEvent.click(screen.getByRole("button", { name: /^Cancel the plan for/ }));
    await waitFor(() => expect(screen.queryByText(/20 servings, /)).toBeNull());
  });

  it("checks the servings and the day before sending anything", async () => {
    const server = fakeServer({ "GET /kitchen/stock/production": { body: [] } });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: "Plan to make this" }));
    fireEvent.change(screen.getByLabelText("Servings to make"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    expect(await screen.findByText("Enter how many servings, like 20.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Servings to make"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    expect(await screen.findByText("Choose the day.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/production").some((c) => c.method === "POST")).toBe(false);
  });

  it("offers the site where there are several, and the people where tasks are on, and sends the choices", async () => {
    const server = fakeServer({
      "GET /kitchen/stock/production": { body: [] },
      "GET /kitchen/sites": {
        body: [
          { id: "s1", name: "Main" },
          { id: "s2", name: "Central kitchen" },
        ],
      },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true, tasks: true } },
      "GET /kitchen/people": {
        body: {
          people: [
            { id: "p1", name: "Cora" },
            { id: "p2", name: "Bo" },
          ],
        },
      },
      "POST /kitchen/stock/production": { status: 201, body: { id: "x" } },
    });
    render(<PlanToMake id="r1" servings={4} canGive />);
    fireEvent.click(await screen.findByRole("button", { name: "Plan to make this" }));
    fireEvent.change(await screen.findByLabelText("Where it is made"), { target: { value: "s2" } });
    fireEvent.change(await screen.findByLabelText("Give it to"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/stock/production").find((c) => c.method === "POST")!.body).toEqual({
      recipeId: "r1",
      servings: 4,
      day: "2026-12-16",
      note: null,
      siteId: "s2",
      staffId: "p1",
    });
  });

  it("shows no site or person choice with one site and no right to give tasks", async () => {
    fakeServer({
      "GET /kitchen/stock/production": { body: [] },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: "Plan to make this" }));
    expect(screen.queryByLabelText("Where it is made")).toBeNull();
    expect(screen.queryByLabelText("Give it to")).toBeNull();
  });
});
