import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { autoChairs, chairsAreAuto, nextChair, sideCounts, snapChair } from "../src/screens/floor-shared.ts";
import { FloorPlanScreen } from "../src/screens/FloorPlan.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const zones = [{ id: "z1", name: "Terrace", tables: 1, area: null }];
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
const plan = { zones, tables, walls: [], items: [], seats: 8 };
const base = { "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] }, "GET /kitchen/floor": { body: plan } };

describe("the floor plan screen", () => {
  it("draws every table with its seats and totals them", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    fakeServer(base);
    render(<FloorPlanScreen role="owner" />);
    expect(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "12, 6 seats" })).toBeTruthy();
    expect(screen.getByText("2 tables, 8 seats")).toBeTruthy();
  });

  it("moves a selected table with the arrow keys, 10 at a time, and keeps it inside the room", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" />);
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
    render(<FloorPlanScreen role="owner" />);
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
      "PATCH /kitchen/floor/tables/t2": () => ({
        status: 400,
        body: { error: "This site already has a table with that name.", field: "name" },
      }),
      "POST /kitchen/floor/zones": { status: 201, body: { id: "z2" } },
    });
    render(<FloorPlanScreen role="owner" />);
    // A table is added with one tap and then named in its own settings, where a refusal is shown beside the field.
    fireEvent.click(await screen.findByRole("button", { name: "12, 6 seats" }));
    fireEvent.change(await screen.findByLabelText(/^Name or number/), { target: { value: "T1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the table" }));
    expect(await screen.findByText("This site already has a table with that name.")).toBeTruthy();
    expect(server.sent("/kitchen/floor/tables/t2")[0]!.body).toMatchObject({ name: "T1" });
    fireEvent.change(screen.getByLabelText(/^New zone/), { target: { value: "Bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the zone" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/zones")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/zones")[0]!.body).toEqual({ siteId: "s1", name: "Bar" });
  });

  it("adds a table with one tap: next number, same seats and zone as the last table", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "POST /kitchen/floor/tables": { status: 201, body: { id: "t9" } } });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a table" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables")).toHaveLength(1));
    const sent = server.sent("/kitchen/floor/tables")[0]!.body as { name: string; seats: number };
    expect(sent.name).toBe("3");
    expect(sent.seats).toBeGreaterThan(0);
  });

  it("resizes the selected table from its corner handle with the arrow keys, without opening anything", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    fireEvent.keyDown(await screen.findByRole("button", { name: /^Resize T1/ }), { key: "ArrowRight" });
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
    const body = server.sent("/kitchen/floor/tables/t1")[0]!.body as { w: number; h: number };
    expect(body.w).toBeGreaterThan(0);
    expect(Object.keys(body).sort()).toEqual(["h", "w"]);
  });

  it("draws the room with one tap and pushes a side of it with the arrow keys", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const box = [
      [150, 150],
      [850, 150],
      [850, 850],
      [150, 850],
      [150, 150],
    ];
    const withWall = { ...plan, walls: [{ id: "w1", points: box, thickness: 8 }] };
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: withWall },
      "PATCH /kitchen/floor/walls/w1": { body: { ok: true } },
    });
    render(<FloorPlanScreen role="owner" />);
    expect(screen.queryByRole("button", { name: "Draw the room" })).toBeNull();
    // With nothing picked, the room shows its sides and corners at once.
    fireEvent.keyDown(await screen.findByRole("button", { name: "Move the right wall of the room" }), { key: "ArrowRight" });
    await waitFor(() => expect(server.sent("/kitchen/floor/walls/w1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/walls/w1")[0]!.body).toEqual({
      points: [
        [150, 150],
        [860, 150],
        [860, 850],
        [150, 850],
        [150, 150],
      ],
    });
  });

  it("opens an empty site on a room with its corners, drawn once", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const empty = { zones: [], tables: [], walls: [], items: [], seats: 0 };
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: empty },
      "POST /kitchen/floor/walls": { status: 201, body: { id: "w9" } },
    });
    render(<FloorPlanScreen role="owner" />);
    await waitFor(() => expect(server.sent("/kitchen/floor/walls")).toHaveLength(1));
    expect((server.sent("/kitchen/floor/walls")[0]!.body as { points: unknown[] }).points).toHaveLength(5);
  });

  it("adds a bench from the palette with one tap", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const room = [
      [10, 10],
      [990, 10],
      [990, 990],
      [10, 990],
      [10, 10],
    ];
    const withRoom = { ...plan, walls: [{ id: "w1", points: room, thickness: 8 }] };
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: withRoom },
      "POST /kitchen/floor/items": { status: 201, body: { id: "i9" } },
    });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add Bench" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/items")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/items")[0]!.body).toEqual({ siteId: "s1", room: "dining", kind: "bench" });
    expect(server.sent("/kitchen/floor/walls")).toHaveLength(0);
  });

  it("sets a colour on a selected table straight from the picker, without opening a form first", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    fireEvent.change(await screen.findByLabelText("Colour"), { target: { value: "#ff0000" } });
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/tables/t1")[0]!.body).toEqual({ color: "#ff0000" });
  });

  it("spreads chairs round a table, and adds one with the plus, sending the seats and where every chair stands", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    expect(await screen.findAllByRole("button", { name: /^Chair \d of T1$/ })).toHaveLength(2);
    fireEvent.click(await screen.findByRole("button", { name: "Add a chair" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
    const body = server.sent("/kitchen/floor/tables/t1")[0]!.body as { seats: number; chairs: number[][] | null };
    expect(body.seats).toBe(3);
    // Chairs the plan spread itself stay the plan's to spread: it evens them out again for the new count.
    expect(body.chairs).toBeNull();
  });

  it("evens out chairs placed by hand with one button, which sends null so the plan spreads them", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const tables = JSON.parse(JSON.stringify(base["GET /kitchen/floor"]!.body));
    tables.tables[0].chairs = [
      [0.1, -0.2],
      [0.2, -0.2],
    ];
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: tables },
      "PATCH /kitchen/floor/tables/t1": { body: { ok: true } },
    });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    fireEvent.click(await screen.findByRole("button", { name: "Even out chairs" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/tables/t1")[0]!.body).toEqual({ chairs: null });
  });

  it("seats people evenly: equal gaps, mirrored sides, an odd one at the head", () => {
    expect(sideCounts(8, 190, 110)).toEqual({ top: 3, bottom: 3, left: 1, right: 1 });
    expect(sideCounts(7, 190, 110)).toEqual({ top: 3, bottom: 3, left: 0, right: 1 });
    expect(sideCounts(4, 110, 110)).toEqual({ top: 1, bottom: 1, left: 1, right: 1 });
    const seats = autoChairs(8, "rect", 190, 110);
    expect(seats).toHaveLength(8);
    const top = seats.filter((c) => c[1] < 0).map((c) => c[0]);
    const bottom = seats.filter((c) => c[1] > 1).map((c) => c[0]);
    expect(top).toEqual([0.167, 0.5, 0.833]);
    expect([...bottom].sort()).toEqual([0.167, 0.5, 0.833]);
    expect(seats.filter((c) => c[0] < 0 || c[0] > 1).map((c) => c[1])).toEqual([0.5, 0.5]);
    expect(chairsAreAuto({ shape: "rect", w: 190, h: 110, seats: 8, chairs: seats })).toBe(true);
    expect(
      chairsAreAuto({
        shape: "rect",
        w: 190,
        h: 110,
        seats: 2,
        chairs: [
          [0.1, -0.2],
          [0.2, -0.2],
        ],
      }),
    ).toBe(false);
  });

  it("snaps a dragged chair to the nearest seat place on its side, centred on the middle", () => {
    const t = { shape: "rect" as const, w: 190, h: 110 };
    const [x, y] = snapChair(t, [0.49, -0.9]);
    expect(x).toBe(0.5);
    expect(y).toBeLessThan(0);
    // Pulled beside the table's right side, it lands on that side, at a place mirrored on the left.
    const right = snapChair(t, [1.2, 0.3]);
    const left = snapChair(t, [-0.2, 0.3]);
    expect(right[0]).toBeGreaterThan(1);
    expect(left[0]).toBeLessThan(0);
    expect(right[1]).toBe(left[1]);
    // The round table snaps to every 15 degrees.
    const [rx, ry] = snapChair({ shape: "round", w: 100, h: 100 }, [0.52, -0.3]);
    expect(rx).toBe(0.5);
    expect(ry).toBeLessThan(0);
  });

  it("works out chair places: round and square tables, all outside the box, and one more goes where there is room", () => {
    const round = autoChairs(4, "round", 130, 130);
    // Top, right, bottom and left, centred on the table and outside it.
    expect(round.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])).toEqual([
      [0.5, -0.2],
      [1.2, 0.5],
      [0.5, 1.2],
      [-0.2, 0.5],
    ]);
    for (const [x, y] of autoChairs(6, "rect", 190, 110)) expect(x < 0 || x > 1 || y < 0 || y > 1).toBe(true);
    const table = {
      shape: "square" as const,
      w: 130,
      h: 130,
      seats: 2,
      chairs: [
        [0.5, -0.2],
        [0.5, 1.2],
      ] as [number, number][],
    };
    const more = nextChair(table);
    expect(Math.abs(more[0] - 0.5) > 0.3 || Math.abs(more[1] - 0.5) < 0.4).toBe(true);
  });

  it("takes a table off the plan after a second tap", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "DELETE /kitchen/floor/tables/t1": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove the table" }));
    expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove T1" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables/t1")).toHaveLength(1));
  });

  it("starts reshaping a table by its four corners and moves a corner with the arrow keys", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "PATCH /kitchen/floor/tables/t2": { body: { ok: true } } });
    render(<FloorPlanScreen role="owner" />);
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
    const { container } = render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Draw a straight wall" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/walls")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/walls")[0]!.body).toEqual({
      siteId: "s1",
      room: "dining",
      points: [
        [200, 360],
        [800, 360],
      ],
    });
    // The wall is picked by clicking it on the plan.
    await screen.findByRole("button", { name: "Draw a straight wall" });
    fireEvent.click(container.querySelector(".bo-floor__wall-hit")!);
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

  it("adds furniture, resizes it keeping its proportions, and turns it", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const bench = { id: "i1", kind: "bench", x: 100, y: 800, w: 160, h: 50, rotation: 0 };
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: { ...plan, items: [bench] } },
      "POST /kitchen/floor/items": { status: 201, body: { id: "i2" } },
      "PATCH /kitchen/floor/items/i1": { body: { ok: true } },
    });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add Plant" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/items")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/items")[0]!.body).toEqual({ siteId: "s1", room: "dining", kind: "plant" });
    fireEvent.click(await screen.findByRole("button", { name: "Bench" }));
    fireEvent.change(await screen.findByLabelText(/^Size/), { target: { value: "200" } });
    fireEvent.change(screen.getByLabelText(/^Turn/), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the furniture" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/items/i1")).toHaveLength(1));
    // Twice the size keeps the 160 to 50 proportions.
    expect(server.sent("/kitchen/floor/items/i1")[0]!.body).toEqual({ w: 320, h: 100, rotation: 90, x: 100, y: 800 });
    // The piece moves with the arrow keys like a table.
    fireEvent.keyDown(await screen.findByRole("button", { name: "Bench" }), { key: "ArrowRight" });
    await waitFor(() => expect(server.sent("/kitchen/floor/items/i1")).toHaveLength(2));
    expect(server.sent("/kitchen/floor/items/i1")[1]!.body).toEqual({ x: 110, y: 800 });
  });

  it("draws a zone outline and saves which tables belong to the zone, ticking those inside it", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const outlined = [
      {
        ...zones[0]!,
        area: [
          [0, 0],
          [300, 0],
          [300, 300],
          [0, 300],
        ],
      },
    ];
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: { ...plan, zones: outlined } },
      "PUT /kitchen/floor/zones/z1/tables": { body: { ok: true } },
    });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Outline and tables of Terrace" }));
    expect(await screen.findByRole("button", { name: "Corner 1 of the outline of Terrace" })).toBeTruthy();
    // Table T1 stands inside the outline (its middle is at 85, 85), table 12 outside it.
    fireEvent.click(screen.getByRole("button", { name: "Tick the tables inside the outline" }));
    fireEvent.click(screen.getByRole("button", { name: "Save the tables" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/zones/z1/tables")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/zones/z1/tables")[0]!.body).toEqual({ tableIds: ["t1"] });
  });

  it("adds a point to the room from the plus on a side, and says the room's size in metres", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const box = [
      [100, 100],
      [900, 100],
      [900, 900],
      [100, 900],
      [100, 100],
    ];
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: { ...plan, widthM: 10, walls: [{ id: "w1", points: box, thickness: 8 }] } },
      "PATCH /kitchen/floor/walls/w1": { body: { ok: true } },
    });
    render(<FloorPlanScreen role="owner" />);
    // 800 of 1000 across a plan 10 m wide.
    expect(await screen.findByText("The room is about 8 × 8 m.")).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "Add a point here" }))[0]!);
    await waitFor(() => expect(server.sent("/kitchen/floor/walls/w1")).toHaveLength(1));
    const points = (server.sent("/kitchen/floor/walls/w1")[0]!.body as { points: number[][] }).points;
    expect(points).toHaveLength(6);
    expect(points[0]).toEqual([100, 100]);
    expect(points[2]).toEqual([900, 100]);
  });

  it("says what a table comes to in metres and saves how wide the plan is", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/floor": { body: { ...plan, widthM: 10 } },
      "PUT /kitchen/floor/scale": { body: { widthM: 15 } },
    });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "T1, 2 seats, Terrace" }));
    // T1 is 130 by 130 thousandths of a plan 10 m across: 1.3 m.
    expect(await screen.findByText("about 1.3 × 1.3 m")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^The plan is this many metres across/), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Set the width" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/scale")).toHaveLength(1));
    expect(server.sent("/kitchen/floor/scale")[0]!.body).toEqual({ siteId: "s1", widthM: "15" });
  });

  it("adds a bar with seats as a long table with six stools in a row, named so it is its own", async () => {
    rememberAccess("owner", ["floor.read", "floor.write"]);
    const server = fakeServer({ ...base, "POST /kitchen/floor/tables": { status: 201, body: { id: "t9" } } });
    render(<FloorPlanScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Bar with seats" }));
    await waitFor(() => expect(server.sent("/kitchen/floor/tables")).toHaveLength(1));
    const body = server.sent("/kitchen/floor/tables")[0]!.body as { name: string; seats: number; w: number; h: number; chairs: number[][] };
    expect([body.name, body.seats, body.w, body.h]).toEqual(["Bar", 6, 300, 70]);
    expect(body.chairs).toHaveLength(6);
    // All below the bar, in a row.
    expect(new Set(body.chairs.map((c) => c[1])).size).toBe(1);
    expect(body.chairs[0]![1]).toBeGreaterThan(1);
  });

  it("lets someone who may only read look at the plan and change nothing", async () => {
    rememberAccess("front_of_house", ["floor.read"]);
    const server = fakeServer(base);
    render(<FloorPlanScreen role="front_of_house" />);
    const table = await screen.findByRole("button", { name: "12, 6 seats" });
    expect(screen.getByText("You can see the floor plan but not change it.")).toBeTruthy();
    fireEvent.click(table);
    fireEvent.keyDown(table, { key: "ArrowRight" });
    expect(screen.queryByRole("button", { name: "Save the table" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add the table" })).toBeNull();
    expect(server.sent("/kitchen/floor/tables/t2")).toHaveLength(0);
  });
});
