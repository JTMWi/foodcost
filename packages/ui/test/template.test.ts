// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  BLOCK_SLOTS,
  BLOCKS,
  GRID_COLUMNS,
  GRID_ROWS,
  GRID_WIDTHS,
  SIDEBAR_FOLD_ATTRIBUTE,
  WIDE_ATTRIBUTE,
  SLOTS,
  TEMPLATE_KINDS,
  TEMPLATE_PAGES,
  applyTemplate,
  hasTemplatePages,
  pageMenus,
  parseTemplate,
  placeFits,
  placeProperties,
  READY_TILL,
  readyTemplate,
  readyTillPlaces,
  standardPlaces,
  standardTemplate,
  standardTillPlaces,
  templateFor,
  templateProblems,
  TILL_MIN,
  TILL_REGIONS,
  withPlaces,
  withRegions,
  type Arrangement,
  type Template,
} from "../src/index";

/* The template file (plan "Framework for making templates", second step): data from fixed lists, checked by rules a screen can show live. */
describe("the template of a kind of screen", () => {
  it("has a standard arrangement per kind that keeps its own rules, and the wait time screen for customers", () => {
    expect(TEMPLATE_KINDS.filter(hasTemplatePages)).toEqual(["backOffice", "staff", "customer", "till"]);
    for (const kind of TEMPLATE_KINDS) {
      const standard = standardTemplate(kind);
      expect(templateProblems(standard)).toEqual([]);
      expect(Object.keys(standard.pages)).toEqual([...TEMPLATE_PAGES[kind]]);
    }
    expect(standardTemplate("backOffice").pages.list?.body).toEqual(["search", "filterRow", "content"]);
    // Every block has somewhere to go, and the page's own content only in the body.
    for (const block of BLOCKS) expect(BLOCK_SLOTS[block].length).toBeGreaterThan(0);
    expect(BLOCK_SLOTS.content).toEqual(["body"]);
    for (const slot of Object.values(BLOCK_SLOTS).flat()) expect(SLOTS).toContain(slot);
  });

  it("names what is wrong with an arrangement, per page", () => {
    const t = standardTemplate("backOffice");
    const broken: Template = {
      ...t,
      pages: {
        ...t.pages,
        list: { filters: ["content"], body: ["search", "search"], sidePanel: ["actionRow"], foot: [], menus: null },
        form: { filters: [], body: [], sidePanel: [], foot: [], menus: null },
      },
    };
    expect(templateProblems(broken)).toEqual([
      { page: "list", problem: "contentOutsideBody", block: "content", slot: "filters" },
      { page: "list", problem: "twice", block: "search", slot: "body" },
      { page: "list", problem: "notAllowed", block: "actionRow", slot: "sidePanel" },
      { page: "form", problem: "noContent" },
    ]);
    expect(
      templateProblems({
        ...t,
        pages: { ...t.pages, detail: { filters: [], body: ["content", "content"], sidePanel: [], foot: [], menus: null } },
      }),
    ).toEqual([{ page: "detail", problem: "contentTwice" }]);
    // A page left out is a page with no content.
    expect(templateProblems({ ...t, pages: { list: t.pages.list! } }).map((p) => p.page)).toEqual(["form", "detail"]);
  });

  it("reads what the server answered, drops what it does not know, and fills in the standard pages", () => {
    expect(parseTemplate(null)).toBeNull();
    expect(parseTemplate({ kind: "other", pages: {} })).toBeNull();
    const read = parseTemplate({
      kind: "staff",
      sidebar: "auto",
      pages: { list: { body: ["content", "carousel", "helpLine"], foot: "no" }, extra: {} },
    });
    expect(read).toEqual({
      kind: "staff",
      sidebar: "auto",
      menus: "locked",
      pages: { list: { filters: [], body: ["content", "helpLine"], sidePanel: [], foot: [], menus: null } },
    });
    const whole = templateFor("staff", read);
    expect(whole.pages.form).toEqual(standardTemplate("staff").pages.form);
    expect(whole.pages.list?.body).toEqual(["content", "helpLine"]);
    expect(whole.sidebar).toBe("auto");
    // A template of another kind, or none, is the standard one.
    expect(templateFor("backOffice", read)).toEqual(standardTemplate("backOffice"));
    expect(templateFor("backOffice", null)).toEqual(standardTemplate("backOffice"));
    // The style sheet (seventh step) travels as text, left out when blank or too long; the whole template keeps it.
    const css = ".fc-header { background: #123456; }";
    expect(parseTemplate({ kind: "staff", pages: {}, css })?.css).toBe(css);
    expect(parseTemplate({ kind: "staff", pages: {}, css: "  " })?.css).toBeUndefined();
    expect(templateFor("staff", parseTemplate({ kind: "staff", pages: {}, css })).css).toBe(css);
    expect("css" in templateFor("staff", read)).toBe(false);
  });

  it("reads where each type of page puts the menus, and answers them only while the template leaves the menus free", () => {
    const standard = standardTemplate("staff");
    const free = parseTemplate({
      ...standard,
      menus: "free",
      pages: { ...standard.pages, list: { ...standard.pages.list, menus: { tabMenu: "row", actionMenu: "bottom", sidebar: "nowhere" } } },
    });
    expect(free?.menus).toBe("free");
    // A place the lists do not know falls back to the standard one; the other pages say nothing (the look's places).
    expect(free?.pages.list?.menus).toEqual({ tabMenu: "row", actionMenu: "bottom", sidebar: "left" });
    expect(pageMenus(free, "list")).toEqual({ tabMenu: "row", actionMenu: "bottom", sidebar: "left" });
    expect(pageMenus(free, "form")).toBeNull();
    // Locked, the same page's places count for nothing, and an unknown lock word is locked.
    expect(pageMenus({ ...free!, menus: "locked" }, "list")).toBeNull();
    expect(parseTemplate({ ...standard, menus: "loose" })?.menus).toBe("locked");
    expect(pageMenus(null, "list")).toBeNull();
    expect(templateProblems(free!)).toEqual([]);
  });

  /* Regions on the coarse grid (fourth step): a place in whole cells per width, no overlap, drawn as custom properties. */
  it("places the regions on the grid of a width, keeps them inside it and apart, and leaves a width alone without places", () => {
    expect(GRID_WIDTHS).toEqual(["phone", "tablet", "desk"]);
    expect(GRID_COLUMNS).toEqual({ phone: 1, tablet: 8, desk: 12 });
    const t = standardTemplate("backOffice");
    const list = t.pages.list!;
    // The standard places of every width pass, and a width without places is not a problem.
    for (const width of GRID_WIDTHS) {
      const placed = withPlaces(list, width, standardPlaces(width));
      expect(templateProblems({ ...t, pages: { ...t.pages, list: placed } })).toEqual([]);
      expect(Object.keys(placed.places!)).toEqual([width]);
      // Taken off again, the field goes with it, so a template nobody dragged compares equal to one that was put back.
      expect(withPlaces(placed, width, null)).toEqual(list);
      expect("places" in withPlaces(placed, width, null)).toBe(false);
    }
    const desk = standardPlaces("desk");
    const broken: Arrangement = withPlaces(list, "desk", {
      ...desk,
      // The foot runs past the last column and lands on the body's row.
      foot: { col: 2, span: 12, row: 2, rows: 1 },
      // The side panel runs past the last row.
      sidePanel: { col: 10, span: 3, row: GRID_ROWS, rows: 2 },
    });
    expect(templateProblems({ ...t, pages: { ...t.pages, list: broken } })).toEqual([
      { page: "list", problem: "placeOutside", slot: "sidePanel", width: "desk" },
      { page: "list", problem: "placeOutside", slot: "foot", width: "desk" },
      { page: "list", problem: "placesOverlap", slot: "body", other: "foot", width: "desk" },
    ]);
    // Half a cell, or a place before the first, is outside too.
    const half = withPlaces(list, "phone", { ...standardPlaces("phone"), foot: { col: 1, span: 1, row: 4.5, rows: 1 } });
    expect(templateProblems({ ...t, pages: { ...t.pages, list: half } }).map((p) => p.problem)).toEqual(["placeOutside"]);
    const zero = withPlaces(list, "tablet", { ...standardPlaces("tablet"), filters: { col: 0, span: 8, row: 1, rows: 1 } });
    expect(templateProblems({ ...t, pages: { ...t.pages, list: zero } }).map((p) => p.problem)).toEqual(["placeOutside"]);
  });

  it("says whether a region may take a place among the others: inside the grid and on nobody's cells", () => {
    const places = standardPlaces("tablet"); // everything under each other, 8 columns
    expect(placeFits("tablet", SLOTS, places, "foot", { col: 1, span: 8, row: 5, rows: 1 })).toEqual({ ok: true });
    expect(placeFits("tablet", SLOTS, places, "foot", { col: 1, span: 8, row: 3, rows: 1 })).toEqual({ ok: false, other: "sidePanel" });
    expect(placeFits("tablet", SLOTS, places, "foot", { col: 2, span: 8, row: 5, rows: 1 })).toEqual({ ok: false, other: null });
    // A region's own cells are no obstacle to itself.
    expect(placeFits("tablet", SLOTS, places, "body", { col: 1, span: 4, row: 2, rows: 1 })).toEqual({ ok: true });
  });

  it("reads the places a server answered, dropping a width that is not whole, and draws them as custom properties", () => {
    const standard = standardTemplate("staff");
    const read = parseTemplate({
      ...standard,
      pages: {
        ...standard.pages,
        list: {
          ...standard.pages.list,
          places: { desk: standardPlaces("desk"), tablet: { ...standardPlaces("tablet"), foot: { col: "1" } }, tv: {} },
        },
      },
    });
    expect(read?.pages.list?.places).toEqual({ desk: standardPlaces("desk") });
    expect("places" in read!.pages.form!).toBe(false);
    // The properties: the grid's columns and rows on the container (the body's rows take the room that is left), the cells on each region.
    const props = placeProperties("desk", {
      ...standardPlaces("desk"),
      body: { col: 1, span: 9, row: 2, rows: 2 },
      foot: { col: 1, span: 12, row: 4, rows: 1 },
    });
    expect(props.container).toEqual({ "--fc-arr-cols": "12", "--fc-arr-tracks": "auto minmax(0, 1fr) minmax(0, 1fr) auto" });
    expect(props.regions.sidePanel).toEqual({ "--fc-arr-col": "10", "--fc-arr-span": "3", "--fc-arr-row": "2", "--fc-arr-rows": "1" });
    expect(props.regions.foot["--fc-arr-row"]).toBe("4");
    expect(placeProperties("phone", standardPlaces("phone")).container).toEqual({
      "--fc-arr-cols": "1",
      "--fc-arr-tracks": "auto minmax(0, 1fr) auto auto",
    });
  });

  it("widens the pages to a tablet's width only while some page has places for one", () => {
    const el = document.createElement("div");
    const t = standardTemplate("backOffice");
    applyTemplate(el, { ...t, pages: { ...t.pages, detail: withPlaces(t.pages.detail!, "tablet", standardPlaces("tablet")) } });
    expect(el.getAttribute(WIDE_ATTRIBUTE)).toBe("tablet");
    applyTemplate(el, { ...t, pages: { ...t.pages, detail: withPlaces(t.pages.detail!, "desk", standardPlaces("desk")) } });
    expect(el.hasAttribute(WIDE_ATTRIBUTE)).toBe(false);
    applyTemplate(el, null);
    expect(el.hasAttribute(WIDE_ATTRIBUTE)).toBe(false);
  });

  it("lays the sidebar's fold on the page as an attribute, and takes it off again", () => {
    const el = document.createElement("div");
    applyTemplate(el, { ...standardTemplate("backOffice"), sidebar: "folded" });
    expect(el.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe("folded");
    applyTemplate(el, { ...standardTemplate("backOffice"), sidebar: "auto" });
    expect(el.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe("auto");
    applyTemplate(el, null);
    expect(el.hasAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe(false);
  });
  it("gives the till's order screen three regions with minimum sizes, three ready-made arrangements, and sends them to the hub as data", () => {
    // The standard till template has no places: the hub draws its preset. The ready-made ones have places at every width and pass the rules.
    const standard = standardTemplate("till");
    expect(standard.pages.order).toEqual({ filters: [], body: [], sidePanel: [], foot: [], menus: null });
    for (const id of READY_TILL) {
      const ready = readyTemplate(id);
      expect(templateProblems(ready)).toEqual([]);
      expect(Object.keys(ready.pages.order!.regions!)).toEqual([...GRID_WIDTHS]);
    }
    expect(readyTillPlaces("tillGrid", "desk")).toEqual(standardTillPlaces("desk"));
    expect(readyTillPlaces("tillTicketTop", "desk").ticket).toEqual({ col: 1, span: 12, row: 1, rows: 2 });
    expect(readyTillPlaces("tillFocus", "tablet").ticket).toEqual({ col: 1, span: 4, row: 1, rows: 6 });
    // Blocks are refused on the order screen; a region under its minimum size, outside the grid or on another is named.
    const order = standard.pages.order!;
    expect(templateProblems({ ...standard, pages: { order: { ...order, body: ["content"] } } })).toEqual([
      { page: "order", problem: "noBlocks" },
    ]);
    const small = { ...standardTillPlaces("desk"), pay: { col: 9, span: 1, row: 6, rows: 1 } };
    expect(templateProblems({ ...standard, pages: { order: withRegions(order, "desk", small) } })).toEqual([
      { page: "order", problem: "placeSmall", slot: "pay", width: "desk" },
    ]);
    const onTicket = { ...standardTillPlaces("desk"), pay: { col: 9, span: 4, row: 5, rows: 1 } };
    expect(templateProblems({ ...standard, pages: { order: withRegions(order, "desk", onTicket) } })).toEqual([
      { page: "order", problem: "placesOverlap", slot: "ticket", other: "pay", width: "desk" },
    ]);
    // The editor asks the same before a move: the minimum size counts for the till's regions only.
    expect(
      placeFits("desk", TILL_REGIONS, standardTillPlaces("desk"), "pay", { col: 9, span: 1, row: 6, rows: 1 }, TILL_MIN.desk.pay),
    ).toEqual({
      ok: false,
      other: null,
      small: true,
    });
    expect(placeFits("desk", TILL_REGIONS, standardTillPlaces("desk"), "pay", { col: 9, span: 4, row: 5, rows: 1 })).toEqual({
      ok: false,
      other: "ticket",
    });
    // Read back from the server: the regions per width, a width that is not whole dropped; the custom properties stretch the product grid.
    const read = parseTemplate({
      kind: "till",
      pages: { order: { regions: { desk: standardTillPlaces("desk"), phone: { ticket: {} } } } },
    });
    expect(read?.pages.order?.regions).toEqual({ desk: standardTillPlaces("desk") });
    expect(withRegions(order, "desk", null)).toEqual(order);
    const props = placeProperties("desk", standardTillPlaces("desk"), TILL_REGIONS, "products");
    expect(props.container).toEqual({ "--fc-arr-cols": "12", "--fc-arr-tracks": Array(6).fill("minmax(0, 1fr)").join(" ") });
    expect(props.regions.pay).toEqual({ "--fc-arr-col": "9", "--fc-arr-span": "4", "--fc-arr-row": "6", "--fc-arr-rows": "1" });
  });
});
