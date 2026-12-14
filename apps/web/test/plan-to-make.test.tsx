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
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/stock/production").find((c) => c.method === "POST")!.body).toEqual({
      recipeId: "r1",
      servings: 4,
      day: "2026-12-16",
      note: null,
      siteId: "s2",
    });
  });

  it("makes tasks only when asked: the recipe is split where it rests, each part has a person, a day and a time, all can be changed", async () => {
    const preview = (split: string) => ({
      steps: ["Mix", "Shape", "Bake"],
      parts: [
        { from: 0, to: 0, title: "Brioche: part 1 of " + (split ? 3 : 2), restAfter: 60, day: "2026-12-16", start: "08:00" },
        ...(split
          ? [
              { from: 1, to: 1, title: "Brioche: part 2 of 3", restAfter: 0, day: "2026-12-16", start: "09:11" },
              { from: 2, to: 2, title: "Brioche: part 3 of 3", restAfter: 0, day: "2026-12-16", start: "09:33" },
            ]
          : [{ from: 1, to: 2, title: "Brioche: part 2 of 2", restAfter: 0, day: "2026-12-16", start: "09:11" }]),
      ],
    });
    const server = fakeServer({
      "GET /kitchen/stock/production": { body: [] },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true, tasks: true } },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Cora" }] } },
      "GET /kitchen/tasks/recipes/r1/plan": (call) => ({ body: preview(call.path.includes("split=2") ? "yes" : "") }),
      "POST /kitchen/stock/production": { status: 201, body: { id: "x" } },
    });
    render(<PlanToMake id="r1" servings={8} canGive />);
    fireEvent.click(await screen.findByRole("button", { name: "Plan to make this" }));
    // Nothing about tasks until the box is ticked.
    expect(screen.queryByLabelText("First part starts at")).toBeNull();
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-16" } });
    fireEvent.click(await screen.findByLabelText("Make tasks for this plan"));
    expect(await screen.findByText("Brioche: part 2 of 2")).toBeTruthy();
    // The first step rests, so its split is fixed; the second can be chosen.
    expect((screen.getByLabelText("It rests here, so the task ends after step 1") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Split after step 2"));
    expect(await screen.findByText("Brioche: part 3 of 3")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Part 1 is for"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Part 2: starts at"), { target: { value: "06:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/stock/production").find((c) => c.method === "POST")!.body).toEqual({
      recipeId: "r1",
      servings: 8,
      day: "2026-12-16",
      note: null,
      siteId: "s1",
      tasks: {
        start: "08:00",
        split: [2],
        parts: [
          { staffId: "p1", day: "2026-12-16", start: "08:00" },
          { staffId: "", day: "2026-12-16", start: "06:30" },
          { staffId: "", day: "2026-12-16", start: "09:33" },
        ],
      },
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

describe("changing a plan", () => {
  it("opens the form with what the plan says, tasks included, and sends the change", async () => {
    const plan = {
      id: "p1",
      siteId: "s1",
      day: "2026-12-16",
      servings: 8,
      note: "buffet",
      overdue: false,
      status: "planned",
      parts: [
        { from: 0, to: 0, staffId: "p1", day: "2026-12-16", start: "07:00" },
        { from: 1, to: 2, staffId: null, day: "2026-12-17", start: "06:30" },
      ],
    };
    const server = fakeServer({
      "GET /kitchen/stock/production": { body: [plan] },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true, tasks: true } },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Cora" }] } },
      "GET /kitchen/tasks/recipes/r1/plan": {
        body: {
          steps: ["Mix", "Shape", "Bake"],
          parts: [
            { from: 0, to: 0, title: "Brioche: part 1 of 2", restAfter: 60, day: "2026-12-18", start: "07:00" },
            { from: 1, to: 2, title: "Brioche: part 2 of 2", restAfter: 0, day: "2026-12-18", start: "08:11" },
          ],
        },
      },
      "PUT /kitchen/stock/production/p1": { body: { batchId: "b" } },
    });
    render(<PlanToMake id="r1" servings={4} canGive />);
    fireEvent.click(await screen.findByRole("button", { name: /^Change the plan for/ }));
    expect((screen.getByLabelText("Servings to make") as HTMLInputElement).value).toBe("8");
    expect((screen.getByLabelText("Note (optional)") as HTMLInputElement).value).toBe("buffet");
    // The tasks show as they were saved, not as the suggestion would have them.
    expect(((await screen.findByLabelText("Part 2: starts at")) as HTMLInputElement).value).toBe("06:30");
    expect((screen.getByLabelText("Part 2: day") as HTMLInputElement).value).toBe("2026-12-17");
    expect((screen.getByLabelText("Part 1 is for") as HTMLSelectElement).value).toBe("p1");
    fireEvent.change(screen.getByLabelText("Servings to make"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    expect(await screen.findByText("Plan changed. The suggested orders follow it.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/production/p1")[0]!.body).toEqual({
      servings: 12,
      day: "2026-12-16",
      note: "buffet",
      siteId: "s1",
      tasks: {
        start: "07:00",
        split: [1],
        parts: [
          { staffId: "p1", day: "2026-12-16", start: "07:00" },
          { staffId: "", day: "2026-12-17", start: "06:30" },
        ],
      },
    });
  });

  it("takes the tasks away when the box is unticked", async () => {
    const plan = { id: "p1", siteId: "s1", day: "2026-12-16", servings: 8, note: null, overdue: false, staffId: "p1" };
    const server = fakeServer({
      "GET /kitchen/stock/production": { body: [plan] },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true, tasks: true } },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Cora" }] } },
      "GET /kitchen/tasks/recipes/r1/plan": {
        body: { steps: ["Mix"], parts: [{ from: 0, to: 0, title: "Brioche", restAfter: 0, day: "2026-12-16", start: "08:00" }] },
      },
      "PUT /kitchen/stock/production/p1": { body: { batchId: "b" } },
    });
    render(<PlanToMake id="r1" servings={4} canGive />);
    fireEvent.click(await screen.findByRole("button", { name: /^Change the plan for/ }));
    const box = (await screen.findByLabelText("Make tasks for this plan")) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production/p1")).toHaveLength(1));
    expect(server.sent("/kitchen/stock/production/p1")[0]!.body).toEqual({
      servings: 8,
      day: "2026-12-16",
      note: null,
      siteId: "s1",
      tasks: null,
    });
  });
});

describe("taking a sent share back", () => {
  it("asks the server to take it back and says what returned", async () => {
    let sent: number | null = 5;
    const server = fakeServer({
      "GET /kitchen/stock/production": () => ({
        body: [
          {
            id: "p1",
            day: "2026-12-16",
            servings: 8,
            note: null,
            overdue: false,
            status: "done",
            shares: [{ id: "sh1", siteId: "s2", siteName: "Branch", servings: 4, sentAt: sent }],
          },
        ],
      }),
      "POST /kitchen/stock/production/p1/take-back": () => {
        sent = null;
        return { body: { siteName: "Branch", result: { in: { qty: 2, unit: "kg" } } } };
      },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Take back what was sent to Branch/ }));
    expect(await screen.findByText("Taken back from Branch: 2 kg. The share waits to be sent again.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/production/p1/take-back")[0]!.body).toEqual({ shareId: "sh1" });
    expect(await screen.findByText("4 servings for Branch, not sent yet")).toBeTruthy();
  });
});

describe("finishing a plan", () => {
  const plan = { id: "p1", day: "2026-12-16", servings: 8, note: null, overdue: false };
  it("records it as prepped only when asked, and shows what came off stock", async () => {
    let plans = [plan];
    const server = fakeServer({
      "GET /kitchen/stock/production": () => ({ body: plans }),
      "POST /kitchen/stock/production/p1/finish": () => {
        plans = [];
        return {
          body: {
            usage: {
              moves: [{ name: "Flour", locationId: "l", qty: 800, unit: "g" }],
              short: [],
              skipped: [],
              problems: [],
              duplicate: false,
            },
            batchId: "b",
          },
        };
      },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Record the plan for .* as prepped$/ }));
    expect(await screen.findByText(/Prepped recorded: 8 servings/)).toBeTruthy();
    expect(server.sent("/kitchen/stock/production/p1/finish")[0]!.body).toEqual({ record: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Record the plan for/ })).toBeNull());
  });

  it("asks where the batch goes when the recipe is kept in stock at a site with several places", async () => {
    let plans = [{ ...plan, siteId: "s1" }];
    const server = fakeServer({
      "GET /kitchen/stock/production": () => ({ body: plans }),
      "GET /kitchen/stock": {
        body: {
          locations: [
            { id: "cooler", name: "Cooler" },
            { id: "freezer", name: "Freezer" },
          ],
          items: [{ recipeId: "r1", levels: { cooler: 0 } }],
        },
      },
      "POST /kitchen/stock/production/p1/finish": () => {
        plans = [];
        return {
          body: {
            usage: {
              moves: [],
              made: { name: "Dough", locationId: "freezer", qty: 4, unit: "kg" },
              short: [],
              skipped: [],
              problems: [],
            },
          },
        };
      },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Record the plan for .* as prepped$/ }));
    // Nothing is recorded until the place is confirmed; it starts at the place the recipe is kept in.
    const place = (await screen.findByLabelText("Put it in")) as HTMLSelectElement;
    expect(place.value).toBe("cooler");
    expect(server.sent("/kitchen/stock/production/p1/finish")).toHaveLength(0);
    fireEvent.change(place, { target: { value: "freezer" } });
    fireEvent.click(screen.getByRole("button", { name: "Record as prepped" }));
    expect(await screen.findByText(/Put in stock: 4 kg Dough \(Freezer\)/)).toBeTruthy();
    expect(server.sent("/kitchen/stock/production/p1/finish")[0]!.body).toEqual({ record: true, locationId: "freezer" });
    expect(screen.queryByLabelText("Put it in")).toBeNull();
  });

  it("closes a plan that was recorded by hand without recording anything", async () => {
    let plans = [plan];
    const server = fakeServer({
      "GET /kitchen/stock/production": () => ({ body: plans }),
      "POST /kitchen/stock/production/p1/finish": () => {
        plans = [];
        return { body: { usage: null, batchId: "b" } };
      },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Finish the plan for .*, already recorded$/ }));
    expect(await screen.findByText("Plan finished")).toBeTruthy();
    expect(server.sent("/kitchen/stock/production/p1/finish")[0]!.body).toEqual({ record: false });
  });

  it("gives someone who only counts stock the finish buttons and no way to plan or cancel", async () => {
    fakeServer({ "GET /kitchen/stock/production": { body: [plan] } });
    render(<PlanToMake id="r1" servings={4} canPlan={false} />);
    await screen.findByRole("button", { name: /^Record the plan for/ });
    expect(screen.queryByRole("button", { name: "Plan to make this" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Cancel the plan for/ })).toBeNull();
  });
});

