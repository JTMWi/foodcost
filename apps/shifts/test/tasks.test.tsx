import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dayName, today } from "../src/days.ts";
import { MyShifts } from "../src/screens/Mine.tsx";
import { ShiftForm } from "../src/screens/Shift.tsx";
import { TaskDetail, TasksDay } from "../src/screens/Tasks.tsx";
import { RecipePlan } from "../src/screens/RecipePlan.tsx";
import { GiveForm, TaskForm, TaskLibrary } from "../src/screens/TaskLibrary.tsx";
import type { DayAnswer, Given, TaskView } from "../src/tasks.ts";
import { fakeServer } from "./server.ts";

/* Tasks (ADR 0022): the day's list, a task with steps to tick, the library and giving a task out. */
const staffCo = { id: "co1", name: "Bistro", role: "kitchen_help", currency: "EUR" };
const managerCo = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const day = "2027-01-05";

const given = (id: string, patch: Partial<Given> = {}): Given => ({
  id,
  taskId: `t-${id}`,
  title: "Open the bar",
  instructions: "Before doors open.\nLights first.",
  level: "staff",
  minutes: 20,
  siteId: "s1",
  shiftId: null,
  staffId: "me",
  staffName: "Ann",
  day,
  startMin: 990,
  note: null,
  steps: [
    { id: "a", text: "Lights on", done: false },
    { id: "b", text: "Count the float", done: false },
  ],
  media: [],
  completedAt: null,
  mine: true,
  canTick: true,
  canComplete: false,
  ...patch,
});
const answer = (level: DayAnswer["me"]["level"], tasks: Given[], plans = false): { body: DayAnswer } => ({
  body: { from: day, to: day, me: { level, staffId: "me", plans }, tasks },
});
const library: TaskView[] = [
  {
    id: "t1",
    title: "Open the bar",
    instructions: "Before doors.",
    level: "staff",
    minutes: 20,
    archived: false,
    steps: [{ id: "a", text: "Lights on" }],
    media: [],
  },
  { id: "t2", title: "Order the fish", instructions: null, level: "chef", minutes: null, archived: false, steps: [], media: [] },
];

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the tasks of a day", () => {
  it("shows mine first and the others at my level, with how far each one is", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/day": answer("staff", [
        given("m1", {
          steps: [
            { id: "a", text: "Lights on", done: true },
            { id: "b", text: "Count", done: false },
          ],
        }),
        given("o1", { title: "Mop the floor", mine: false, staffName: "Bob", staffId: "bob", startMin: null, canTick: false, steps: [] }),
        given("d1", { title: "Close the till", completedAt: 5, mine: false, staffName: null, staffId: null }),
      ]),
    });
    render(<TasksDay company={staffCo} day={day} go={vi.fn()} />);
    expect(await screen.findByText("Yours")).toBeTruthy();
    expect(server.calls[0]!.path).toBe(`/kitchen/tasks/day?from=${day}&to=${day}`);
    const lines = [...document.querySelectorAll(".fc-linkline")].map((l) => l.textContent);
    expect(lines[0]).toBe("Open the barFor Ann · 16:30 · 20 min1 of 2 steps");
    expect(screen.getByText("Others")).toBeTruthy();
    expect(lines[1]).toBe("Mop the floorFor Bob · 20 minNo steps");
    expect(lines[2]).toBe("Close the tillOpen to anyone at this level · 16:30 · 20 minDone");
    expect(screen.getByRole("link", { name: /Open the bar/ }).getAttribute("href")).toBe("#tasks/task/m1");
    // Staff cannot give tasks out.
    expect(screen.queryByRole("button", { name: "Give a task" })).toBeNull();
    // The lowest level has nothing lower to hide.
    expect(screen.queryByLabelText(/Hide tasks of lower levels/)).toBeNull();
  });

  it("lets someone above staff hide the lower tasks, except those given to them, and remembers it", async () => {
    fakeServer({
      "GET /kitchen/tasks/day": answer("chef", [
        given("m1", { title: "Mine, low", level: "staff" }),
        given("o1", { title: "Staff job", level: "staff", mine: false }),
        given("o2", { title: "Chef job", level: "chef", mine: false }),
        given("o3", { title: "Manager job", level: "manager", mine: false }),
      ]),
    });
    render(<TasksDay company={staffCo} day={day} go={vi.fn()} />);
    await screen.findByText("Chef job");
    expect(screen.getByText("Staff job")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Hide tasks of lower levels/));
    expect(screen.queryByText("Staff job")).toBeNull();
    expect(screen.getByText("Chef job")).toBeTruthy();
    expect(screen.getByText("Manager job")).toBeTruthy();
    expect(screen.getByText("Mine, low")).toBeTruthy();
    expect(window.localStorage.getItem("shifts.tasks.hideLower")).toBe("1");
    cleanup();
    render(<TasksDay company={staffCo} day={day} go={vi.fn()} />);
    await screen.findByText("Chef job");
    expect(screen.queryByText("Staff job")).toBeNull();
    expect((screen.getByLabelText(/Hide tasks of lower levels/) as HTMLInputElement).checked).toBe(true);
  });

  it("moves between days and gives planners the way to give a task and to the library", async () => {
    fakeServer({ "GET /kitchen/tasks/day": answer("manager", [], true) });
    const go = vi.fn();
    render(<TasksDay company={managerCo} day={day} go={go} />);
    expect(await screen.findByText("No tasks on this day.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(go).toHaveBeenLastCalledWith(`tasks/${addDays(day, 1)}`);
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(go).toHaveBeenLastCalledWith(`tasks/${addDays(day, -1)}`);
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(go).toHaveBeenLastCalledWith(`tasks/${today()}`);
    fireEvent.click(screen.getByRole("button", { name: "Give a task" }));
    expect(go).toHaveBeenLastCalledWith(`tasks/give/${day}`);
    fireEvent.click(screen.getByRole("button", { name: "Task library" }));
    expect(go).toHaveBeenLastCalledWith("tasks/library");
  });
});

