import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { FloorPlanScreen } from "../src/screens/FloorPlan.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const zones = [{ id: "z1", name: "Terrace", tables: 1 }];
const tables = [
  {
    id: "t1",
    zoneId: "z1",
    name: "T1",
    seats: 2,
    minParty: null,
    shape: "round",
    x: 20,
    y: 20,
    w: 130,
    h: 130,
    combinable: true,
    points: null,
  },
  {
    id: "t2",
    zoneId: null,
    name: "12",
    seats: 6,
    minParty: 4,
    shape: "rect",
    x: 320,
    y: 20,
    w: 190,
    h: 110,
    combinable: false,
    points: null,
  },
];
const plan = { zones, tables, walls: [], seats: 8 };
const base = { "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] }, "GET /kitchen/floor": { body: plan } };

describe("the floor plan screen", () => {
  it("draws every table with its seats and totals them", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    fakeServer(base);
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    expect(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "12, 6 seats" })).toBeTruthy();
    expect(screen.getByText("2 tables, 8 seats")).toBeTruthy();
  });

  it("moves a selected table with the arrow keys, 10 at a time, and keeps it inside the room", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    // The plan is drawn again after each change, so the table is found again each time.
    const table = () => screen.findByRole("button", { name: "T1, 2 seats, Terrace" });
    fireEvent.keyDown(await table(), { key: "ArrowRight" });
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/tables/t1")[0]!.body).toEqual({ x: 30, y: 20 });
    fireEvent.keyDown(await table(), { key: "ArrowUp", shiftKey: true });
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(2));
    // 20 up by 50 stops at the wall of the room.
    expect(server.sent("/kitchen/floor/tables/t1")[1]!.body).toEqual({ x: 20, y: 0 });
  });

  it("changes a selected table's seats, width and joining and sends the whole of it", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t2": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "12, 6 seats" }));
    expect(await screen.findByRole("heading", { name: "Table 12" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Seats", { selector: "form.bo-screen input" }), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText(/^Width/), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText(/^Height/), { target: { value: "13" } });
    fireEvent.change(screen.getByLabelText("Can be joined to other tables"), { target: { value: "yes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the table" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t2")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/tables/t2")[0]!.body).toEqual({
      name: "12",
      seats: 8,
      minParty: 4,
      zoneId: null,
      shape: "rect",
      w: 250,
      h: 130,
      x: 320,
      y: 20,
      combinable: true,
    });
  });

  it("adds a table and a zone, and says what the server refused", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({
      ...base,
      "POST /kitchen/floor/tables": () => ({
        status: 400,
        body: { error: "This site already has a table with that name.", field: "name" },
      }),
      "POST /kitchen/floor/zones": { status: 201, body: { id: "z2" } },
    });
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/^Name or number/), { target: { value: "T1" } });
    fireEvent.change(screen.getByLabelText("Seats"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the table" }));
    expect(await screen.findByText("This site already has a table with that name.")).toBeTruthy();
    expect(server.sent("/kitchen/floor/tables")[0]!.body).toEqual({ siteId: "s1", name: "T1", seats: 4 });
    fireEvent.change(screen.getByLabelText(/^New zone/), { target: { value: "Bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the zone" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/zones")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/zones")[0]!.body).toEqual({ siteId: "s1", name: "Bar" });
  });

  it("takes a table off the plan after a second tap", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "DELETE /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove the table" }));
    expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove T1" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
  });

  it("starts reshaping a table by its four corners and moves a corner with the arrow keys", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t2": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "12, 6 seats" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reshape by its corners" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t2")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/tables/t2")[0]!.body).toEqual({
      points: [
        [320, 20],
        [510, 20],
        [510, 130],
        [320, 130],
      ],
    });
    // A round table has no corners to offer.
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    expect(screen.queryByRole("button", { name: "Reshape by its corners" })).toBeNull();
  });

  it("draws walls, adds one, and bends it with another point", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const withWall = {
      ...plan,
      walls: [
        {
          id: "w1",
          thickness: 12,
          points: [
            [200, 300],
            [800, 300],
          ],
        },
      ],
    };
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: withWall },
      "POST /kitchen/floor/walls": { status: 201, body: { id: "w2" } },
      "PATCH /kitchen/floor/walls/w1": { body: { ok: true } },
    });
    render(<FloorPlanScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a wall" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/walls")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/walls")[0]!.body).toEqual({
      siteId: "s1",
      points: [
        [200, 360],
        [800, 360],
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Wall 1" }));
    fireEvent.keyDown(await screen.findByRole("button", { name: "Point 1 of the wall" }), { key: "ArrowDown" });
    await waitFor(() => expect(server.sent("/kitchen/floor/walls/w1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/walls/w1")[0]!.body).toEqual({
      points: [
        [200, 310],
        [800, 300],
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add a point" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/walls/w1")).toHaveLength(2));
    expect(server.sent("/kitchen/floor/walls/w1")[1]!.body).toEqual({
      points: [
        [200, 300],
        [500, 300],
        [800, 300],
      ],
    });
  });

  it("lets someone who may only read look at the plan and change nothing", async () => {
    rememberAccess("front_of_house", ["floor.read"]);
    const server = fakeServer(base);
    render(<FloorPlanScreen role="front_of_house" go={() => {}} />);
    const table = await screen.findByRole("button", { name: "12, 6 seats" });
    expect(screen.getByText("You can see the floor plan but not change it.")).toBeTruthy();
    fireEvent.click(table);
    fireEvent.keyDown(table, { key: "ArrowRight" });
    expect(screen.queryByRole("button", { name: "Save the table" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add the table" })).toBeNull();
    expect(server.sent("/kitchen/floor/tables/t2")).toHaveLength(0);
  });
});
