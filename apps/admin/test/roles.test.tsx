import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { applyPreset, RolesScreen } from "../src/screens/Roles.tsx";
import { TeamScreen } from "../src/screens/Team.tsx";
import { fakeServer } from "./server.ts";

/* Roles: presets set switches on and off, every switch stays free to flip, and what is sent is what is shown. */
afterEach(cleanup);

const ALL = ["recipe.read", "recipe.write", "cost.read", "price.read", "price.write", "stock.read", "stock.count", "roster.write"];
const presets = [
  {
    key: "cook",
    whole: true,
    on: ["recipe.read", "stock.read", "stock.count"],
    off: ["recipe.write", "cost.read", "price.read", "price.write"],
  },
  { key: "see_costs", whole: false, on: ["cost.read", "price.read"], off: [] },
  { key: "no_prices", whole: false, on: [], off: ["cost.read", "price.read", "price.write"] },
];
const role = (key: string, extra: object = {}) => ({
  key,
  name: null,
  builtIn: true,
  locked: false,
  saved: false,
  switches: [],
  taskLevel: "staff",
  preset: null,
  presetSwitches: null,
  changed: null,
  holders: 0,
  invited: 0,
  ...extra,
});
const answer = {
  roles: [
    role("owner", { locked: true, switches: ALL, taskLevel: "owner" }),
    role("cook", { switches: ["recipe.read", "stock.read", "stock.count"], holders: 2 }),
    role("r_pastry1", {
      name: "Pastry",
      builtIn: false,
      saved: true,
      switches: ["recipe.read", "cost.read"],
      preset: "cook",
      changed: { on: ["cost.read"], off: ["stock.read", "stock.count"] },
    }),
  ],
  presets,
  switches: ALL,
  levels: ["staff", "cook", "chef", "manager", "owner"],
  you: { switches: ALL, taskLevel: "owner" },
};

describe("applying a preset", () => {
  it("turns its switches on and off and leaves the others alone", () => {
    expect(applyPreset(["recipe.write", "cost.read"], presets[2]!).sort()).toEqual(["recipe.write"]);
    expect(applyPreset(["recipe.write"], presets[1]!).sort()).toEqual(["cost.read", "price.read", "recipe.write"]);
    expect(applyPreset(["price.write", "stock.read"], presets[0]!).sort()).toEqual(["recipe.read", "stock.count", "stock.read"]);
  });
});

