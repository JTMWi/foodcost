import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MealPlan } from "../src/screens/MealPlan.tsx";
import { fakeServer } from "./server.ts";

/* The meal plan screen: a week of days and meals, what it shows depends on rights, and each change is one request. */
afterEach(cleanup);

const slots = [
  { id: "lunch", name: "Lunch" },
  { id: "dinner", name: "Dinner" },
];
const FROM = "2026-12-28";
const days = Array.from({ length: 7 }, (_, i) => ({
  day: `2026-12-${28 + i > 31 ? "0" : ""}${28 + i > 31 ? 28 + i - 31 : 28 + i}`,
  dishes: 0,
  allergens: { contains: [], mayContain: [], notChecked: false },
}));
days[6] = { ...days[6]!, day: "2027-01-03" };
const soup = {
  id: "e1",
  day: "2026-12-29",
  slotId: "lunch",
  recipeId: "soup",
  recipeName: "Tomato soup",
  note: null,
  servings: 8,
  allergens: { contains: ["celery"], mayContain: [], notChecked: true },
};
const week = (withCosts: boolean) => ({
  siteId: "s1",
  from: FROM,
  slots,
  entries: [withCosts ? { ...soup, costCents: 200 } : soup],
  days: days.map((d) =>
    d.day === "2026-12-29"
      ? { ...d, dishes: 1, allergens: soup.allergens, ...(withCosts ? { costCents: 200, costIncomplete: false } : {}) }
      : withCosts
        ? { ...d, costCents: 0, costIncomplete: false }
        : d,
  ),
  ...(withCosts ? { costCents: 200, costIncomplete: false } : {}),
});
const base = (withCosts: boolean) => ({
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  "GET /kitchen/mealplan/week": { body: week(withCosts) },
  "GET /kitchen/recipes": {
    body: [
      { id: "soup", name: "Tomato soup" },
      { id: "stew", name: "Beef stew" },
    ],
  },
});
const open = async (role: string, withCosts = true) => {
  const server = fakeServer({ ...base(withCosts), "POST /kitchen/mealplan/entries": { body: { id: "e2", batchId: "b1" } } });
  render(<MealPlan role={role} currency="EUR" />);
  await screen.findByText("Tomato soup");
  return server;
};