describe("one task", () => {
  it("keeps Complete inactive until every step is ticked, then completes it", async () => {
    let task = given("m1");
    const server = fakeServer({
      "GET /kitchen/tasks/assignments/m1": () => ({ body: { task } }),
      "PUT /kitchen/tasks/assignments/m1/steps/a": (call) => {
        task = { ...task, steps: task.steps.map((s) => (s.id === "a" ? { ...s, done: (call.body as { done: boolean }).done } : s)) };
        return { body: { task } };
      },
      "PUT /kitchen/tasks/assignments/m1/steps/b": (call) => {
        task = {
          ...task,
          steps: task.steps.map((s) => (s.id === "b" ? { ...s, done: (call.body as { done: boolean }).done } : s)),
          canComplete: true,
        };
        return { body: { task } };
      },
      "POST /kitchen/tasks/assignments/m1/complete": () => {
        task = { ...task, completedAt: 9, canTick: false, canComplete: false };
        return { body: { task } };
      },
    });
    render(<TaskDetail id="m1" company={staffCo} go={vi.fn()} />);
    expect(await screen.findByText("Before doors open. Lights first.", { normalizer: (s) => s.replace(/\s+/g, " ") })).toBeTruthy();
    const complete = screen.getByRole("button", { name: "Complete" }) as HTMLButtonElement;
    expect(complete.disabled).toBe(true);
    expect(screen.getByText("Tick every step to complete the task.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Lights on"));
    await waitFor(() => expect((screen.getByLabelText("Lights on") as HTMLInputElement).checked).toBe(true));
    expect(complete.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Count the float"));
    await waitFor(() => expect(complete.disabled).toBe(false));
    expect(server.sent("/kitchen/tasks/assignments/m1/steps/b")[0]!.body).toEqual({ done: true });
    fireEvent.click(complete);
    expect(await screen.findByText("Completed. It is in the log.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Complete" })).toBeNull();
    expect((screen.getByLabelText("Lights on") as HTMLInputElement).disabled).toBe(true);
  });

  it("says when a task is somebody else's, and shows a picture and a video", async () => {
    fakeServer({
      "GET /kitchen/tasks/assignments/o1": {
        body: {
          task: given("o1", {
            mine: false,
            canTick: false,
            media: [
              { id: "m-pic", name: "bar.jpg", mime: "image/jpeg", size: 3, kind: "picture" },
              { id: "m-vid", name: "clip.mp4", mime: "video/mp4", size: 3, kind: "video" },
            ],
          }),
        },
      },
    });
    render(<TaskDetail id="o1" company={staffCo} go={vi.fn()} />);
    expect(await screen.findByText("Only the person this task is given to can complete it.")).toBeTruthy();
    expect((screen.getByLabelText("Lights on") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByAltText("bar.jpg").getAttribute("src")).toBe("/api/kitchen/tasks/media/m-pic");
    expect(screen.getByLabelText("clip.mp4").getAttribute("src")).toBe("/api/kitchen/tasks/media/m-vid");
    // Staff cannot take a task off the day.
    expect(screen.queryByRole("button", { name: "Take it off this day" })).toBeNull();
  });

  it("lets a planner take a task off its day, after a second tap", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/assignments/m1": { body: { task: given("m1") } },
      "DELETE /kitchen/tasks/assignments/m1": { body: { ok: true } },
    });
    const go = vi.fn();
    render(<TaskDetail id="m1" company={managerCo} go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Take it off this day" }));
    expect(server.sent("/kitchen/tasks/assignments/m1")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Yes, take it off" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(`tasks/${day}`));
  });
});

