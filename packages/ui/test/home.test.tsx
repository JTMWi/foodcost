import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HOME_DEFAULT, type HomeData, type KitchenData, type PlannerData } from "../src/index";
import { drawnBlocks, HomeBlocks, type HomeLinks } from "../src/home";

/* Home's blocks: which ones there are for an answer, and the order they are drawn in. */
/** The words of the page, one line per piece of text. */
const words = (order?: readonly (typeof HOME_DEFAULT)[number][]) =>
  renderToStaticMarkup(<HomeBlocks sources={{ personal, planner, kitchen }} links={links} {...(order ? { order } : {})} />)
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

  it("draws the blocks in the order it is given", () => {
    const text = words(["low-stock", "clock", "next-shift"]);
    expect(text.indexOf("Butter")).toBeLessThan(text.indexOf("Not clocked in"));
    expect(text.indexOf("Not clocked in")).toBeLessThan(text.indexOf("Next shift"));
    // A block the order does not name is not drawn.
    expect(text).not.toContain("31 h 15 min");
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
      "sold",
      "supplier-prices",
    ]);
  });
});