describe("the meal plan", () => {
  it("shows the week, its meals, the servings, and the allergens of the day", async () => {
    await open("manager");
    expect(screen.getAllByRole("heading", { name: "Lunch", level: 3 })).toHaveLength(7);
    expect(screen.getAllByRole("heading", { name: "Dinner", level: 3 })).toHaveLength(7);
    expect(screen.getByText("8 servings")).toBeTruthy();
    expect(screen.getByText(/Contains: .*[Cc]elery/)).toBeTruthy();
    expect(screen.getByText("Some ingredients have not been checked for allergens.")).toBeTruthy();
  });

  it("shows the cost of the dish, the day and the week to someone who may read costs", async () => {
    await open("manager");
    expect(screen.getAllByText("€2.00").length).toBeGreaterThan(0);
    expect(screen.getByText("The week costs €2.00")).toBeTruthy();
  });

  it("shows no money when the server sends none (a cook)", async () => {
    await open("cook", false);
    expect(screen.queryByText(/€/)).toBeNull();
    expect(screen.queryByText(/costs/)).toBeNull();
    // A cook reads the plan and has no buttons to change it.
    expect(screen.queryByRole("button", { name: "Add a dish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
  });

  it("adds a recipe with its servings in one request", async () => {
    const server = await open("manager");
    fireEvent.click(screen.getByRole("button", { name: "Add a dish" }));
    fireEvent.change(await screen.findByLabelText("Recipe"), { target: { value: "stew" } });
    fireEvent.change(screen.getByLabelText("Servings"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/entries")).toHaveLength(1));
    expect(server.sent("/kitchen/mealplan/entries")[0]!.body).toMatchObject({ siteId: "s1", recipeId: "stew", servings: 12, note: null });
  });

  it("sends only the servings as a number when a dish is changed, with its day and meal", async () => {
    const server = fakeServer({ ...base(true), "PUT /kitchen/mealplan/entries/e1": { body: { batchId: "b2" } } });
    render(<MealPlan role="manager" currency="EUR" />);
    await screen.findByText("Tomato soup");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Servings"), { target: { value: "10,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/entries/e1")).toHaveLength(1));
    expect(server.sent("/kitchen/mealplan/entries/e1")[0]!.body).toEqual({ servings: 10.5, day: "2026-12-29", slotId: "lunch" });
  });

  it("copies last week onto this one in one request, and says when everything was there already", async () => {
    const server = fakeServer({ ...base(true), "POST /kitchen/mealplan/copy-week": { body: { added: 0, batchId: "b3" } } });
    render(<MealPlan role="manager" currency="EUR" />);
    await screen.findByText("Tomato soup");
    fireEvent.click(screen.getByRole("button", { name: "Copy last week" }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/copy-week")).toHaveLength(1));
    const sent = server.sent("/kitchen/mealplan/copy-week")[0]!.body as { siteId: string; from: string; to: string };
    expect(sent.siteId).toBe("s1");
    // Weeks start on Monday and last week is seven days before.
    expect(new Date(`${sent.to}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(new Date(`${sent.to}T00:00:00Z`).getTime() - new Date(`${sent.from}T00:00:00Z`).getTime()).toBe(7 * 86_400_000);
    expect(await screen.findByText("Everything is already there, so nothing was copied.")).toBeTruthy();
  });

  it("asks the server for the week before when Previous week is pressed", async () => {
    const server = await open("manager");
    const before = server.sent("/kitchen/mealplan/week").length;
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/week").length).toBeGreaterThan(before));
    const last = server.calls.filter((c) => c.path.startsWith("/kitchen/mealplan/week")).at(-1)!.path;
    expect(last).toMatch(/siteId=s1&from=\d{4}-\d{2}-\d{2}/);
    expect(within(document.body).getAllByRole("button", { name: "Next week" }).length).toBe(1);
  });
});

describe("the button that makes production plans", () => {
  it("sends the week once and says what was made, and cooks do not get it", async () => {
    const server = fakeServer({ ...base(true), "POST /kitchen/mealplan/work": { body: { made: 2, planIds: ["p1", "p2"] } } });
    render(<MealPlan role="manager" currency="EUR" />);
    await screen.findByText("Tomato soup");
    fireEvent.click(screen.getByRole("button", { name: "Make production plans" }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/work")).toHaveLength(1));
    expect(server.sent("/kitchen/mealplan/work")[0]!.body).toMatchObject({ siteId: "s1" });
    expect(await screen.findByText(/Made 2 planned batches/)).toBeTruthy();
  });

  it("is not offered to a cook", async () => {
    await open("cook", false);
    expect(screen.queryByRole("button", { name: "Make production plans" })).toBeNull();
  });
});

describe("the shopping list", () => {
  const shopping = {
    from: FROM,
    dishes: 1,
    totalCents: 600,
    left: [],
    lines: [
      {
        ingredientId: "flour",
        name: "Flour",
        vendorName: "Mill",
        groupName: "",
        unit: "g",
        demand: 2500,
        have: 300,
        onOrder: 0,
        need: 2200,
        counted: true,
        picks: [{ packs: 3, packQty: 1000, packUnit: "g", packPriceCents: 200 }],
        other: [],
        recipes: ["Tomato soup"],
      },
    ],
  };
  it("shows what to buy in whole packs under its supplier, and groups it as chosen", async () => {
    const server = fakeServer({
      ...base(true),
      "GET /kitchen/mealplan/shopping": { body: shopping },
      "GET /kitchen/mealplan/lists": { body: [] },
    });
    render(<MealPlan role="manager" currency="EUR" />);
    await screen.findByText("Tomato soup");
    fireEvent.click(screen.getByRole("button", { name: "Shopping list" }));
    expect(await screen.findByText("Mill")).toBeTruthy();
    expect(screen.getByText("3 × 1,000 g")).toBeTruthy();
    expect(screen.getByText(/Needed 2,500 g · In stock 300 g/)).toBeTruthy();
    expect(screen.getByText("About €6.00 in packs at the price list.")).toBeTruthy();
    expect(server.sent("/kitchen/mealplan/shopping").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "group" } });
    expect(await screen.findByText("No group")).toBeTruthy();
  });
});

describe("saved shopping lists", () => {
  const trip = (over: Record<string, unknown> = {}, bought = 0) => ({
    id: "l1",
    siteId: "s1",
    from: FROM,
    status: "open",
    note: "Market first",
    lines: 1,
    ticked: bought > 0 ? 1 : 0,
    locationId: null,
    stockOn: true,
    mayShop: true,
    mayNote: true,
    mayMake: true,
    changes: null,
    items: [
      {
        id: "x1",
        ingredientId: "flour",
        name: "Flour",
        vendorName: "Mill",
        groupName: "",
        unit: "g",
        need: 2200,
        packs: "3 x 1 kg",
        step: 1000,
        bought,
        note: null,
      },
    ],
    ...over,
  });
  const summary = { id: "l1", from: FROM, status: "open", note: null, lines: 1, ticked: 0 };

  it("saves the week as a list and opens it, then ticks a line and changes the amount bought", async () => {
    let bought = 0;
    const server = fakeServer({
      ...base(true),
      "GET /kitchen/mealplan/shopping": { body: { from: FROM, dishes: 0, left: [], lines: [] } },
      "GET /kitchen/mealplan/lists": { body: [] },
      "POST /kitchen/mealplan/lists": { body: { id: "l1" } },
      "GET /kitchen/mealplan/lists/l1": () => ({ body: trip({}, bought) }),
      "PUT /kitchen/mealplan/lists/l1/lines/x1": (call) => {
        bought = (call.body as { bought: number }).bought;
        return { body: { notInStock: false } };
      },
    });
    render(<MealPlan role="manager" currency="EUR" />);
    await screen.findByText("Tomato soup");
    fireEvent.click(screen.getByRole("button", { name: "Shopping list" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save this week as a list" }));
    expect(await screen.findByText("Flour")).toBeTruthy();
    expect(server.sent("/kitchen/mealplan/lists")[1]?.body).toMatchObject({ siteId: "s1", from: FROM });
    expect(screen.getByText("0 of 1 bought")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Flour/ }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/lists/l1/lines/x1")).toHaveLength(1));
    expect(server.sent("/kitchen/mealplan/lists/l1/lines/x1")[0]?.body).toMatchObject({ bought: 2200 });
    expect(await screen.findByText("1 of 1 bought")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Less.*Bought of Flour|Bought of Flour.*less/i }));
    await waitFor(() => expect(server.sent("/kitchen/mealplan/lists/l1/lines/x1")).toHaveLength(2));
    expect(server.sent("/kitchen/mealplan/lists/l1/lines/x1")[1]?.body).toMatchObject({ bought: 1200 });
  });

  it("lets someone who only reads the plan see the list but not tick it", async () => {
    fakeServer({
      ...base(false),
      "GET /kitchen/mealplan/shopping": { body: { from: FROM, dishes: 0, left: [], lines: [] } },
      "GET /kitchen/mealplan/lists": { body: [summary] },
      "GET /kitchen/mealplan/lists/l1": { body: trip({ mayShop: false, mayNote: false, mayMake: false }, 500) },
    });
    render(<MealPlan role="viewer" currency="EUR" />);
    await screen.findByText("Tomato soup");
    fireEvent.click(screen.getByRole("button", { name: "Shopping list" }));
    expect(screen.queryByRole("button", { name: "Save this week as a list" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Open the list of the week of/ }));
    expect(await screen.findByText("Bought 500 g")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /Flour/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Delete the list" })).toBeNull();
  });
});
