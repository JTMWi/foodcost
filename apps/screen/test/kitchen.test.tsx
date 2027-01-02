import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App as Screen } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/** The screen app as main.tsx draws it: inside the look provider. */
const App = () => (
  <AppearanceProvider initial={{ mode: "dark" }}>
    <Screen />
  </AppearanceProvider>
);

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
/** An order booked by front of house: one dish of this display's, new, accepted or done. */
const ticket = (id: string, label: string, name: string, state: "new" | "accepted" | "done" = "new", extra: object[] = []) => ({
  id,
  label,
  note: null,
  at: Date.now() - 120_000,
  lines: [
    {
      id: `${id}-l1`,
      name,
      qty: 1,
      note: null,
      course: "main",
      stationId: null,
      plateMinutes: 12,
      acceptedAt: state === "new" ? null : Date.now() - 60_000,
      doneAt: state === "done" ? Date.now() : null,
      own: true,
    },
    ...extra,
  ],
});
const tickets = (list: object[], stations: string[] = []) => ({ body: { orders: list, stations, courses: [], now: Date.now() } });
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
      "GET /tickets": tickets([ticket("o1", "Table 4", "Penne")]),
      "GET /orders": { body: { orders: [order("e1", "Leek soup")] } },
    });
    render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull();
    expect(server.sent("/tasks")).toHaveLength(0);
    // What was sold is behind a button, and the way back is there too.
    expect(screen.queryByText(/Leek soup/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText(/1 × Leek soup/)).toBeTruthy();
    expect(screen.queryByText("1 × Penne")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to the orders" }));
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
  });

  it("draws the orders as the business's look says: a list, so many across, what first and how big", async () => {
    const look = (kitchen: object) => ({
      body: { ...config({ shows: "orders" }).body, look: { theme: "ticket", kitchen } },
    });
    fakeServer({
      "GET /config": look({ layout: "cards", columns: 3, first: "dishes", text: "larger" }),
      "GET /tickets": tickets([ticket("o1", "Table 4", "Penne")]),
    });
    const { container, unmount } = render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    expect(container.querySelector(".sc-tickets--cols-3.sc-tickets--text-larger")).not.toBeNull();
    expect(container.querySelector(".sc-ticket--first-dishes")).not.toBeNull();
    unmount();
    fakeServer({
      "GET /config": look({ layout: "list", columns: 3, first: "time" }),
      "GET /tickets": tickets([ticket("o1", "Table 4", "Penne")]),
    });
    const second = render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    // A list has no columns; the standard text size adds no class.
    expect(second.container.querySelector(".sc-tickets--list:not(.sc-tickets--cols-3):not([class*='text'])")).not.toBeNull();
    expect(second.container.querySelector(".sc-ticket--first-time")).not.toBeNull();
    second.unmount();
    // Without a look, or with one that says nothing about the display, the grid is as it was.
    fakeServer({ "GET /config": config({ shows: "orders" }), "GET /tickets": tickets([ticket("o1", "Table 4", "Penne")]) });
    const third = render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    expect(third.container.querySelector(".sc-tickets")?.className).toBe("sc-tickets");
    expect(third.container.querySelector(".sc-ticket")?.className).toBe("sc-ticket sc-ticket--new");
  });

  it("leaves the details out of a card that the business's look hides, and only those", async () => {
    const order = {
      ...ticket("o1", "Table 4", "Penne", "accepted"),
      kind: "dine_in",
      guests: 3,
      note: "Birthday",
      lines: [{ ...ticket("o1", "Table 4", "Penne", "accepted").lines[0], note: "no cheese", addons: [{ id: "x", name: "Bacon" }] }],
    };
    fakeServer({
      "GET /config": {
        body: { ...config({ shows: "orders" }).body, look: { theme: "ticket", kitchen: { hide: ["guests", "kind", "addons"] } } },
      },
      "GET /tickets": tickets([order]),
    });
    const { container } = render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    const card = container.querySelector(".sc-ticket")!;
    expect(card.className).toBe("sc-ticket sc-ticket--hide-guests sc-ticket--hide-kind sc-ticket--hide-addons");
    // The words are still there for the style sheet to hide: nothing less is sent, and the note is shown as before.
    expect(card.querySelector(".sc-guests")?.textContent).toBe("3 guests");
    expect(card.querySelector(".sc-kind")).not.toBeNull();
    expect(card.querySelectorAll(".sc-line__extra")).toHaveLength(2);
    expect(card.querySelector(".sc-ticket__times")).not.toBeNull();
    expect(card.querySelector(".sc-note")?.textContent).toBe("Birthday");
  });

  it("shows a status chip, the minutes since booking (red when overdue) and the order's note in a box of its own", async () => {
    const late = { ...ticket("o2", "Table 9", "Steak", "accepted"), at: Date.now() - 30 * 60_000, note: "No mushrooms" };
    fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": tickets([ticket("o1", "Table 4", "Penne"), late]),
    });
    const { container } = render(<App />);
    expect(await screen.findByText("1 × Steak")).toBeTruthy();
    expect(container.querySelector(".sc-chip--new")?.textContent).toBe("New");
    expect(container.querySelector(".sc-chip--cooking")?.textContent).toBe("Cooking");
    expect(screen.getByText("2 min")).toBeTruthy();
    expect(container.querySelectorAll(".sc-age--late")).toHaveLength(1);
    expect(screen.getByText("30 min, late")).toBeTruthy();
    expect(container.querySelector(".sc-note")?.textContent).toBe("No mushrooms");
  });

  it("lists the orders that are ready for pickup by number or name and lets a cook hand one over", async () => {
    const answer = tickets([ticket("o1", "Table 4", "Penne")]);
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": {
        body: {
          ...answer.body,
          pickup: [
            { id: "b1", number: 7, name: null, since: 1 },
            { id: "b2", number: 8, name: "Anna", since: 2 },
          ],
        },
      },
      "POST /tickets/b1/handed-over": { body: { ok: true } },
    });
    render(<App />);
    expect(await screen.findByText("Ready for pickup")).toBeTruthy();
    expect(screen.getByText("Anna")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Handed over: No. 7" }));
    await waitFor(() => expect(server.sent("/tickets/b1/handed-over")).toHaveLength(1));
  });

  it("says so when new orders wait behind another tab, and counts a parked order from when it turned normal", async () => {
    const now = Date.now();
    // Booked two days ago for today: its minutes count from when it showed up (2 minutes ago), so it is not late.
    const parked = { ...ticket("o2", "Table 9", "Steak", "accepted"), at: now - 2 * 24 * 3_600_000, showsAt: now - 120_000, readyAt: now };
    fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": tickets([ticket("o1", "Table 4", "Penne"), parked]),
    });
    const { container } = render(<App />);
    expect(await screen.findByText("1 × Steak")).toBeTruthy();
    expect(container.querySelectorAll(".sc-age--late")).toHaveLength(0);
    expect(container.querySelector(".sc-count--new")?.textContent).toBe("1");
    expect(screen.queryByText("1 new order is waiting.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cooking 1" }));
    expect(screen.getByText("1 new order is waiting.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show new orders" }));
    expect(screen.getByText("1 × Penne")).toBeTruthy();
    expect(screen.queryByText("1 new order is waiting.")).toBeNull();
  });

  it("explains itself: a help panel with the steps, and the dish that opens its serving words says so", async () => {
    fakeServer({ "GET /config": config({ shows: "orders" }), "GET /tickets": tickets([ticket("o1", "Table 4", "Penne")]) });
    render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    expect(screen.getByText("How does this work?")).toBeTruthy();
    expect(screen.getByText(/Tap Start cooking when you begin/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start cooking the order for Table 4" }).textContent).toBe("Start cooking");
  });

  it("names dine in or takeout and the number of guests when the booker said", async () => {
    fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": tickets([{ ...ticket("o1", "T8", "Penne"), kind: "takeout", guests: 4 }, ticket("o2", "T9", "Steak")]),
    });
    const { container } = render(<App />);
    expect(await screen.findByText("1 × Steak")).toBeTruthy();
    expect(screen.getByText("Takeout")).toBeTruthy();
    expect(screen.getByText("4 guests")).toBeTruthy();
    expect(container.querySelectorAll(".sc-guests")).toHaveLength(1);
  });

  it("switches between its light and dark look and remembers the choice on the tablet", async () => {
    localStorage.removeItem("fc.screen.mode");
    fakeServer({ "GET /config": config({ shows: "orders" }), "GET /tickets": tickets([ticket("o1", "Table 4", "Penne")]) });
    render(<App />);
    expect(await screen.findByText("1 × Penne")).toBeTruthy();
    expect(document.documentElement.dataset.fcMode).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Light look" }));
    expect(document.documentElement.dataset.fcMode).toBe("light");
    expect(localStorage.getItem("fc.screen.mode")).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: "Dark look" }));
    expect(document.documentElement.dataset.fcMode).toBe("dark");
    expect(localStorage.getItem("fc.screen.mode")).toBe("dark");
  });

  it("has filter tabs with counts, and a tab shows only the orders in its group", async () => {
    fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": tickets([
        ticket("o1", "Table 4", "Penne"),
        ticket("o2", "Table 9", "Steak", "accepted"),
        ticket("o3", "Table 2", "Soup"),
      ]),
    });
    render(<App />);
    expect(await screen.findByText("1 × Steak")).toBeTruthy();
    expect(screen.getByRole("button", { name: "All 3" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cooking 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ready 0" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cooking 1" }));
    expect(screen.getByText("1 × Steak")).toBeTruthy();
    expect(screen.queryByText("1 × Penne")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ready 0" }));
    expect(screen.getByText("No orders in this group.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All 3" }));
    expect(screen.getByText("1 × Penne")).toBeTruthy();
  });

  it("accepts an order with a tap, marks a dish done, then everything that is left, and shows what other stations make", async () => {
    const far = { note: null, stationId: "st2", acceptedAt: null, doneAt: null, own: false };
    // The grill's fish is a main course like ours; the dessert is not, so it is not named here.
    const fish = { ...far, id: "o1-l3", name: "Fish", qty: 2, course: "main", plateMinutes: 20 };
    const other = { ...far, id: "o1-l5", name: "Tiramisu", qty: 1, course: "dessert", plateMinutes: 5 };
    const mine = (state: "new" | "accepted" | "done", id: string, name: string) => ({
      ...ticket("x", "", name, state).lines[0]!,
      id,
      note: id === "o1-l1" ? "no cheese" : null,
    });
    let state: ("new" | "accepted" | "done")[] = ["new", "new", "new"];
    const now = () =>
      state.every((x) => x === "done")
        ? []
        : [
            {
              ...ticket("o1", "Table 4", "Penne"),
              note: "birthday",
              lines: [mine(state[0]!, "o1-l1", "Penne"), mine(state[1]!, "o1-l2", "Steak"), mine(state[2]!, "o1-l4", "Salad"), fish, other],
            },
          ];
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": () => tickets(now(), ["Pasta"]),
      "POST /tickets/o1/accept": () => {
        state = ["accepted", "accepted", "accepted"];
        return { body: { order: now()[0] } };
      },
      "POST /tickets/o1/done": (call) => {
        const lineId = (call.body as { lineId?: string }).lineId;
        state = lineId ? ["done", state[1]!, state[2]!] : ["done", "done", "done"];
        return { body: { order: null } };
      },
    });
    const { container } = render(<App />);
    expect(await screen.findByRole("heading", { name: "Table 4" })).toBeTruthy();
    expect(screen.getByText("For Pasta, and the dishes that have no station.")).toBeTruthy();
    expect(screen.getByText("birthday")).toBeTruthy();
    expect(screen.getByText(/no cheese/)).toBeTruthy();
    expect(screen.getByText("Same course at other stations: 2 × Fish · not started yet")).toBeTruthy();
    expect(screen.queryByText(/Tiramisu/)).toBeNull();
    // Nobody at the grill accepted yet: the bar is full.
    expect((screen.getByLabelText("Time the other stations still need for Table 4") as HTMLProgressElement).value).toBe(1000);
    // Nothing can be done before the order is accepted.
    expect(screen.queryByRole("button", { name: "Penne for Table 4 is done" })).toBeNull();
    expect(container.querySelector(".sc-ticket--new")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start cooking the order for Table 4" }));
    fireEvent.click(await screen.findByRole("button", { name: "Penne for Table 4 is done" }));
    await waitFor(() => expect(server.sent("/tickets/o1/done").map((c) => c.body)).toEqual([{ lineId: "o1-l1" }]));
    expect(await screen.findByText("done")).toBeTruthy();
    expect(container.querySelector(".sc-ticket--new")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Everything of ours for Table 4 is done" }));
    expect(await screen.findByText("No orders are waiting. New orders show up here by themselves.")).toBeTruthy();
    expect(server.sent("/tickets/o1/accept")).toHaveLength(1);
    expect(server.sent("/tickets/o1/done").map((c) => c.body)).toEqual([{ lineId: "o1-l1" }, {}]);
    expect(container.textContent).not.toMatch(/€|\$|total|price/i);
  });

  it("counts down the time of the other stations on a bar, and writes minutes only where the back office wants them", async () => {
    const at = Date.now();
    const line_ = (id: string, name: string, own: boolean, plateMinutes: number, acceptedAgoMin: number) => ({
      id,
      name,
      qty: 1,
      note: null,
      course: "main",
      stationId: own ? null : "st2",
      plateMinutes,
      acceptedAt: at - acceptedAgoMin * 60_000,
      doneAt: null,
      own,
    });
    // Ours: 12 minutes, accepted 2 minutes ago, so 10 left. The grill: 20 minutes, accepted 15 ago, so 5 left: a quarter of the bar.
    const body = {
      orders: [
        {
          id: "o1",
          label: "Table 4",
          note: null,
          at: at - 900_000,
          lines: [line_("l1", "Penne", true, 12, 2), line_("l2", "Steak", false, 20, 15)],
        },
      ],
      stations: [],
      courses: [],
      now: at,
    };
    fakeServer({ "GET /config": config({ shows: "orders" }), "GET /tickets": { body } });
    const first = render(<App />);
    expect(await screen.findByText(/10 minutes left/)).toBeTruthy();
    expect(screen.getByText("Same course at other stations: 1 × Steak · 5 minutes left")).toBeTruthy();
    const bar = screen.getByLabelText("Time the other stations still need for Table 4") as HTMLProgressElement;
    expect(bar.value).toBe(250);
    expect(bar.className).toContain("sc-timer--attention");
    first.unmount();
    // Minutes switched off: the bar stays, the numbers go.
    sessionStorage.clear();
    fakeServer({ "GET /config": config({ shows: "orders", timerNumbers: false }), "GET /tickets": { body } });
    const second = render(<App />);
    expect(await screen.findByText("Same course at other stations: 1 × Steak")).toBeTruthy();
    expect(screen.queryByText(/minutes left/)).toBeNull();
    expect(screen.getByLabelText("Time the other stations still need for Table 4")).toBeTruthy();
    second.unmount();
    // The line switched off: neither the dishes of the others nor their bar.
    sessionStorage.clear();
    fakeServer({ "GET /config": config({ shows: "orders", othersLine: false }), "GET /tickets": { body } });
    render(<App />);
    expect(await screen.findByText(/10 minutes left/)).toBeTruthy();
    expect(screen.queryByText(/Steak/)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("tells front of house from a card: more wait on a dish, out of stock, and in stock again", async () => {
    const own = (id: string, name: string, extra: object = {}) => ({
      ...ticket("x", "", name, "accepted").lines[0]!,
      id,
      plateMinutes: 10,
      ...extra,
    });
    let lines: object[] = [own("l1", "Penne"), own("l2", "Steak")];
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": () => tickets([{ ...ticket("o1", "Table 4", "x"), lines }]),
      "POST /tickets/o1/wait": () => {
        lines = [own("l1", "Penne", { extraMinutes: 5 }), own("l2", "Steak")];
        return { body: { order: null } };
      },
      "POST /tickets/o1/out": (sent: { body?: unknown }) => {
        const out = (sent.body as { out: boolean }).out;
        lines = [own("l1", "Penne", { extraMinutes: 5 }), own("l2", "Steak", out ? { outAt: 5 } : {})];
        return { body: { order: null } };
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Tell front of house about the order for Table 4" }));
    expect(screen.getByText(/The person who booked the order gets a message/)).toBeTruthy();
    // While telling there is nothing to mark done.
    expect(screen.queryByRole("button", { name: "Penne for Table 4 is done" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Penne takes 5 minutes longer" }));
    await waitFor(() => expect(server.sent("/tickets/o1/wait").map((c) => c.body)).toEqual([{ lineId: "l1", minutes: 5 }]));
    // The card is back, with the wait on the dish: 10 to plate and 5 more.
    expect(await screen.findByText(/5 minutes extra wait/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Penne for Table 4 is done" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Tell front of house about the order for Table 4" }));
    expect(screen.getByRole("button", { name: "Clear the extra wait of Penne" })).toBeTruthy();
    // With 5 minutes on the dish, 1 and 2 minutes can be taken off, not 5 (that is Clear).
    expect(screen.getByRole("button", { name: "Penne takes 2 minutes less" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Penne takes 5 minutes less" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Steak takes 1 minute less" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Penne takes 2 minutes less" }));
    await waitFor(() => expect(server.sent("/tickets/o1/wait").map((c) => c.body)[1]).toEqual({ lineId: "l1", minutes: -2 }));
    fireEvent.click(await screen.findByRole("button", { name: "Tell front of house about the order for Table 4" }));
    expect(screen.queryByRole("button", { name: "Clear the extra wait of Steak" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Steak is out of stock" }));
    await waitFor(() => expect(server.sent("/tickets/o1/out").map((c) => c.body)).toEqual([{ lineId: "l2", out: true }]));
    // An out-of-stock dish is not made: no Done for it, and it can be taken back from the same place.
    expect(await screen.findByText("out of stock")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Steak for Table 4 is done" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tell front of house about the order for Table 4" }));
    expect(screen.queryByRole("button", { name: "Steak is out of stock" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Steak is in stock again" }));
    await waitFor(() => expect(server.sent("/tickets/o1/out").map((c) => c.body)[1]).toEqual({ lineId: "l2", out: false }));
    expect(await screen.findByRole("button", { name: "Steak for Table 4 is done" })).toBeTruthy();
  });

  it("corrects an order on the display: how many, add-ons, a dish taken off, the accept taken back, all sent with one save", async () => {
    const own = (id: string, name: string, qty: number) => ({ ...ticket("x", "", name, "accepted").lines[0]!, id, qty });
    const done = { ...ticket("x", "", "Soup", "done").lines[0]!, id: "l9" };
    const cheese = { id: "a1", name: "Extra cheese" };
    const bacon = { id: "a2", name: "Bacon" };
    let lines: object[] = [{ ...own("l1", "Penne", 2), addons: [cheese], addonChoices: [cheese, bacon] }, own("l2", "Steak", 1), done];
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": () => tickets([{ ...ticket("o1", "Table 4", "x"), lines }]),
      "POST /tickets/o1/correct": () => {
        lines = [{ ...own("l1", "Penne", 3), acceptedAt: null }, done];
        return { body: { order: null } };
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Correct the order for Table 4" }));
    // While editing there is nothing to mark done, and the dish that is done has nothing to change.
    expect(screen.queryByRole("button", { name: "Penne for Table 4 is done" })).toBeNull();
    expect(screen.queryByRole("button", { name: "One Soup more" })).toBeNull();
    expect((screen.getByRole("button", { name: "One Steak less" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "One Penne more" }));
    expect(screen.getByText("3 × Penne")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take Steak off the order" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep Steak on the order" }));
    fireEvent.click(screen.getByRole("button", { name: "Take Steak off the order" }));
    // The three parts of Correct. The penne came with extra cheese: bacon goes on, the cheese comes off.
    for (const part of ["Change quantity", "Add-ons", "Undo start"]) expect(screen.getByRole("heading", { name: part })).toBeTruthy();
    expect(screen.getByText(/with Extra cheese/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Extra cheese on Penne" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Bacon on Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Extra cheese on Penne" }));
    expect(screen.queryByRole("button", { name: /on Steak/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set the order back to New" }));
    // Nothing was sent yet.
    expect(server.sent("/tickets/o1/correct")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Save the changes" }));
    await waitFor(() =>
      expect(server.sent("/tickets/o1/correct").map((c) => c.body)).toEqual([
        {
          unaccept: true,
          lines: [
            { lineId: "l2", remove: true },
            { lineId: "l1", qty: 3, addons: ["a2"] },
          ],
        },
      ]),
    );
    // Back to the card as the kitchen now has it: to be accepted again, without the steak.
    expect(await screen.findByRole("button", { name: "Start cooking the order for Table 4" })).toBeTruthy();
    expect(screen.queryByText(/Steak/)).toBeNull();
    // Cancel sends nothing.
    fireEvent.click(screen.getByRole("button", { name: "Correct the order for Table 4" }));
    fireEvent.click(screen.getByRole("button", { name: "One Penne more" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("3 × Penne")).toBeTruthy();
    expect(server.sent("/tickets/o1/correct")).toHaveLength(1);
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
    expect(screen.getByText(/The quantities are for the planned batch\. This task is step 1 of the recipe\./)).toBeTruthy();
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
    let booked = [ticket("o1", "Table 1", "Penne", "accepted")];
    fakeServer({
      "GET /config": config({ shows: "both", flash: true, sound: false }),
      "GET /tasks": { body: { tasks: [line] } },
      "GET /tickets": () => tickets(booked),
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
    // A dish of an order that was already there is marked done, and so joins what was sold under its line's id: that is no news.
    orders = [order("o1-l1", "Penne"), ...orders];
    booked = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    // Two orders come in: one booked for a table, one dish sold by hand.
    orders = [order("e2", "Steak"), ...orders];
    booked = [ticket("o2", "Table 7", "Tiramisu")];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(screen.getByRole("alert").textContent).toContain("2 new orders came in.");
    expect(container.querySelector(".sc--flash")).not.toBeNull();
    // The alert leads to the orders; back on the tasks nothing flashes any more.
    fireEvent.click(screen.getByRole("button", { name: "Show orders" }));
    expect(await screen.findByText("1 × Tiramisu")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Table 7" })).toBeTruthy();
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
      "GET /tickets": tickets([]),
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
      "GET /tickets": tickets([ticket("o1", "Table 2", "Leek soup")]),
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
      "GET /tickets": tickets([ticket("o1", "Table 2", "Tiramisu")], ["Desserts"]),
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

  it("keeps how a dish is served off the order until the dish is tapped, then shows the words and pictures, and closes again", async () => {
    const order = ticket("o1", "Table 4", "Steak");
    (order.lines[0] as { served?: boolean }).served = true;
    const plain = { ...order.lines[0]!, id: "o1-l2", name: "Fries", served: false };
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": tickets([{ ...order, lines: [order.lines[0], plain] }]),
      "GET /tickets/o1/lines/o1-l1/served": { body: { name: "Steak", instructions: "Slice against the grain.", photos: ["p1"] } },
    });
    render(<App />);
    expect(await screen.findByText("1 × Steak")).toBeTruthy();
    // Nothing about serving is on the card or asked for until the tap; a dish without instructions is no button.
    expect(screen.queryByText(/Slice against the grain/)).toBeNull();
    expect(server.sent("/tickets/o1/lines/o1-l1/served")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "How Fries is served" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "How Steak is served" }));
    expect(await screen.findByText("Slice against the grain.")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Picture 1 of how Steak is served" }).getAttribute("src")).toBe(
      "/api/screen/tickets/o1/lines/o1-l1/served-picture/p1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Slice against the grain.")).toBeNull();
  });

  it("lists orders booked for later apart from the orders to make, and starts one early with a tap", async () => {
    let released = false;
    const parked = { ...ticket("p1", "Table 9", "Tagliatelle"), readyAt: Date.now() + 3_600_000 };
    const server = fakeServer({
      "GET /config": config({ shows: "orders" }),
      "GET /tickets": () => ({
        body: {
          orders: released ? [ticket("p1", "Table 9", "Tagliatelle")] : [ticket("o1", "Table 4", "Penne")],
          upcoming: released ? [] : [parked],
          stations: [],
          courses: [],
          now: Date.now(),
        },
      }),
      "POST /tickets/p1/release": () => {
        released = true;
        return { body: { ok: true } };
      },
    });
    render(<App />);
    expect(await screen.findByText("Coming up")).toBeTruthy();
    // The parked order is listed, with no Accept or Done of its own, and the other order is not.
    expect(screen.getByText("1 × Tagliatelle")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Start cooking/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Start the order for Table 9 now" }));
    await waitFor(() => expect(server.sent("/tickets/p1/release")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("Coming up")).toBeNull());
    expect(screen.getByText("1 × Tagliatelle")).toBeTruthy();
  });
});
