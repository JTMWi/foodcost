import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Plans } from "../src/screens/Plans.tsx";
import { fakeServer } from "./server.ts";

const company = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };
const plan = { id: "p1", recipeId: "r1", recipeName: "Tomato sauce", day: "2026-12-20", servings: 20, note: null, overdue: false };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Plans to make", () => {
  it("lists the open plans and books one as made", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/stock/production": { body: [plan] },
      "POST /kitchen/stock/production/p1/finish": { body: { usage: null } },
    });
    render(<Plans company={company as never} go={() => {}} />);
    expect(await screen.findByText("Tomato sauce")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Prepped: book it as made" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production/p1/finish")[0]?.body).toEqual({ record: true }));
  });

  it("changes servings and day of a plan, and makes a new one", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/stock/production": { body: [plan] },
      "GET /kitchen/recipes": { body: [{ id: "r2", name: "Stock" }] },
      "PUT /kitchen/stock/production/p1": { body: { batchId: "b" } },
      "POST /kitchen/stock/production": { status: 201, body: {} },
    });
    render(<Plans company={company as never} go={() => {}} />);
    await screen.findByText("Tomato sauce");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByLabelText("Servings"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    await waitFor(() =>
      expect(server.sent("/kitchen/stock/production/p1")[0]?.body).toEqual({ servings: 30, day: "2026-12-20", note: null }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Plan a batch" }));
    await screen.findByRole("option", { name: "Stock" });
    fireEvent.change(screen.getByLabelText("Recipe"), { target: { value: "r2" } });
    fireEvent.change(screen.getByLabelText("Servings"), { target: { value: "8,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    await waitFor(() =>
      expect(server.sent("/kitchen/stock/production").find((c) => c.method === "POST")?.body).toMatchObject({
        recipeId: "r2",
        servings: 8.5,
      }),
    );
  });

  it("drops a plan only on the second tap", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/stock/production": { body: [plan] },
      "POST /kitchen/stock/production/p1/cancel": { body: {} },
    });
    render(<Plans company={company as never} go={() => {}} />);
    await screen.findByText("Tomato sauce");
    fireEvent.click(screen.getByRole("button", { name: "Drop the plan" }));
    expect(server.sent("/kitchen/stock/production/p1/cancel")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Tap again to drop the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production/p1/cancel")).toHaveLength(1));
  });
});
