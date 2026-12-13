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
});