describe("the library", () => {
  it("lists the tasks with their steps and level", async () => {
    fakeServer({ "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } } });
    const go = vi.fn();
    render(<TaskLibrary company={managerCo} go={go} />);
    expect(await screen.findByText("1 steps, Staff")).toBeTruthy();
    expect(screen.getByText("0 steps, Chef")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(go).toHaveBeenCalledWith("tasks/library/new");
  });

  it("makes a task from a recipe, saying the minutes first, and only where food costing is on", async () => {
    const recipes = [
      { id: "r1", name: "Focaccia", steps: 3, handsOnMin: 15, restMin: 85, taskId: null },
      { id: "r2", name: "Stock", steps: 2, handsOnMin: 0, restMin: 0, taskId: "t9" },
    ];
    const server = fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "GET /kitchen/tasks/recipes": { body: { level: "manager", recipes } },
      "POST /kitchen/tasks/library/from-recipe": { status: 201, body: { task: { ...library[0], id: "fromr" } } },
    });
    const go = vi.fn();
    render(<TaskLibrary company={managerCo} go={go} kitchenOn />);
    const pick = (await screen.findByLabelText("Recipe")) as HTMLSelectElement;
    const make = screen.getByRole("button", { name: "Make the task" }) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    fireEvent.change(pick, { target: { value: "r2" } });
    expect(screen.getByText(/does not say how long its steps take by hand/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update the task from the recipe" })).toBeTruthy();
    fireEvent.change(pick, { target: { value: "r1" } });
    expect(screen.getByText("15 min by hand, then 85 min of waiting")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the task" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("tasks/library/fromr"));
    expect(server.sent("/kitchen/tasks/library/from-recipe")[0]?.body).toEqual({ recipeId: "r1" });
  });

  it("does not ask for recipes when food costing is off", async () => {
    const server = fakeServer({ "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } } });
    render(<TaskLibrary company={managerCo} go={vi.fn()} />);
    await screen.findByText("1 steps, Staff");
    expect(server.sent("/kitchen/tasks/recipes")).toHaveLength(0);
    expect(screen.queryByLabelText("Recipe")).toBeNull();
  });

  it("makes a task with steps, offering only the levels up to the planner's own", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "POST /kitchen/tasks/library": { status: 201, body: { task: { ...library[0], id: "new1" } } },
    });
    const go = vi.fn();
    render(<TaskForm id={null} company={managerCo} go={go} />);
    const level = (await screen.findByLabelText("Seen by")) as HTMLSelectElement;
    await waitFor(() => expect([...level.options].map((o) => o.text)).toEqual(["Staff", "Cook", "Chef", "Manager"]));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Wipe down" } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Use the blue cloth." } });
    fireEvent.change(level, { target: { value: "cook" } });
    fireEvent.change(screen.getByLabelText("Minutes it takes"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a step" }));
    fireEvent.change(screen.getByLabelText("Step 1"), { target: { value: "Spray" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a step" }));
    fireEvent.change(screen.getByLabelText("Step 2"), { target: { value: "Wipe" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove step 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("tasks/library/new1"));
    expect(server.sent("/kitchen/tasks/library").find((c) => c.method === "POST")!.body).toEqual({
      title: "Wipe down",
      instructions: "Use the blue cloth.",
      level: "cook",
      minutes: 10,
      steps: ["Wipe"],
    });
  });

  it("changes a task and sends its kept steps by id, showing what the server refuses", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "owner", tasks: library } },
      "PUT /kitchen/tasks/library/t1": (call) =>
        (call.body as { title: string }).title === ""
          ? { status: 400, body: { error: "Give the task a title.", field: "title" } }
          : { body: { task: library[0] } },
    });
    render(<TaskForm id="t1" company={managerCo} go={vi.fn()} />);
    await waitFor(() => expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Open the bar"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give the task a title.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Open the bar early" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/tasks/library/t1").at(-1)!.body).toMatchObject({
      title: "Open the bar early",
      steps: [{ id: "a", text: "Lights on" }],
    });
  });

  it("deletes a task after a second tap and says when it was kept out of the list instead", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "owner", tasks: library } },
      "DELETE /kitchen/tasks/library/t1": { body: { archived: true } },
    });
    const go = vi.fn();
    render(<TaskForm id="t1" company={managerCo} go={go} />);
    await waitFor(() => expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Open the bar"));
    fireEvent.click(screen.getByRole("button", { name: "Delete this task" }));
    expect(server.sent("/kitchen/tasks/library/t1")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("tasks/library"));
    expect(server.sent("/kitchen/tasks/library/t1")[0]!.method).toBe("DELETE");
  });

  it("adds a picture to a saved task, as the file itself", async () => {
    const fetched: { path: string; init?: RequestInit }[] = [];
    const base = fakeServer({ "GET /kitchen/tasks/library": { body: { level: "owner", tasks: library } } });
    const wrapped = (globalThis.fetch as unknown as (i: RequestInfo | URL, init?: RequestInit) => Promise<Response>).bind(globalThis);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/media")) {
        fetched.push({ path: String(input), init });
        return new Response(JSON.stringify({ media: { id: "m9", name: "bar.jpg", mime: "image/jpeg", size: 3, kind: "picture" } }), {
          status: 201,
        });
      }
      return wrapped(input, init);
    });
    render(<TaskForm id="t1" company={managerCo} go={vi.fn()} />);
    await waitFor(() => expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Open the bar"));
    const file = new File([Uint8Array.from([0xff, 0xd8, 0xff])], "bar.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Add a picture or video"), { target: { files: [file] } });
    expect(await screen.findByAltText("bar.jpg")).toBeTruthy();
    expect(fetched[0]!.path).toBe("/api/kitchen/tasks/library/t1/media");
    expect(fetched[0]!.init!.method).toBe("PUT");
    expect((fetched[0]!.init!.headers as Record<string, string>)["x-file-name"]).toBe("bar.jpg");
    expect(fetched[0]!.init!.body).toBe(file);
    expect(base.calls.some((c) => c.path.endsWith("/media"))).toBe(false);
  });
});

