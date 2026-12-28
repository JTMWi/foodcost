import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MenuList } from "../src/screens/Menu.tsx";
import { fakeServer } from "./server.ts";

/* The Menu list shows each dish's food cost as a figure and as a bar against its target. */
afterEach(cleanup);

const figures = (priceCents: number, foodCostPercent: number | null) => ({
  channel: "dine_in",
  priceCents,
  foodCostPercent,
  meetsTarget: foodCostPercent == null ? null : foodCostPercent <= 30,
});
const dishes = [
  // 6.00 of 20.00 is 30 %: on the target, not over it.
  { id: "soup", name: "Soup", category: "Starters", targetPercent: 30, costCents: 600, incompleteComponents: 0, main: figures(2000, 30) },
  // 9.00 of 20.00 is 45 %: over a target of 30.
  { id: "steak", name: "Steak", category: "Mains", targetPercent: 30, costCents: 900, incompleteComponents: 0, main: figures(2000, 45) },
  // One part has no cost yet, so 10 % is too low to be called good.
  { id: "pie", name: "Pie", category: "Mains", targetPercent: 30, costCents: 200, incompleteComponents: 1, main: figures(2000, 10) },
  { id: "tea", name: "Tea", category: null, targetPercent: 30, costCents: 0, incompleteComponents: 0, main: figures(300, null) },
];

describe("food cost bar on a dish in the Menu list", () => {
  it("draws a bar with its percentage and target, red only past the target, plain while a cost is partial", async () => {
    fakeServer({ "GET /kitchen/menu": { body: dishes } });
    render(<MenuList currency="EUR" role="manager" go={() => {}} />);
    await screen.findByText("Soup");
    const bars = screen.getAllByRole("meter", { name: "Food cost" });
    // Tea has no cost yet: no bar for it.
    expect(bars).toHaveLength(3);
    expect(bars[0]!.getAttribute("aria-valuetext")).toBe("30% against a target of 30%, within the target");
    expect(bars[1]!.getAttribute("aria-valuetext")).toBe("45% against a target of 30%, over the target");
    expect(bars[2]!.getAttribute("aria-valuetext")).toBe("10% against a target of 30%, not final, a part has no cost yet");
    const fill = (bar: HTMLElement) => bar.querySelector(".fc-dishbar__fill") as HTMLElement;
    expect(fill(bars[0]!).className).toContain("fc-dishbar__fill--good");
    expect(fill(bars[1]!).className).toContain("fc-dishbar__fill--over");
    expect(fill(bars[2]!).className).not.toMatch(/--good|--over/);
    // The target is at two thirds of the bar, so 30 % fills 2/3 and 45 % fills it.
    expect(parseFloat(fill(bars[0]!).style.width)).toBeCloseTo(66.67, 1);
    expect(parseFloat(fill(bars[1]!).style.width)).toBe(100);
    expect(parseFloat(fill(bars[2]!).style.width)).toBeCloseTo(22.2, 1);
    // The figure stays next to the bar.
    expect(within(screen.getByText("Steak").closest("a")!).getByText("45% food cost")).toBeTruthy();
  });

  it("draws no bar for someone who may not see costs", async () => {
    fakeServer({
      "GET /kitchen/menu": { body: dishes.map(({ id, name, category, targetPercent }) => ({ id, name, category, targetPercent })) },
    });
    render(<MenuList currency="EUR" role="cook" go={() => {}} />);
    await screen.findByText("Soup");
    expect(screen.queryAllByRole("meter")).toHaveLength(0);
    expect(screen.queryByText(/food cost/)).toBeNull();
  });
});

describe("making a screen menu from picked dishes", () => {
  it("offers ticks and a button only to someone who may make menus, and sends the picks in list order", async () => {
    const server = fakeServer({
      "GET /kitchen/menu": { body: dishes },
      "POST /kitchen/menus": { status: 201, body: { menu: { id: "m1" } } },
    });
    render(<MenuList currency="EUR" role="manager" go={() => {}} />);
    await screen.findByText("Soup");
    expect(screen.queryByRole("button", { name: /Make a screen menu/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Pick Steak" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Pick Soup" }));
    fireEvent.click(screen.getByRole("button", { name: "Make a screen menu from these (2)" }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "POST")).toBe(true));
    const post = server.calls.find((c) => c.method === "POST")!;
    expect((post.body as { dishIds: string[] }).dishIds).toEqual(["soup", "steak"]);
  });

  it("shows no ticks to a cook", async () => {
    fakeServer({
      "GET /kitchen/menu": { body: dishes.map(({ id, name, category, targetPercent }) => ({ id, name, category, targetPercent })) },
    });
    render(<MenuList currency="EUR" role="cook" go={() => {}} />);
    await screen.findByText("Soup");
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});