describe("a central kitchen: shares for other sites", () => {
  const sites = [
    { id: "s1", name: "Main" },
    { id: "s2", name: "Branch" },
  ];
  it("sends the servings for another site, and checks them first", async () => {
    const server = fakeServer({
      "GET /kitchen/stock/production": { body: [] },
      "GET /kitchen/sites": { body: sites },
      "POST /kitchen/stock/production": { status: 201, body: { id: "x" } },
    });
    render(<PlanToMake id="r1" servings={4} />);
    fireEvent.click(await screen.findByRole("button", { name: "Plan to make this" }));
    // The making site (Main, the first) has no share of its own; the other one has.
    expect(screen.queryByLabelText(/^Servings for Main/)).toBeNull();
    fireEvent.change(await screen.findByLabelText("Servings for Branch (optional)"), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    expect(await screen.findByText(/Enter how many servings are for each site/)).toBeTruthy();
    expect(server.sent("/kitchen/stock/production").some((c) => c.method === "POST")).toBe(false);
    fireEvent.change(screen.getByLabelText("Servings for Branch (optional)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/production").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/stock/production").find((c) => c.method === "POST")!.body).toMatchObject({
      siteId: "s1",
      shares: [{ siteId: "s2", servings: 10 }],
    });
  });

  it("lists a share still to send, sends it on a tap, and says what moved", async () => {
    let sent = false;
    const plan = () => ({
      id: "p1",
      day: "2026-12-16",
      servings: 8,
      note: null,
      overdue: false,
      status: "done",
      siteId: "s1",
      shares: [{ id: "sh1", siteId: "s2", siteName: "Branch", servings: 4, sentAt: sent ? 1 : null }],
    });
    const server = fakeServer({
      "GET /kitchen/stock/production": () => ({ body: sent ? [] : [plan()] }),
      "GET /kitchen/sites": { body: sites },
      "POST /kitchen/stock/production/p1/send": () => {
        sent = true;
        return { body: { sent: [{ shareId: "sh1", siteName: "Branch", result: { out: { qty: 2, unit: "kg" } } }] } };
      },
    });
    render(<PlanToMake id="r1" servings={4} />);
    expect(await screen.findByText("4 servings for Branch, not sent yet")).toBeTruthy();
    // A finished plan has no finish or cancel buttons, only the send.
    expect(screen.queryByRole("button", { name: /^Record the plan for/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Cancel the plan for/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Send the shares of the plan for/ }));
    expect(await screen.findByText("Sent: Branch 2 kg.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/production/p1/send")[0]!.body).toEqual({});
    await waitFor(() => expect(screen.queryByText(/not sent yet/)).toBeNull());
  });
});