describe("giving a task", () => {
  it("sends the task, the day, the person and the start", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
      "POST /kitchen/tasks/assignments": { status: 201, body: { id: "g1" } },
    });
    const go = vi.fn();
    render(<GiveForm day={day} company={managerCo} go={go} />);
    await screen.findByLabelText("Task");
    fireEvent.change(screen.getByLabelText("Task"), { target: { value: "t1" } });
    fireEvent.change(screen.getByLabelText("For"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "16:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Give the task" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(`tasks/${day}`));
    expect(server.sent("/kitchen/tasks/assignments")[0]!.body).toEqual({
      taskId: "t1",
      siteId: "s1",
      day,
      staffId: "p1",
      start: "16:30",
      note: "",
    });
  });

  it("shows what the server refuses next to the field", async () => {
    fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/people": { body: { people: [] } },
      "POST /kitchen/tasks/assignments": { status: 400, body: { error: "Choose a task from the list.", field: "taskId" } },
    });
    render(<GiveForm day={day} company={managerCo} go={vi.fn()} />);
    await screen.findByLabelText("Task");
    fireEvent.click(screen.getByRole("button", { name: "Give the task" }));
    expect(await screen.findByText("Choose a task from the list.")).toBeTruthy();
  });
});

describe("tasks for a department", () => {
  const departments = {
    "GET /kitchen/tasks/departments": {
      body: {
        departments: [
          { id: "foh", name: "Front of house" },
          { id: "boh", name: "Back of house" },
        ],
      },
    },
  };
  it("gives a task to a department, with no person and no start time", async () => {
    const server = fakeServer({
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
      ...departments,
      "POST /kitchen/tasks/assignments": { status: 201, body: { id: "g1" } },
    });
    const go = vi.fn();
    render(<GiveForm day={day} company={managerCo} go={go} />);
    fireEvent.change(await screen.findByLabelText("Task"), { target: { value: "t1" } });
    fireEvent.change(await screen.findByLabelText("Department"), { target: { value: "foh" } });
    fireEvent.click(screen.getByRole("button", { name: "Give the task" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(`tasks/${day}`));
    expect(server.sent("/kitchen/tasks/assignments")[0]!.body).toEqual({
      taskId: "t1",
      siteId: "s1",
      day,
      staffId: null,
      start: null,
      note: "",
      department: "foh",
    });
  });

  it("shows a task with no start time on the day, with the department it is for", async () => {
    fakeServer({
      "GET /kitchen/tasks/day": answer("staff", [
        given("d1", {
          title: "Polish glasses",
          staffId: null,
          staffName: null,
          startMin: null,
          department: "foh",
          departmentName: "Front of house",
          mine: false,
        }),
      ]),
    });
    render(<TasksDay company={staffCo} day={day} go={vi.fn()} />);
    const line = (await screen.findByText("Polish glasses")).closest("a")!;
    expect(within(line).getByText(/For Front of house/)).toBeTruthy();
  });

  it("lets a planner change who a given task is for and when it starts", async () => {
    let task = given("m1", {
      staffId: null,
      staffName: null,
      startMin: null,
      department: "foh",
      departmentName: "Front of house",
      mine: false,
    });
    const server = fakeServer({
      "GET /kitchen/tasks/assignments/m1": () => ({ body: { task } }),
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
      ...departments,
      "PUT /kitchen/tasks/assignments/m1": () => {
        task = { ...task, staffId: "p1", staffName: "Ann", startMin: 870, department: "boh", departmentName: "Back of house" };
        return { body: { ok: true } };
      },
    });
    render(<TaskDetail id="m1" company={managerCo} go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("For"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Department"), { target: { value: "boh" } });
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "14:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save who it is for" }));
    expect(await screen.findByText(/For Ann, Back of house/)).toBeTruthy();
    expect(server.sent("/kitchen/tasks/assignments/m1").find((c) => c.method === "PUT")!.body).toEqual({
      staffId: "p1",
      department: "boh",
      start: "14:30",
    });
  });

  it("offers staff no way to change who a task is for", async () => {
    fakeServer({ "GET /kitchen/tasks/assignments/m1": { body: { task: given("m1") } } });
    render(<TaskDetail id="m1" company={staffCo} go={vi.fn()} />);
    await screen.findByText("Lights on");
    expect(screen.queryByRole("button", { name: "Save who it is for" })).toBeNull();
  });
});

describe("the tasks of a shift", () => {
  const sites = {
    "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
    "GET /kitchen/positions": { body: [] },
    "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
  };

  it("gives the chosen tasks to each new shift when it is saved", async () => {
    const server = fakeServer({
      ...sites,
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "POST /kitchen/shifts": { status: 201, body: { shifts: [{ id: "n1" }, { id: "n2" }], published: null, why: null } },
      "POST /kitchen/tasks/assignments": { status: 201, body: { id: "g" } },
    });
    const go = vi.fn();
    render(<ShiftForm id={null} day={day} go={go} tasksOn />);
    await screen.findByLabelText("Date");
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "17:00" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "23:00" } });
    fireEvent.click(await screen.findByRole("button", { name: "Open the bar" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.sent("/kitchen/tasks/assignments").map((c) => c.body)).toEqual([
      { taskId: "t1", shiftId: "n1" },
      { taskId: "t1", shiftId: "n2" },
    ]);
  });

  it("has no tasks field, and calls nothing about tasks, when the add-on is off", async () => {
    const server = fakeServer({
      ...sites,
      "POST /kitchen/shifts": { status: 201, body: { shifts: [{ id: "n1" }], published: null, why: null } },
    });
    render(<ShiftForm id={null} day={day} go={vi.fn()} />);
    await screen.findByLabelText("Date");
    expect(screen.queryByRole("heading", { name: "Tasks" })).toBeNull();
    expect(server.calls.some((c) => c.path.includes("/tasks/"))).toBe(false);
  });

  it("shows the tasks of a saved shift, and gives or takes off at once", async () => {
    let on: Given[] = [given("g1", { shiftId: "x", title: "Open the bar" })];
    const server = fakeServer({
      ...sites,
      "GET /kitchen/shifts/x": {
        body: {
          id: "x",
          siteId: "s1",
          positionId: null,
          staffId: "p1",
          day,
          startMin: 1020,
          endMin: 1380,
          breakMin: 0,
          note: null,
          start: "17:00",
          end: "23:00",
          minutes: 360,
          seriesId: null,
          state: "never",
          told: null,
        },
      },
      "GET /kitchen/tasks/library": { body: { level: "manager", tasks: library } },
      "GET /kitchen/tasks/day": () => answer("manager", on, true),
      "POST /kitchen/tasks/assignments": () => {
        on = [...on, given("g2", { shiftId: "x", title: "Order the fish" })];
        return { status: 201, body: { id: "g2" } };
      },
      "DELETE /kitchen/tasks/assignments/g1": () => {
        on = on.filter((g) => g.id !== "g1");
        return { body: { ok: true } };
      },
    });
    render(<ShiftForm id="x" day={day} go={vi.fn()} tasksOn />);
    const section = within(await screen.findByRole("region", { name: "Tasks" }));
    expect(await section.findByRole("button", { name: "Take Open the bar off this shift" })).toBeTruthy();
    fireEvent.change(section.getByLabelText("Add a task"), { target: { value: "t2" } });
    expect(await section.findByRole("button", { name: "Take Order the fish off this shift" })).toBeTruthy();
    expect(server.sent("/kitchen/tasks/assignments")[0]!.body).toEqual({ taskId: "t2", shiftId: "x" });
    fireEvent.click(section.getByRole("button", { name: "Take Open the bar off this shift" }));
    fireEvent.click(section.getByRole("button", { name: "Yes, take it off" }));
    await waitFor(() => expect(section.queryByRole("button", { name: "Take Open the bar off this shift" })).toBeNull());
    expect(server.sent("/kitchen/tasks/assignments/g1")).toHaveLength(1);
  });
});

