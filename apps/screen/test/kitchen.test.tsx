import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/*
 * The kitchen display set to orders, tasks or both: what each shows, a task opened, ticked and finished, and what a new order does
 * while the tasks are open. Never a price.
 */
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const config = (extra: object = {}) => ({ body: { name: "Pass", mode: "kitchen", siteName: "Main", config: extra, now: Date.now() } });
const line = {
  id: "a1",
  title: "Cut the onions",
  minutes: 20,
  startMin: 540,
  who: "Cora C.",
  department: "Kitchen",
  steps: 2,
  stepsDone: 0,
};
const whole = (done: string[], completed = false) => ({
  ...line,
  stepsDone: done.length,
  instructions: "Use the big board.",
  note: null,
  stepList: [
    { id: "s1", text: "Peel", done: done.includes("s1") },
    { id: "s2", text: "Slice thin", done: done.includes("s2") },
  ],
  media: [{ id: "m1", kind: "picture" }],
  canComplete: done.length === 2 && !completed,
  completed,
});
const order = (id: string, name: string) => ({ id, at: Date.now() - 60_000, name, qty: 1, sentBackQty: 0, sentBackAt: null });

describe("a kitchen display", () => {
  it("set to tasks: lists today's tasks, with who, when and how far, and asks for no orders", async () => {
    const server = fakeServer({ "GET /config": config({ shows: "tasks" }), "GET /tasks": { body: { tasks: [line] } } });
    const { container } = render(<App />);
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
    expect(screen.getByText(/Cora C\. · Kitchen/)).toBeTruthy();
    expect(screen.getByText("09:00 · 20 minutes · 0 of 2 steps done")).toBeTruthy();
    // One thing to show: no switch, and the orders are never asked for.
    expect(screen.queryByRole("button", { name: "Orders" })).toBeNull();
    expect(server.sent("/orders")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/€|\$|total|price/i);
  });

  it("set to orders: shows the orders and asks for no tasks", async () => {
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /orders": { body: { orders: [order("e1", "Leek soup")] } },
    });
    render(<App />);
    expect(await screen.findByText(/1 × Leek soup/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull();
    expect(server.sent("/tasks")).toHaveLength(0);
  });

  it("opens a task, ticks its steps and finishes it, each with one tap", async () => {
    let done: string[] = [];
    let completed = false;
    const server = fakeServer({
      "GET /config": config({ shows: "tasks" }),
      "GET /tasks": () => ({ body: { tasks: completed ? [] : [line] } }),
      "GET /tasks/a1": () => ({ body: { task: whole(done, completed) } }),
      "GET /tasks/a1/recipe": { body: { recipe: null } },
      "PUT /tasks/a1/steps/s1": (call) => {
        done = (call.body as { done: boolean }).done ? [...done, "s1"] : done.filter((x) => x !== "s1");
        return { body: { task: whole(done) } };
      },
      "PUT /tasks/a1/steps/s2": () => {
        done = [...done, "s2"];
        return { body: { task: whole(done) } };
      },
      "POST /tasks/a1/complete": () => {
        completed = true;
        return { body: { task: whole(done, true) } };
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Cut the onions" }));
    expect(await screen.findByText("Use the big board.")).toBeTruthy();
    expect(screen.getByAltText("Picture 1 of Cut the onions").getAttribute("src")).toBe("/api/screen/task-media/m1");
    // Nothing to finish until every step is ticked.
    expect((screen.getByRole("button", { name: "Finish the task" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Peel" }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Peel" }).getAttribute("aria-checked")).toBe("true"));
    expect(server.sent("/tasks/a1/steps/s1")[0]!.body).toEqual({ done: true });
    fireEvent.click(screen.getByRole("checkbox", { name: "Slice thin" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Finish the task" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Finish the task" }));
    // Back at the list, which says what was finished and no longer has it.
    expect(await screen.findByText("Finished: Cut the onions")).toBeTruthy();
    expect(await screen.findByText("No tasks for today.")).toBeTruthy();
    expect(server.sent("/tasks/a1/complete")).toHaveLength(1);
  });

  it("says what the server said when a tick is refused, and keeps the task open", async () => {
    fakeServer({
      "GET /config": config({ shows: "tasks" }),
      "GET /tasks": { body: { tasks: [line] } },
      "GET /tasks/a1": { body: { task: whole([]) } },
      "GET /tasks/a1/recipe": { body: { recipe: null } },
      "PUT /tasks/a1/steps/s1": { status: 400, body: { error: "That task is complete. Its steps can't be changed." } },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Cut the onions" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Peel" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That task is complete. Its steps can't be changed.");
    expect(screen.getByText("Slice thin")).toBeTruthy();
  });

  it("shows the recipe of a task with the amounts for the batch, opens a recipe inside it, and comes back", async () => {
    const pizza = {
      id: "r1",
      name: "Pizza",
      servings: 20,
      writtenFor: 8,
      makes: null,
      lines: [
        { name: "Flour", qty: 2.5, unit: "kg", note: "type 00", recipeId: null, servings: null, allergens: null },
        { name: "Tomato sauce", qty: 1250, unit: "ml", note: null, recipeId: "r2", servings: 2.5, allergens: null },
      ],
      steps: [{ n: 1, text: "Knead", handsOnMin: 10, restMin: 60, imageId: null }],
      photo: "p1",
      allergens: { contains: ["gluten"], mayContain: [], notChecked: 2 },
    };
    const sauce = {
      id: "r2",
      name: "Tomato sauce",
      servings: 2.5,
      writtenFor: 4,
      makes: { qty: 1.25, unit: "l" },
      lines: [{ name: "Tomatoes", qty: 0.625, unit: "kg", note: null, recipeId: null, servings: null, allergens: null }],
      steps: [{ n: 1, text: "Simmer", handsOnMin: 5, restMin: 30, imageId: null }],
      photo: null,
      allergens: { contains: [], mayContain: [], notChecked: 1 },
    };
    const server = fakeServer({
      "GET /config": config({ shows: "tasks" }),
      "GET /tasks": { body: { tasks: [line] } },
      "GET /tasks/a1": { body: { task: whole([]) } },
      "GET /tasks/a1/recipe": (call) => ({
        body: call.path.includes("recipe=r2")
          ? { recipe: sauce, part: null, fromPlan: false }
          : { recipe: pizza, part: { from: 1, to: 1 }, fromPlan: true },
      }),
    });
    const { container } = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Cut the onions" }));
    expect(await screen.findByText("Pizza, for 20 servings")).toBeTruthy();
    expect(screen.getByText(/The amounts are for the planned batch\. This task is step 1 of the recipe\./)).toBeTruthy();
    expect(screen.getByText("2.5 kg")).toBeTruthy();
    expect(screen.getByText("1,250 ml")).toBeTruthy();
    expect(screen.getByText("Contains: gluten")).toBeTruthy();
    expect(screen.getByText("2 ingredients were never checked for allergens.")).toBeTruthy();
    expect(screen.getByAltText("Picture of Pizza").getAttribute("src")).toBe("/api/screen/tasks/a1/recipe-image/p1");
    // The task's own steps stay where they are ticked; the recipe's are not repeated above them.
    expect(screen.queryByText("How to make it")).toBeNull();
    // The sauce is a recipe: it opens for the 2.5 servings the batch takes.
    fireEvent.click(screen.getByRole("button", { name: "Open the recipe Tomato sauce" }));
    expect(await screen.findByText("Tomato sauce, for 2.5 servings")).toBeTruthy();
    expect(server.sent("/tasks/a1/recipe").at(-1)!.path).toBe("/tasks/a1/recipe?recipe=r2&servings=2.5");
    expect(screen.getByText("Makes 1.25 l.")).toBeTruthy();
    expect(screen.getByText("0.625 kg")).toBeTruthy();
    expect(screen.getByText("Simmer")).toBeTruthy();
    expect(screen.getByText(/5 minutes of work, then 30 minutes waiting/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to Pizza" }));
    expect(await screen.findByText("Pizza, for 20 servings")).toBeTruthy();
    expect(container.textContent).not.toMatch(/€|\$|total|price|cost/i);
  });

  it("set to both: one page at a time with a switch, and a new order flashes the screen while the tasks are open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let orders = [order("e1", "Leek soup")];
    fakeServer({
      "GET /config": config({ shows: "both", flash: true, sound: false }),
      "GET /tasks": { body: { tasks: [line] } },
      "GET /orders": () => ({ body: { orders } }),
    });
    const { container } = render(<App />);
    // It starts on the tasks; the order that was already there is no news.
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
    expect(screen.queryByText(/Leek soup/)).toBeNull();
    expect(screen.getByRole("button", { name: "Tasks" }).getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelector(".sc--flash")).toBeNull();
    // Two orders come in.
    orders = [order("e3", "Tiramisu"), order("e2", "Steak"), ...orders];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(screen.getByRole("alert").textContent).toContain("2 new orders came in.");
    expect(container.querySelector(".sc--flash")).not.toBeNull();
    // The alert leads to the orders; back on the tasks nothing flashes any more.
    fireEvent.click(screen.getByRole("button", { name: "Show orders" }));
    expect(await screen.findByText(/1 × Tiramisu/)).toBeTruthy();
    expect(screen.queryByText("Cut the onions")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelector(".sc--flash")).toBeNull();
  });

  it("does not flash when the back office switched the flash off, and says how to let the alarm sound", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let orders: ReturnType<typeof order>[] = [];
    fakeServer({
      "GET /config": config({ shows: "both", flash: false, sound: true }),
      "GET /tasks": { body: { tasks: [] } },
      "GET /orders": () => ({ body: { orders } }),
    });
    const { container } = render(<App />);
    expect(await screen.findByText("No tasks for today.")).toBeTruthy();
    expect(screen.getByText("Tap the screen once so the alarm can sound when an order comes in.")).toBeTruthy();
    orders = [order("e9", "Soup")];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(screen.getByRole("alert").textContent).toContain("A new order came in.");
    expect(container.querySelector(".sc--flash")).toBeNull();
  });
});

describe("a prep display", () => {
  const prep = (ordersUntil: number | null, canOrders = true) => ({
    body: { name: "Prep", mode: "prep", siteName: "Main", config: { ordersUntil }, now: Date.now(), canOrders },
  });

  it("shows today's tasks and a button to start receiving orders, and asks for no orders", async () => {
    const server = fakeServer({ "GET /config": prep(null), "GET /tasks": { body: { tasks: [line] } } });
    const { container } = render(<App />);
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start receiving orders" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop orders" })).toBeNull();
    expect(server.sent("/orders")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/€|\$|total|price/i);
  });

  it("has no orders button where there are no orders to receive", async () => {
    fakeServer({ "GET /config": prep(null, false), "GET /tasks": { body: { tasks: [line] } } });
    render(<App />);
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start receiving orders" })).toBeNull();
  });

  it("after a tap shows the orders next to the tasks, with a bar to stop, and brings the tapped list into focus", async () => {
    const until = new Date(Date.now() + 2 * 3_600_000);
    const server = fakeServer({
      "GET /config": prep(null),
      "GET /tasks": { body: { tasks: [line] } },
      "GET /tasks/a1": { body: { task: whole([]) } },
      "GET /orders": { body: { orders: [order("e1", "Leek soup")] } },
      "GET /prep/stations": { body: { stations: [] } },
      "POST /prep/orders": { body: { ordersUntil: until.getTime() } },
    });
    const { container } = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Start receiving orders" }));
    await waitFor(() => expect(server.sent("/prep/orders").map((c) => c.body)).toEqual([{ on: true, stationId: null }]));
    const at = until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(await screen.findByText(`This screen is helping with orders until ${at}.`)).toBeTruthy();
    // Both lists are in view; the orders are the large one first.
    expect(await screen.findByText(/Leek soup/)).toBeTruthy();
    expect(screen.getByText("Cut the onions")).toBeTruthy();
    expect(container.querySelector(".sc-prep__main")?.textContent).toMatch(/Leek soup/);
    expect(container.querySelector(".sc-prep__side")?.textContent).toMatch(/Cut the onions/);
    // A tap on the small list makes it the large one, and does not open what was under the finger.
    fireEvent.click(screen.getByRole("button", { name: "Open Cut the onions" }));
    expect(container.querySelector(".sc-prep__main")?.textContent).toMatch(/Cut the onions/);
    expect(container.querySelector(".sc-prep__side")?.textContent).toMatch(/Leek soup/);
    expect(server.sent("/tasks/a1")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Show the orders larger" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop orders" }));
    await waitFor(() =>
      expect(server.sent("/prep/orders").map((c) => c.body)).toEqual([
        { on: true, stationId: null },
        { on: false, stationId: null },
      ]),
    );
  });

  it("asks which station it helps where the kitchen has stations, and says whose orders it then shows", async () => {
    const until = Date.now() + 3_600_000;
    const server = fakeServer({
      "GET /config": prep(null),
      "GET /tasks": { body: { tasks: [line] } },
      "GET /prep/stations": {
        body: {
          stations: [
            { id: "st1", name: "Pasta" },
            { id: "st2", name: "Desserts" },
          ],
        },
      },
      "GET /orders": { body: { orders: [order("e1", "Tiramisu")], stations: ["Desserts"] } },
      "POST /prep/orders": { body: { ordersUntil: until, ordersStation: "st2" } },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Start receiving orders" }));
    expect(await screen.findByText("Which station does this screen help?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "All stations" })).toBeTruthy();
    // Nothing was switched on by the first tap.
    expect(server.sent("/prep/orders")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Desserts" }));
    await waitFor(() => expect(server.sent("/prep/orders").map((c) => c.body)).toEqual([{ on: true, stationId: "st2" }]));
    expect(await screen.findByText("For Desserts, and the dishes that have no station.")).toBeTruthy();
    expect(screen.getByText(/Tiramisu/)).toBeTruthy();
  });

  it("is a prep display again once the end has passed, without a tap", async () => {
    fakeServer({ "GET /config": prep(Date.now() - 1000), "GET /tasks": { body: { tasks: [line] } } });
    render(<App />);
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop orders" })).toBeNull();
    expect(screen.getByRole("button", { name: "Start receiving orders" })).toBeTruthy();
  });
});
