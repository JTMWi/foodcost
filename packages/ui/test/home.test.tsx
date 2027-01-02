import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  arrangedOrder,
  dropPlace,
  HOME_DEFAULT,
  placeBlock,
  shownOrder,
  type HomeData,
  type HomeLayout,
  type KitchenData,
  type PlannerData,
} from "../src/index";
import { availableBlocks, drawnBlocks, HomeBlocks, type HomeLinks } from "../src/home";

/* Home's blocks: which ones there are for an answer, and the order they are drawn in. */
/** The words of the page, one line per piece of text. */
const words = (layout?: HomeLayout, who: HomeData = personal) =>
  renderToStaticMarkup(<HomeBlocks sources={{ personal: who, planner, kitchen }} links={links} layout={layout ?? null} />)
    .replace(/<[^>]+>/g, "\n")
    .replace(/\n+/g, "\n");

const links: HomeLinks = {
  shifts: "#my",
  tasks: "#tasks",
  clock: "#clock",
  asks: "#asks",
  checks: "#checks",
  stock: "#stock",
  orders: "#orders",
  sold: "#sold",
  suppliers: "#suppliers",
  quotes: "#quotes",
  temperatures: "#temperatures",
};
const personal: HomeData = {
  me: { id: "p1", name: "Ann" },
  next: null,
  clock: { status: "out", since: null, todayMin: 0 },
  week: { from: "2026-12-14", to: "2026-12-20", workedMin: 450, unapprovedMin: 0, plannedMin: 0 },
  month: { workedMin: 1875, unapprovedMin: 0 },
  year: { year: 2026, workedMin: 7200, unapprovedMin: 0 },
  tasks: { open: 2 },
  student: { year: 2026, limit: 650, clockedHours: 100, elsewhereHours: 20, plannedHours: 0, warn: false, over: false },
  extra: { year: 2026, days: 3, limit: 50 },
};
const planner: PlannerData = {
  board: { in: 2, break: 1, waiting: 0, late: 0, missed: 0, stillIn: 1 },
  asks: { timeOff: 1, swaps: 0, shiftRequests: 2 },
  reminders: { dimona: 1, flexiOk: 0, expiring: 0, blocked: 0 },
};
const kitchen: KitchenData = {
  low: { count: 2, names: ["Butter", "Flour"] },
  orders: { waiting: 1, drafts: 0 },
  sold: { entries: 3, dishes: 5 },
  suppliers: { raised: 1, names: ["Dairy Co"] },
  quotes: { waiting: 2, accepted: 1, soon: 1 },
  temperatures: { due: 2, open: 1 },
  may: { sold: true, suppliers: true, quotes: true, temperatures: true },
};

/** The label each block starts with, to read the order off the page. */
const FIRST_WORDS: Record<(typeof HOME_DEFAULT)[number], RegExp> = {
  "next-shift": /^Next shift/,
  clock: /^Clock/,
  hours: /^7 h 30 min/,
  student: /^Student hours/,
  "extra-days": /^Days as an extra/,
  tasks: /^2 tasks still open/,
  "who-is-in": /^In right now/,
  answers: /^3 answers wait for you/,
  due: /^1 thing is due soon/,
  "low-stock": /^2 items are running low/,
  orders: /^1 order is on its way/,
  sold: /^5 dishes sold today/,
  "supplier-prices": /^1 supplier raised prices/,
  quotes: /^2 quotes wait for an answer/,
  temperatures: /^1 temperature was outside its limits and is not closed/,
};
const placeOf = (text: string, re: RegExp) => text.search(new RegExp(re.source.replace(/^\^/, "\n"), re.flags));