describe("my shifts with tasks", () => {
  it("shows each shift's tasks as a marker that opens the task, and the tasks that are not on a shift", async () => {
    const now = today();
    const next = addDays(now, 1);
    const server = fakeServer({
      "GET /kitchen/my/roster": {
        body: {
          me: { id: "me", name: "Ann" },
          shifts: [
            { id: "sh1", siteId: "s1", positionId: null, staffId: "me", day: next, startMin: 1020, endMin: 1380, breakMin: 0, note: null },
          ],
          colleagues: [],
          open: [],
          requests: [],
          notices: [],
          names: { staff: {}, positions: {}, sites: { s1: "Main" } },
        },
      },
      "GET /kitchen/my/tasks": {
        body: {
          tasks: [
            given("g1", { shiftId: "sh1", day: next }),
            given("g2", { shiftId: "sh1", day: next, title: "Close the till", completedAt: 4 }),
            given("g3", { shiftId: null, day: addDays(now, 2), title: "Order the wine" }),
          ],
        },
      },
    });
    render(<MyShifts company={staffCo} go={vi.fn()} tasksOn />);
    const marker = await screen.findByRole("link", { name: "Open the task Open the bar" });
    expect(marker.getAttribute("href")).toBe("#tasks/task/g1");
    expect(screen.getByRole("link", { name: "Open the task Close the till" }).textContent).toBe("Close the till · done");
    expect(screen.getByText("Other tasks for you")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Order the wine/ }).getAttribute("href")).toBe("#tasks/task/g3");
    expect(server.calls.some((c) => c.path.startsWith("/kitchen/my/tasks?from="))).toBe(true);
    expect(dayName(next)).toBeTruthy();
  });

  it("asks for no tasks when the add-on is off", async () => {
    const server = fakeServer({
      "GET /kitchen/my/roster": {
        body: {
          me: { id: "me", name: "Ann" },
          shifts: [],
          colleagues: [],
          open: [],
          requests: [],
          notices: [],
          names: { staff: {}, positions: {}, sites: {} },
        },
      },
    });
    render(<MyShifts company={staffCo} go={vi.fn()} />);
    await screen.findByText("Coming up");
    expect(server.calls.some((c) => c.path.includes("/tasks"))).toBe(false);
  });
});

