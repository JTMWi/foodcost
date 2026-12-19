import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskRepeats } from "../src/screens/TaskRepeats.tsx";
import { fakeServer } from "./server.ts";

/* Repeating tasks: the list of rules and the form that makes one. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const rule = {
  id: "r1",
  taskId: "t1",
  taskTitle: "Close the bar",
  taskArchived: false,
  siteId: "s1",
  department: null,
  startMin: 1380,
  repeat: "weekly",
  weekdays: ["fri", "sat"],
  monthDay: null,
  startsOn: "2027-01-01",
  until: null,
};
const routes = (repeats: unknown[]) => ({
  "GET /kitchen/tasks/repeats": { body: { repeats } },
  "GET /kitchen/tasks/library": {
    body: {
      tasks: [
        { id: "t1", title: "Close the bar", instructions: null, level: "staff", minutes: null, archived: false, steps: [], media: [] },
      ],
    },
  },
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main", timeZone: "Europe/Brussels" }] },
  "GET /kitchen/tasks/departments": { body: { departments: [] } },
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("repeating tasks", () => {
  it("lists a rule in words", async () => {
    fakeServer(routes([rule]));
    render(<TaskRepeats company={company} go={vi.fn()} />);
    expect(await screen.findByText("Close the bar")).toBeTruthy();
    expect(screen.getByText("Friday, Saturday · 23:00")).toBeTruthy();
  });

  it("makes a daily rule and sends only what was chosen", async () => {
    const server = fakeServer({ ...routes([]), "POST /kitchen/tasks/repeats": { body: { id: "r2" } } });
    render(<TaskRepeats company={company} go={vi.fn()} />);
    await screen.findByText(/Nothing repeats yet/);
    fireEvent.click(screen.getByRole("button", { name: "Add a repeating task" }));
    fireEvent.change(await screen.findByLabelText("Task"), { target: { value: "t1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/tasks/repeats").some((c) => c.method === "POST")).toBe(true));
    const post = server.calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ taskId: "t1", siteId: "s1", repeat: "daily", start: null });
    expect(post.body).not.toHaveProperty("weekdays");
  });

  it("asks twice before it stops a rule", async () => {
    const server = fakeServer({ ...routes([rule]), "DELETE /kitchen/tasks/repeats/r1": { body: {} } });
    render(<TaskRepeats company={company} go={vi.fn()} />);
    await screen.findByText("Close the bar");
    fireEvent.click(screen.getByRole("button", { name: "Remove Close the bar" }));
    expect(server.calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, stop repeating Close the bar" }));
    await waitFor(() => expect(server.calls.some((c) => c.method === "DELETE")).toBe(true));
  });
});
