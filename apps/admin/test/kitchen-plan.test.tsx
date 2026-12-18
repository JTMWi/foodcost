import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { KitchenPlanScreen } from "../src/screens/KitchenPlan.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const plan = {
  walls: [],
  items: [{ id: "i1", kind: "fridge", x: 600, y: 100, w: 80, h: 80, rotation: 0 }],
  marks: [
    { id: "m1", kind: "station", stationId: "st1", locationId: null, name: "Grill", x: 100, y: 100, w: 160, h: 90, rotation: 0 },
    { id: "m2", kind: "storage", stationId: null, locationId: "l1", name: "Walk-in", x: 400, y: 100, w: 110, h: 80, rotation: 90 },
  ],
  unplaced: [
    { kind: "station", id: "st2", name: "Cold" },
    { kind: "storage", id: "l2", name: "Dry store" },
  ],
};
const base = { "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] }, "GET /kitchen/floor": { body: plan } };

describe("the kitchen plan screen", () => {
  it("draws stations, storage places and furniture, and counts them", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer(base);
    render(<KitchenPlanScreen role="owner" go={() => {}} />);
    expect(await screen.findByRole("button", { name: "Station Grill" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Storage place Walk-in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fridge" })).toBeTruthy();
    expect(screen.getByText("1 stations and 1 storage places on the plan")).toBeTruthy();
    // It asks for the kitchen's plan, not the dining room's.
    expect(server.calls.find((c) => c.path.startsWith("/kitchen/floor?"))?.path).toContain("room=kitchen");
  });

  it("puts a station that is not on the plan onto it, and moves a mark with the arrow keys", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({
      ...base,
      "POST /kitchen/floor/marks": { status: 201, body: { id: "m3" } },
      "PATCH /kitchen/floor/marks/m1": { body: { ok: true } },
    });
    render(<KitchenPlanScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Station Cold" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/marks")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/marks")[0]!.body).toEqual({ siteId: "s1", stationId: "st2" });
    fireEvent.click(await screen.findByRole("button", { name: "Storage place Dry store" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/marks")).toHaveLength(2));
    expect(server.sent("/kitchen/floor/marks")[1]!.body).toEqual({ siteId: "s1", locationId: "l2" });
    fireEvent.keyDown(await screen.findByRole("button", { name: "Station Grill" }), { key: "ArrowRight" });
    await waitFor(() => expect(server.sent("/kitchen/floor/marks/m1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/marks/m1")[0]!.body).toEqual({ x: 110, y: 100 });
  });

  it("takes a mark off the plan after a second tap", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "DELETE /kitchen/floor/marks/m2": { body: { ok: true } } });
    render(<KitchenPlanScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Storage place Walk-in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Take it off the plan" }));
    expect(server.sent("/kitchen/floor/marks/m2")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, take Walk-in off the plan" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/marks/m2")).toHaveLength(1));
  });

  it("lets someone who may only read look at the plan and change nothing", async () => {
    rememberAccess("viewer", ["floor.read"]);
    const server = fakeServer(base);
    render(<KitchenPlanScreen role="viewer" go={() => {}} />);
    fireEvent.keyDown(await screen.findByRole("button", { name: "Station Grill" }), { key: "ArrowRight" });
    expect(screen.getByText("You can see the kitchen plan but not change it.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Station Cold" }) as HTMLButtonElement).disabled).toBe(true);
    expect(server.sent("/kitchen/floor/marks/m1")).toHaveLength(0);
  });

  it("puts a paired screen on the plan, moves it with the arrow keys and takes it off", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const screens = [
      { id: "sc1", name: "Pass", siteId: "s1", paired: true, config: { spot: { x: 300, y: 300 } } },
      { id: "sc2", name: "Prep", siteId: "s1", paired: true, config: {} },
      { id: "sc3", name: "Other site", siteId: "s2", paired: true, config: {} },
    ];
    const server = fakeServer({
      ...base,
      "GET /kitchen/screens": { body: { screens } },
      "PUT /kitchen/screens/sc1/spot": { body: { ok: true } },
      "PUT /kitchen/screens/sc2/spot": { body: { ok: true } },
    });
    render(<KitchenPlanScreen role="owner" go={() => {}} />);
    fireEvent.keyDown(await screen.findByRole("button", { name: "Screen Pass" }), { key: "ArrowDown" });
    await waitFor(() => expect(server.sent("/kitchen/screens/sc1/spot")).toHaveLength(1));
    expect(server.sent("/kitchen/screens/sc1/spot")[0]!.body).toEqual({ x: 300, y: 310 });
    expect(screen.queryByRole("button", { name: "Screen Other site" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Screen Prep" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/sc2/spot")).toHaveLength(1));
    expect(server.sent("/kitchen/screens/sc2/spot")[0]!.body).toEqual({ x: 475, y: 475 });
  });

  it("reshapes the room by its corner points, and a door put down near a wall settles on it", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const walled = {
      ...plan,
      walls: [
        {
          id: "w1",
          thickness: 12,
          points: [
            [200, 200],
            [800, 200],
            [800, 800],
          ],
        },
      ],
      items: [{ id: "d1", kind: "door", x: 450, y: 215, w: 100, h: 20, rotation: 0 }],
    };
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/floor": { body: walled },
      "PATCH /kitchen/floor/walls/w1": { body: { ok: true } },
      "PATCH /kitchen/floor/items/d1": { body: { ok: true } },
    });
    render(<KitchenPlanScreen role="owner" go={() => {}} />);
    // No corner points until a wall is picked.
    expect(screen.queryByRole("button", { name: "Point 1 of the wall" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Wall 1" }));
    fireEvent.keyDown(await screen.findByRole("button", { name: "Point 3 of the wall" }), { key: "ArrowLeft", shiftKey: true });
    await waitFor(() => expect(server.sent("/kitchen/floor/walls/w1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/walls/w1")[0]!.body).toEqual({
      points: [
        [200, 200],
        [800, 200],
        [750, 800],
      ],
    });
    // The door's middle is at (500, 225), 25 off the top wall: one step down puts it 35 off, still within reach, so it settles at y 200.
    fireEvent.keyDown(await screen.findByRole("button", { name: "Door" }), { key: "ArrowDown" });
    await waitFor(() => expect(server.sent("/kitchen/floor/items/d1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/items/d1")[0]!.body).toEqual({ x: 450, y: 190, rotation: 0 });
  });

  it("shows no corner points to someone who may only read", async () => {
    rememberAccess("viewer", ["floor.read"]);
    fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/floor": {
        body: {
          ...plan,
          walls: [
            {
              id: "w1",
              thickness: 12,
              points: [
                [200, 200],
                [800, 200],
              ],
            },
          ],
        },
      },
    });
    render(<KitchenPlanScreen role="viewer" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Wall 1" }));
    expect(screen.queryByRole("button", { name: "Point 1 of the wall" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Draw from photos" })).toBeNull();
  });
});