describe("planning a recipe over time", () => {
  const parts = (n: number) =>
    n === 1
      ? [
          {
            from: 0,
            to: 2,
            title: "Stew",
            steps: ["Brown", "Simmer", "Season"],
            handsOnMin: 25,
            minutes: 28,
            restAfter: 0,
            day: "2027-01-04",
            start: "08:00",
          },
        ]
      : [
          {
            from: 0,
            to: 0,
            title: "Stew: part 1 of 2",
            steps: ["Brown"],
            handsOnMin: 15,
            minutes: 17,
            restAfter: 0,
            day: "2027-01-04",
            start: "08:00",
          },
          {
            from: 1,
            to: 2,
            title: "Stew: part 2 of 2",
            steps: ["Simmer", "Season"],
            handsOnMin: 10,
            minutes: 11,
            restAfter: 0,
            day: "2027-01-04",
            start: "08:17",
          },
        ];

  it("shows one task for a recipe that says nothing about resting, splits where chosen, and sends who and the notes", async () => {
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
      "GET /kitchen/tasks/recipes/r1/plan": (call) => ({
        body: { name: "Stew", steps: ["Brown", "Simmer", "Season"], parts: parts(call.path.includes("split=1") ? 2 : 1) },
      }),
      "POST /kitchen/tasks/recipes/r1/plan": { status: 201, body: { given: [] } },
    });
    const go = vi.fn();
    render(<RecipePlan recipeId="r1" day="2027-01-04" company={managerCo} go={go} />);
    expect(await screen.findByText(/says nothing about resting, so it is one task/)).toBeTruthy();
    expect(screen.getByText("1 task")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Split after step 1: Brown"));
    expect(await screen.findByText("2 tasks")).toBeTruthy();
    expect(screen.getByText(/at 08:17, 11 min, 2 steps/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Who does task 2"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Note for task 1"), { target: { value: "Leave the pot covered" } });
    fireEvent.click(screen.getByRole("button", { name: "Plan these tasks" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("tasks/2027-01-04"));
    expect(server.sent("/kitchen/tasks/recipes/r1/plan").find((c) => c.method === "POST")?.body).toEqual({
      siteId: "s1",
      day: "2027-01-04",
      start: "08:00",
      split: [1],
      staff: [null, "p1"],
      notes: ["Leave the pot covered", ""],
    });
  });

  it("does not offer a split after a step that already rests", async () => {
    fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/people": { body: { people: [] } },
      "GET /kitchen/tasks/recipes/r2/plan": {
        body: {
          name: "Dough",
          steps: ["Mix", "Shape", "Bake"],
          parts: [
            {
              from: 0,
              to: 0,
              title: "Dough: part 1 of 2",
              steps: ["Mix"],
              handsOnMin: 10,
              minutes: 11,
              restAfter: 60,
              day: "2027-01-04",
              start: "08:00",
            },
            {
              from: 1,
              to: 2,
              title: "Dough: part 2 of 2",
              steps: ["Shape", "Bake"],
              handsOnMin: 5,
              minutes: 6,
              restAfter: 0,
              day: "2027-01-04",
              start: "09:11",
            },
          ],
        },
      },
    });
    render(<RecipePlan recipeId="r2" day="2027-01-04" company={managerCo} go={vi.fn()} />);
    expect(await screen.findByText(/It is split after every step that rests/)).toBeTruthy();
    expect(screen.queryByLabelText("Split after step 1: Mix")).toBeNull();
    expect(screen.getByLabelText("Split after step 2: Shape")).toBeTruthy();
    expect(screen.getByText(/Then it rests 60 min/)).toBeTruthy();
  });
});
