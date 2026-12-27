import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Contract, Person, Position, Site } from "../src/api.ts";
import { ContractForm, PeopleList, PersonForm } from "../src/screens/People.tsx";
import { fakeServer } from "./server.ts";

/* People and their contracts: what the screens send, and what a manager is not shown. */
const positions: Position[] = [
  { id: "bar", name: "Bartender", archived: false, color: 1, people: 1 },
  { id: "cook", name: "Cook", archived: false, color: 2, people: 0 },
  { id: "old", name: "Dishwasher", archived: true, color: 3, people: 0 },
];
const fixed: Contract = {
  id: "c1",
  kind: "fixed",
  startsOn: "2026-01-05",
  endsOn: null,
  weeklyHours: 38,
  hourlyWageCents: 1450,
  siteId: "s1",
  variableRoster: false,
  written: true,
  viaAgency: false,
};
const person = (over: Partial<Person> = {}): Person => ({
  id: "p1",
  name: "Bo",
  legalName: "Bo Peeters",
  email: null,
  phone: "0470 12 34 56",
  birthDate: null,
  userId: null,
  archived: false,
  positionIds: ["bar"],
  ...over,
});
const sites: Site[] = [
  {
    id: "s1",
    name: "Main",
    timeZone: "Europe/Brussels",
    establishmentNumber: null,
    hours: {} as Site["hours"],
    archived: false,
    staffSeeColleagues: true,
  },
];
const owner = { id: "co1", name: "Bistro", role: "owner", currency: "EUR" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("who has given their personal details (ADR 0043, phase 3)", () => {
  const status = (required = false) => ({
    required,
    canSeal: true,
    people: [
      { id: "p1", nationalNumber: true, iban: true, address: true },
      { id: "p2", nationalNumber: false, iban: false, address: false },
      { id: "p3", nationalNumber: true, iban: false, address: false },
    ],
  });
  const list = { people: [person(), person({ id: "p2", name: "Cy" }), person({ id: "p3", name: "Di" })] };

  it("says done, not yet or how many next to each person, and lets an owner ask everyone for them", async () => {
    const server = fakeServer({
      "GET /kitchen/people": { body: list },
      "GET /kitchen/positions": { body: positions },
      "GET /kitchen/people/details-status": { body: status() },
      "PUT /kitchen/people/details-required": { body: { required: true } },
    });
    render(<PeopleList company={owner} go={() => {}} />);
    expect(await screen.findByText(/Bartender · Details: done/)).toBeTruthy();
    expect(screen.getByText(/Details: not yet/)).toBeTruthy();
    expect(screen.getByText(/Details: 1 of 3/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Ask everyone for their details"));
    await waitFor(() => expect(server.sent("/kitchen/people/details-required").map((c) => c.body)).toEqual([{ required: true }]));
  });

  it("shows no status where the server can't keep the details, and no switch to a manager", async () => {
    fakeServer({
      "GET /kitchen/people": { body: list },
      "GET /kitchen/positions": { body: positions },
      "GET /kitchen/people/details-status": { body: { ...status(), canSeal: false } },
    });
    render(<PeopleList company={owner} go={() => {}} />);
    expect(await screen.findByText("Cy")).toBeTruthy();
    expect(screen.queryByText(/Details:/)).toBeNull();
    expect(screen.queryByLabelText("Ask everyone for their details")).toBeNull();
  });
});

describe("the list of people", () => {
  it("shows an owner each person's positions and kind of contract, as links", async () => {
    fakeServer({
      "GET /kitchen/people": {
        body: { people: [person({ contract: fixed }), person({ id: "p2", name: "Cy", positionIds: [], contract: null })] },
      },
      "GET /kitchen/positions": { body: positions },
    });
    render(<PeopleList company={owner} go={vi.fn()} />);
    const bo = await screen.findByRole("link", { name: /^Bo/ });
    expect(bo.textContent).toMatch(/Bartender.*Fixed staff$/);
    expect(screen.getByRole("link", { name: /^Cy/ }).textContent).toMatch(/No position yet.*No contract$/);
    expect(screen.getByRole("button", { name: "Add a person" })).toBeTruthy();
  });

  it("shows a manager names and positions only: no contract, nothing to open or add", async () => {
    fakeServer({ "GET /kitchen/people": { body: { people: [person()] } }, "GET /kitchen/positions": { body: positions } });
    render(<PeopleList company={{ ...owner, role: "manager" }} go={vi.fn()} />);
    expect(await screen.findByText("Bo")).toBeTruthy();
    expect(screen.getByText("Bartender")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a person" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/contract|Fixed staff/i);
  });
});

describe("a person", () => {
  it("sends a new person with the chosen positions and login, then opens them for the contract", async () => {
    const server = fakeServer({
      "GET /kitchen/positions": { body: positions },
      "GET /kitchen/people": {
        body: {
          people: [person({ id: "p9", name: "Dee", userId: "u-dee" })],
          logins: [
            { userId: "u-dee", name: "Dee", email: "dee@example.com" },
            { userId: "u-eli", name: "Eli", email: "eli@example.com" },
          ],
        },
      },
      "POST /kitchen/people": { status: 201, body: person({ id: "p7", name: "Eli" }) },
    });
    const go = vi.fn();
    render(<PersonForm id={null} go={go} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Eli" } });
    fireEvent.change(screen.getByLabelText("Phone (optional)"), { target: { value: "0471 00 00 00" } });
    // The archived position isn't offered to someone new.
    expect(screen.queryByRole("button", { name: "Dishwasher" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    // Dee's login already belongs to Dee.
    const login = screen.getByLabelText("Login of this person") as HTMLSelectElement;
    // Someone without an account is invited under You, Team, in the app at the front door.
    expect(screen.getByText(/Your own account is in the list too/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Invite someone under Team" }).getAttribute("href")).toBe("/admin/#team");
    expect([...login.options].map((o) => o.textContent)).toEqual(["No login", "Eli (eli@example.com)"]);
    fireEvent.change(login, { target: { value: "u-eli" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this person" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("people/p7"));
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Eli",
      legalName: "",
      email: "",
      phone: "0471 00 00 00",
      birthDate: "",
      userId: "u-eli",
      positionIds: ["cook"],
    });
  });

  it("puts what the server says about a field under that field and stays on the screen", async () => {
    fakeServer({
      "GET /kitchen/positions": { body: [] },
      "GET /kitchen/people": { body: { people: [], logins: [] } },
      "POST /kitchen/people": { status: 400, body: { error: "Give the person a name.", field: "name" } },
    });
    const go = vi.fn();
    render(<PersonForm id={null} go={go} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Ann" } });
    fireEvent.click(await screen.findByRole("button", { name: "Add this person" }));
    await waitFor(() => expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText("Give the person a name.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it("invites a person who is already in the list from their own page, so the invitation keeps that person", async () => {
    fakeServer({
      "GET /kitchen/people/p1": { body: person({ email: "bo@example.com" }) },
      "GET /kitchen/positions": { body: positions },
      "GET /kitchen/people": { body: { people: [], logins: [] } },
    });
    render(<PersonForm id="p1" go={vi.fn()} />);
    const link = await screen.findByRole("link", { name: "Invite this person to sign in" });
    expect(link.getAttribute("href")).toBe("/admin/#team/p1");
  });

  it("lists the contracts of someone an owner opens, with the one that runs now marked", async () => {
    const student: Contract = {
      ...fixed,
      id: "c0",
      kind: "student",
      startsOn: "2025-07-01",
      endsOn: "2025-08-31",
      weeklyHours: null,
      hourlyWageCents: null,
    };
    fakeServer({
      "GET /kitchen/people/p1": { body: person({ contract: fixed, contracts: [fixed, student] }) },
      "GET /kitchen/positions": { body: positions },
      "GET /kitchen/people": { body: { people: [], logins: [] } },
    });
    render(<PersonForm id="p1" go={vi.fn()} />);
    const now = await screen.findByRole("link", { name: /^Fixed staff, from Jan 5, 2026/ });
    expect(now.textContent).toMatch(/Running now.*38 h a week$/);
    expect(now.getAttribute("href")).toBe("#people/p1/contract/c1");
    const before = screen.getByRole("link", { name: /^Student, from Jul 1, 2025 until Aug 31, 2025/ });
    expect(before.textContent).not.toMatch(/Running now|h a week/);
    expect(screen.getByRole("button", { name: "New contract from a date" })).toBeTruthy();
  });
});

describe("a person's Dimona lines", () => {
  const dimona = {
    "GET /kitchen/dimona": {
      body: {
        lines: [
          {
            key: "day:x",
            kind: "day",
            staffId: "p1",
            name: "Bo",
            fields: {
              workerType: "EXT",
              startingDate: "2027-01-05",
              endingDate: "2027-01-05",
              startingTime: "18:00",
              endingTime: "22:00",
              plannedHoursNumber: null,
            },
            due: { day: "2027-01-05", min: 1080 },
            status: "filed",
            draft: false,
            filed: null,
          },
        ],
        missingNumbers: [],
      },
    },
  };
  const base = {
    "GET /kitchen/people/p1": { body: person({ contract: fixed, contracts: [fixed] }) },
    "GET /kitchen/positions": { body: positions },
    "GET /kitchen/people": { body: { people: [], logins: [] } },
  };

  it("shows a planner the lines and marks of this person, asked for by their id", async () => {
    const server = fakeServer({ ...base, ...dimona });
    render(<PersonForm id="p1" go={vi.fn()} role="manager" />);
    expect(await screen.findByRole("heading", { name: "Dimona" })).toBeTruthy();
    expect(await screen.findByText("Filed")).toBeTruthy();
    expect(server.sent("/kitchen/dimona")[0]!.path).toMatch(/^\/kitchen\/dimona\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&staffId=p1$/);
  });

  it("is left out for a role that doesn't plan the roster", async () => {
    const server = fakeServer({ ...base, ...dimona });
    render(<PersonForm id="p1" go={vi.fn()} role="viewer" />);
    await screen.findByRole("heading", { name: "Contracts" });
    expect(screen.queryByRole("heading", { name: "Dimona" })).toBeNull();
    expect(server.sent("/kitchen/dimona")).toHaveLength(0);
  });
});

describe("a contract", () => {
  const routes = {
    "GET /kitchen/people/p1": { body: person({ contract: fixed, contracts: [fixed] }) },
    "GET /kitchen/sites": { body: sites },
  };

  it("says when the running contract will end, and sends a flexi-job agreed by word of mouth", async () => {
    const server = fakeServer({ ...routes, "POST /kitchen/people/p1/contracts": { status: 201, body: person() } });
    const go = vi.fn();
    render(<ContractForm personId="p1" id={null} go={go} />);
    fireEvent.change(await screen.findByLabelText("Kind of contract"), { target: { value: "flexi" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-02-01" } });
    // The fixed contract from 5 Jan 2026 is still running on 1 Feb 2027: it ends the day before.
    expect(screen.getByRole("status").textContent).toBe("The contract that runs now (Fixed staff) will end on Jan 31, 2027.");
    fireEvent.change(screen.getByLabelText("Hours a week (optional)"), { target: { value: "19,5" } });
    fireEvent.click(screen.getByLabelText(/^Each job is agreed in writing/));
    fireEvent.click(screen.getByLabelText(/^Through an agency/));
    fireEvent.click(screen.getByRole("button", { name: "Add this contract" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("people/p1"));
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      kind: "flexi",
      startsOn: "2027-02-01",
      endsOn: "",
      weeklyHours: 19.5,
      hourlyWage: null,
      siteId: null,
      variableRoster: false,
      written: false,
      viaAgency: true,
    });
  });

  it("asks about writing only for a flexi-job, and shows the wage as euros", async () => {
    const server = fakeServer({ ...routes, "PUT /kitchen/people/p1/contracts/c1": { body: person() } });
    const go = vi.fn();
    render(<ContractForm personId="p1" id="c1" go={go} />);
    expect(((await screen.findByLabelText("Kind of contract")) as HTMLSelectElement).value).toBe("fixed");
    expect(screen.queryByLabelText(/agreed in writing/)).toBeNull();
    expect((screen.getByLabelText("Gross hourly wage in euros (optional)") as HTMLInputElement).value).toBe("14.5");
    // A correction keeps the dates; nothing is said about another contract ending.
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Variable roster/));
    fireEvent.click(screen.getByRole("button", { name: "Save the correction" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("people/p1"));
    expect(server.calls.find((c) => c.method === "PUT")?.body).toEqual({
      kind: "fixed",
      startsOn: "2026-01-05",
      endsOn: "",
      weeklyHours: 38,
      hourlyWage: 14.5,
      siteId: "s1",
      variableRoster: true,
      written: true,
      viaAgency: false,
    });
  });

  it("removes a contract only on the second tap", async () => {
    const server = fakeServer({ ...routes, "DELETE /kitchen/people/p1/contracts/c1": { body: person() } });
    const go = vi.fn();
    render(<ContractForm personId="p1" id="c1" go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove this contract" }));
    expect(server.calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Tap again to remove it" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("people/p1"));
    expect(server.calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/kitchen/people/p1/contracts/c1"]);
  });
});
