import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Person } from "../src/api.ts";
import { ManagerChart, MyTeamCard, PersonManagers } from "../src/screens/Managers.tsx";
import { fakeServer } from "./server.ts";

/* Managers of people (ADR 0036): what the person's page sends, what the chart and My shifts show. */
const person = (id: string, name: string): Person => ({
  id,
  name,
  legalName: null,
  email: null,
  phone: null,
  birthDate: null,
  userId: null,
  archived: false,
  positionIds: [],
});
const people = [person("a", "Ann"), person("b", "Ben"), person("c", "Cy")];
const all = ["plan", "timeoff", "swaps", "timesheets"];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a person's managers", () => {
  it("sends the main manager and each extra manager with what they decide", async () => {
    const server = fakeServer({
      "GET /kitchen/people": { body: { people } },
      "GET /kitchen/people/managers": { body: { managers: { c: [{ managerId: "a", main: true, authorities: all }] } } },
      "PUT /kitchen/people/c/managers": { body: { managers: [] } },
    });
    render(<PersonManagers personId="c" />);
    const main = (await screen.findByLabelText("Main manager")) as HTMLSelectElement;
    expect(main.value).toBe("a");
    // The person is not offered as their own manager.
    expect([...main.options].map((o) => o.textContent)).toEqual(["Nobody", "Ann", "Ben"]);

    fireEvent.click(screen.getByRole("button", { name: "Add another manager" }));
    fireEvent.change(screen.getByLabelText("Another manager"), { target: { value: "b" } });
    fireEvent.click(screen.getByRole("button", { name: "Time off" }));
    fireEvent.click(screen.getByRole("button", { name: "Timesheets" }));
    fireEvent.click(screen.getByRole("button", { name: "Save managers" }));
    await screen.findByText("Managers saved.");
    expect(server.sent("/kitchen/people/c/managers")[0]?.body).toEqual({
      main: "a",
      extra: [{ managerId: "b", authorities: ["timesheets"] }],
    });
  });

  it("will not add another manager before there is a main one, and says what the server refused", async () => {
    fakeServer({
      "GET /kitchen/people": { body: { people } },
      "GET /kitchen/people/managers": { body: { managers: {} } },
      "PUT /kitchen/people/c/managers": {
        status: 400,
        body: { error: "Ann already reports to Cy, so Cy can't report to Ann.", field: "managers" },
      },
    });
    render(<PersonManagers personId="c" />);
    const add = await screen.findByRole("button", { name: "Add another manager" });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Choose a main manager before adding another one.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Main manager"), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Save managers" }));
    await screen.findByText("Ann already reports to Cy, so Cy can't report to Ann.");
  });
});

describe("the chart", () => {
  it("puts each person under their main manager and names the others beside them", async () => {
    fakeServer({
      "GET /kitchen/people": { body: { people } },
      "GET /kitchen/people/managers": {
        body: {
          managers: {
            b: [{ managerId: "a", main: true, authorities: all }],
            c: [
              { managerId: "b", main: true, authorities: all },
              { managerId: "a", main: false, authorities: ["timeoff", "timesheets"] },
            ],
          },
        },
      },
    });
    render(<ManagerChart go={vi.fn()} />);
    await screen.findByText("Ann");
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toContain("Ann");
    expect(items[1]).toContain("Ben");
    expect(items[2]).toContain("Cy");
    expect(screen.getByText("Ann decides Time off, Timesheets")).toBeTruthy();
  });

  it("says so when nobody has a manager yet", async () => {
    fakeServer({ "GET /kitchen/people": { body: { people } }, "GET /kitchen/people/managers": { body: { managers: {} } } });
    render(<ManagerChart go={vi.fn()} />);
    await screen.findByText("Nobody has a manager yet. Open a person and choose one.");
  });
});

describe("on My shifts", () => {
  it("shows a person their managers and their team, and nothing when they have neither", async () => {
    fakeServer({
      "GET /kitchen/my/team": {
        body: {
          managers: [
            { id: "a", name: "Ann", main: true, authorities: all },
            { id: "b", name: "Ben", main: false, authorities: ["timeoff"] },
          ],
          team: [{ id: "c", name: "Cy" }],
        },
      },
    });
    render(<MyTeamCard />);
    await screen.findByText("Your managers");
    expect(screen.getByText("Time off")).toBeTruthy();
    expect(screen.getByText("Your team")).toBeTruthy();
    expect(screen.getByText("Cy")).toBeTruthy();
    cleanup();
    fakeServer({ "GET /kitchen/my/team": { body: { managers: [], team: [] } } });
    const { container } = render(<MyTeamCard />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});
