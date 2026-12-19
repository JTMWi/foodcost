import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsedInBlock } from "../src/screens/UsedIn.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

const route = (...steps: [string, string, string][]) => ({ steps: steps.map(([kind, id, name]) => ({ kind, id, name })) });

describe("Used in on an ingredient", () => {
  it("shows each whole route on one line and opens the recipe or dish that is clicked", async () => {
    fakeServer({
      "GET /kitchen/ingredients/c/used-in": {
        body: {
          cut: false,
          routes: [route(["recipe", "r1", "Chipotle dip"], ["dish", "d1", "Snacks - nachos"]), route(["recipe", "r2", "Salsa"])],
        },
      },
    });
    const go = vi.fn();
    render(<UsedInBlock id="c" name="Cilantro" go={go} />);
    const row = await screen.findByLabelText("Route: Cilantro → Chipotle dip → Snacks - nachos");
    expect(row.textContent).toBe("Cilantro → Chipotle dip → Snacks - nachos");
    expect(screen.getByLabelText("Route: Cilantro → Salsa")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Snacks - nachos" }));
    expect(go).toHaveBeenLastCalledWith("menu/d1");
    fireEvent.click(screen.getByRole("link", { name: "Chipotle dip" }));
    expect(go).toHaveBeenLastCalledWith("recipes/r1");
  });

  it("folds more than five routes into 'N more'", async () => {
    const routes = [1, 2, 3, 4, 5, 6, 7].map((n) => route(["recipe", `r${n}`, `Recipe ${n}`]));
    fakeServer({ "GET /kitchen/ingredients/c/used-in": { body: { cut: false, routes } } });
    const { container } = render(<UsedInBlock id="c" name="Cilantro" go={vi.fn()} />);
    await screen.findByText("2 more");
    expect(container.querySelectorAll("li")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "2 more" }));
    expect(container.querySelectorAll("li")).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(container.querySelectorAll("li")).toHaveLength(5);
  });

  it("draws nothing for an ingredient nobody uses", async () => {
    fakeServer({ "GET /kitchen/ingredients/c/used-in": { body: { cut: false, routes: [] } } });
    const { container } = render(<UsedInBlock id="c" name="Cilantro" go={vi.fn()} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.textContent).toBe("");
  });
});
