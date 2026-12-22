import { describe, expect, it } from "vitest";
import { settleOnWall, snapPoint } from "../src/screens/snap.ts";

const door = { w: 100, h: 20, rotation: 0 };
// A box room: top wall at y 200, right wall at x 800, and a slanted wall from (800, 800) to (500, 1000).
const walls = [
  {
    points: [
      [200, 200],
      [800, 200],
      [800, 800],
      [500, 1000],
    ] as [number, number][],
  },
];

describe("a door put down near a wall", () => {
  it("settles on a flat wall: its middle on the wall, lying along it", () => {
    // Put down with its middle at (400, 225), 25 off the top wall.
    expect(settleOnWall(door, 350, 215, walls)).toEqual({ x: 350, y: 190, rotation: 0 });
  });

  it("turns to stand along an upright wall", () => {
    // Middle at (770, 500): 30 left of the right wall.
    expect(settleOnWall(door, 720, 490, walls)).toEqual({ x: 750, y: 490, rotation: 90 });
  });

  it("follows a slanted wall", () => {
    // Middle on the wall from (800,800) to (500,1000) is at (650, 900); put it 10 off. The wall runs 146.3 degrees.
    const out = settleOnWall({ w: 100, h: 20, rotation: 0 }, 600, 892, walls);
    expect(out.rotation).toBe(146);
  });

  it("stays where it was put when no wall is near, keeping its turn", () => {
    expect(settleOnWall({ ...door, rotation: 45 }, 400, 500, walls)).toEqual({ x: 400, y: 500, rotation: 45 });
  });

  it("stays inside the room next to a wall at the edge", () => {
    const edge = [
      {
        points: [
          [0, 5],
          [1000, 5],
        ] as [number, number][],
      },
    ];
    expect(settleOnWall({ w: 100, h: 20, rotation: 0 }, 10, 0, edge)).toEqual({ x: 10, y: 0, rotation: 0 });
  });
});

describe("snapPoint", () => {
  const room: [number, number][] = [
    [100, 100],
    [900, 100],
    [900, 900],
    [100, 900],
  ];
  it("settles on the line of another point in each direction by itself", () => {
    expect(snapPoint([890, 500], room, [500, 500])).toEqual([900, 500]);
    expect(snapPoint([505, 108], room, [500, 500])).toEqual([505, 100]);
    expect(snapPoint([893, 906], room, [500, 500])).toEqual([900, 900]);
  });
  it("leaves a point alone that is not close, and ignores the place the dragged point started from", () => {
    expect(snapPoint([700, 500], room, [500, 500])).toEqual([700, 500]);
    // Picked up at (900, 900), a corner does not hold the point to its own old place.
    expect(snapPoint([890, 890], [[900, 900]], [900, 900])).toEqual([890, 890]);
  });
});