describe("Home's blocks", () => {
  it("draws every block there is an answer for, in the standard order", () => {
    const text = words();
    expect(Object.keys(drawnBlocks({ personal, planner, kitchen }, links)).sort()).toEqual([...HOME_DEFAULT].sort());
    const places = HOME_DEFAULT.map((id) => placeOf(text, FIRST_WORDS[id]));
    expect(places.every((p) => p >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("draws a person's own order first and leaves out what they hid", () => {
    const text = words({ order: ["low-stock", "clock", "next-shift"], hidden: ["hours", "sold"] });
    expect(text.indexOf("Butter")).toBeLessThan(text.indexOf("Not clocked in"));
    expect(text.indexOf("Not clocked in")).toBeLessThan(text.indexOf("Next shift"));
    expect(text).not.toContain("31 h 15 min");
    expect(text).not.toContain("dishes sold today");
    // A block they never placed is still there.
    expect(text).toContain("1 supplier raised prices");
  });

  it("says a student is near or over the limit even when the block is hidden", () => {
    const near = { ...personal, student: { ...personal.student!, warn: true } };
    const hidden = words({ order: [], hidden: ["student"] }, near);
    expect(hidden).not.toContain("Student hours in 2026");
    expect(hidden).toContain("close to the limit");
    expect(words({ order: [], hidden: ["student"] })).not.toContain("close to the limit");
  });

  it("leaves out a block with nothing to show, and the personal ones for a login with no staff record", () => {
    const quiet = drawnBlocks(
      {
        personal: { ...personal, student: null, extra: null, tasks: { open: 0 } },
        planner: { board: { in: 0, break: 0, waiting: 0, late: 0, missed: 0, stillIn: 0 }, asks: null, reminders: null },
        kitchen: { low: { count: 0, names: [] }, orders: null, sold: null },
      },
      links,
    );
    expect(Object.keys(quiet).sort()).toEqual(["clock", "hours", "next-shift"]);
    expect(Object.keys(drawnBlocks({ personal: { ...personal, me: null }, kitchen }, links)).sort()).toEqual([
      "low-stock",
      "orders",
      "quotes",
      "sold",
      "supplier-prices",
      "temperatures",
    ]);
  });
});

describe("a person's order of the blocks", () => {
  const standard = ["a", "b", "c", "d", "e"] as unknown as typeof HOME_DEFAULT;
  const order = (o: string[], hidden: string[] = []) => ({ order: o, hidden }) as unknown as HomeLayout;

  it("is the standard order while nobody chose", () => {
    expect(arrangedOrder(null)).toEqual([...HOME_DEFAULT]);
    expect(arrangedOrder(order([]), standard)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("puts a block the order does not name after the one before it in the standard order", () => {
    // e, a and c were placed; b follows a, d follows c.
    expect(arrangedOrder(order(["e", "a", "c"]), standard)).toEqual(["e", "a", "b", "c", "d"]);
    // The first standard block, never placed, goes to the top.
    expect(arrangedOrder(order(["c", "b"]), standard)).toEqual(["a", "c", "d", "e", "b"]);
  });

  it("drops a block that no longer exists and one named twice", () => {
    expect(arrangedOrder(order(["z", "b", "b", "a"]), standard)).toEqual(["b", "c", "d", "e", "a"]);
  });

  it("shows the order without the hidden blocks, and a hidden list never hides a block it does not name", () => {
    expect(shownOrder(order(["e", "a"], ["a", "c"]), standard)).toEqual(["e", "b", "d"]);
  });
});

describe("moving a block while arranging", () => {
  type Ids = Parameters<typeof placeBlock>[0];
  const order = ["a", "x", "b", "c", "y", "d"] as unknown as Ids;
  const listed = ["a", "b", "c", "d"] as unknown as Ids;
  const place = (id: string, to: number) => placeBlock(order, id as Ids[number], to, listed);

  it("moves among the listed blocks and leaves the others where they were", () => {
    // d to the top of the four listed: x and y keep the second and fifth place.
    expect(place("d", 0)).toEqual(["d", "x", "a", "b", "y", "c"]);
    expect(place("a", 1)).toEqual(["b", "x", "a", "c", "y", "d"]);
    expect(place("b", 3)).toEqual(["a", "x", "c", "d", "y", "b"]);
  });

  it("stops at the ends and ignores a block that is not listed", () => {
    expect(place("a", -3)).toEqual([...order]);
    expect(place("a", 99)).toEqual(["b", "x", "c", "d", "y", "a"]);
    expect(place("x", 0)).toEqual([...order]);
  });
});

describe("the blocks a person can arrange", () => {
  it("are the ones the answers gave them, also when there is nothing to show now", () => {
    const quiet = {
      personal: { ...personal, student: null, extra: null, tasks: { open: 0 } },
      planner: { board: { in: 0, break: 0, waiting: 0, late: 0, missed: 0, stillIn: 0 }, asks: null, reminders: null },
      kitchen: { low: { count: 0, names: [] }, orders: null, sold: null, may: { sold: true, suppliers: false } },
    };
    expect(availableBlocks(quiet, links)).toEqual(["clock", "next-shift", "tasks", "who-is-in", "low-stock", "sold", "hours"]);
    // No staff record and no kitchen answer: nothing to arrange.
    expect(availableBlocks({ personal: { ...personal, me: null } }, links)).toEqual([]);
    // Without a link to the supplier report (shift planning has none) that block is not offered.
    expect(availableBlocks({ kitchen }, { ...links, suppliers: undefined })).toEqual([
      "low-stock",
      "orders",
      "sold",
      "quotes",
      "temperatures",
    ]);
  });
});

describe("where a dragged block lands", () => {
  // Four rows of 60 px from the top of the page: their middles.
  const middles = [30, 90, 150, 210];

  it("passes a row once the pointer is past its middle", () => {
    // The second row (place 1) dragged down: still second at 140, third from 151, last below 210.
    expect(dropPlace(middles, 1, 140)).toBe(1);
    expect(dropPlace(middles, 1, 151)).toBe(2);
    expect(dropPlace(middles, 1, 400)).toBe(3);
    // And up: first once above the first row's middle.
    expect(dropPlace(middles, 1, 31)).toBe(1);
    expect(dropPlace(middles, 1, 29)).toBe(0);
    expect(dropPlace(middles, 3, -50)).toBe(0);
  });

  it("stays where it is while the pointer is over its own row", () => {
    expect(dropPlace(middles, 2, 150)).toBe(2);
    expect(dropPlace(middles, 0, 30)).toBe(0);
  });
});