describe("roles screen", () => {
  it("shows holders and which role is modified", async () => {
    fakeServer({ "GET /kitchen/roles": { body: answer } });
    render(<RolesScreen company="Cafe" go={() => {}} canWrite />);
    expect(await screen.findByRole("option", { name: "Pastry (modified)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "cook" } });
    expect(screen.getByText(/2 people/)).toBeTruthy();
  });

  it("makes a role from a whole preset, then a small one, and sends exactly the switches shown", async () => {
    const server = fakeServer({
      "GET /kitchen/roles": { body: answer },
      "POST /kitchen/roles": { status: 201, body: { key: "r_new", roles: answer.roles } },
    });
    render(<RolesScreen company="Cafe" go={() => {}} canWrite />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a new role" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sous" } });
    fireEvent.change(screen.getByLabelText("Start from"), { target: { value: "cook" } });
    fireEvent.click(screen.getByRole("button", { name: "Can see costs" }));
    expect(screen.getByRole("button", { name: "Change prices" }).getAttribute("aria-pressed")).toBe("false");
    // A switch flipped by hand, on top of the presets.
    fireEvent.click(screen.getByRole("button", { name: "Make and change recipes" }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    await waitFor(() => expect(server.sent("/kitchen/roles").some((c) => c.method === "POST")).toBe(true));
    const body = server.sent("/kitchen/roles").find((c) => c.method === "POST")!.body as {
      name: string;
      switches: string[];
      preset: string;
    };
    expect(body.name).toBe("Sous");
    expect(body.preset).toBe("cook");
    expect(body.switches.sort()).toEqual(["cost.read", "price.read", "recipe.read", "recipe.write", "stock.count", "stock.read"]);
  });

  it("takes a small preset back with Undo", async () => {
    fakeServer({ "GET /kitchen/roles": { body: answer } });
    render(<RolesScreen company="Cafe" go={() => {}} canWrite />);
    fireEvent.change(await screen.findByLabelText("Role"), { target: { value: "r_pastry1" } });
    expect(screen.getByRole("button", { name: "See costs" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "No prices" }));
    expect(screen.getByRole("button", { name: "See costs" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Undo No prices" }));
    expect(screen.getByRole("button", { name: "See costs" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Undo No prices" })).toBeNull();
  });
});

describe("whom a role plans for", () => {
  it("is asked only when the role plans shifts, and sent as the positions and sites chosen", async () => {
    const server = fakeServer({
      "GET /kitchen/roles": { body: answer },
      "GET /kitchen/positions": {
        body: [
          { id: "p1", name: "Dishwasher" },
          { id: "p2", name: "Cook" },
        ],
      },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "POST /kitchen/roles": { status: 201, body: { key: "r_new", roles: answer.roles } },
    });
    render(<RolesScreen company="Cafe" go={() => {}} canWrite />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a new role" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dish boss" } });
    expect(screen.queryByText("Who this role plans shifts for")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Plan shifts" }));
    expect(screen.getByText("Who this role plans shifts for")).toBeTruthy();
    expect(screen.getByText(/plans nobody yet/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Dishwasher" }));
    fireEvent.click(screen.getByRole("button", { name: "Main" }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    await waitFor(() => expect(server.sent("/kitchen/roles").some((c) => c.method === "POST")).toBe(true));
    const body = server.sent("/kitchen/roles").find((c) => c.method === "POST")!.body as { plan: unknown };
    expect(body.plan).toEqual({ all: false, positions: ["p1"], sites: ["s1"] });
  });
});

describe("team with several roles", () => {
  it("invites someone with two roles", async () => {
    const team = {
      members: [],
      invitations: [],
      roles: [
        { key: "cook", name: null, builtIn: true, canGive: true },
        { key: "r_pastry1", name: "Pastry", builtIn: false, canGive: true },
        { key: "owner", name: null, builtIn: true, canGive: false },
      ],
    };
    const server = fakeServer({
      "GET /kitchen/team": { body: team },
      "GET /kitchen/team/invite-options": { body: { mailOn: false, roles: team.roles, people: [], positions: [], managers: [], me: null } },
      "POST /kitchen/team/invitations": {
        status: 201,
        body: {
          id: "i1",
          email: "a@example.com",
          role: "cook,r_pastry1",
          roles: ["cook", "r_pastry1"],
          expiresAt: Date.now() + 1e8,
          link: "x",
          mail: { status: "off", reason: null, language: null, at: null },
        },
      },
    });
    render(<TeamScreen company="Cafe" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Their email"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Pastry" }));
    fireEvent.click(screen.getByRole("button", { name: "Make an invitation link" }));
    await waitFor(() => expect(server.sent("/kitchen/team/invitations")).toHaveLength(1));
    expect(server.sent("/kitchen/team/invitations")[0]!.body).toEqual({ email: "a@example.com", roles: ["cook", "r_pastry1"] });
  });
});

describe("a RentOut install", () => {
  const rentalAnswer = {
    ...answer,
    roles: [
      role("owner", { locked: true, switches: ALL, taskLevel: "owner" }),
      role("manager"),
      role("chef"),
      role("cook"),
      role("kitchen_help"),
      role("front_of_house"),
      role("rental_staff"),
      role("viewer"),
    ],
    presets: [
      ...presets,
      { key: "chef", whole: true, on: [], off: [] },
      { key: "manager", whole: true, on: [], off: [] },
      { key: "rental_staff", whole: true, on: ["rental.read"], off: [] },
      { key: "handle_rentals", whole: false, on: ["rental.read", "rental.write"], off: [] },
    ],
  };
  const names = () => screen.getAllByRole("option").map((o) => o.textContent);

  it("leaves out the food roles and presets, keeps Manager and adds Rental staff", async () => {
    fakeServer({
      "GET /kitchen/roles": { body: rentalAnswer },
      "GET /kitchen/apps": { body: { kitchen: false, shifts: false, rental: true } },
    });
    render(<RolesScreen company="RentCo" go={() => {}} canWrite />);
    await waitFor(() => expect(names()).not.toContain("Cook"));
    expect(names()).toEqual(expect.arrayContaining(["Manager", "Rental staff", "Viewer"]));
    for (const food of ["Chef", "Cook", "Kitchen help", "Front of house"]) expect(names()).not.toContain(food);
  });

  it("still lists a food role someone holds", async () => {
    const held = { ...rentalAnswer, roles: rentalAnswer.roles.map((r) => (r.key === "cook" ? { ...r, holders: 1 } : r)) };
    fakeServer({ "GET /kitchen/roles": { body: held }, "GET /kitchen/apps": { body: { kitchen: false, shifts: false, rental: true } } });
    render(<RolesScreen company="RentCo" go={() => {}} canWrite />);
    await waitFor(() => expect(names()).toContain("Rental staff"));
    expect(names()).toContain("Cook");
    expect(names()).not.toContain("Chef");
  });

  it("shows Foodcost as before: the food roles stay and Rental staff is not offered", async () => {
    fakeServer({
      "GET /kitchen/roles": { body: rentalAnswer },
      "GET /kitchen/apps": { body: { kitchen: true, shifts: true, rental: false } },
    });
    render(<RolesScreen company="Cafe" go={() => {}} canWrite />);
    await waitFor(() => expect(names()).toContain("Cook"));
    expect(names()).not.toContain("Rental staff");
    expect(names()).toContain("Chef");
  });
});
