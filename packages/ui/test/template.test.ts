// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  BLOCK_SLOTS,
  BLOCKS,
  SIDEBAR_FOLD_ATTRIBUTE,
  SLOTS,
  TEMPLATE_KINDS,
  TEMPLATE_PAGES,
  applyTemplate,
  hasTemplatePages,
  pageMenus,
  parseTemplate,
  standardTemplate,
  templateFor,
  templateProblems,
  type Template,
} from "../src/index";

/* The template file (plan "Framework for making templates", second step): data from fixed lists, checked by rules a screen can show live. */
describe("the template of a kind of screen", () => {
  it("has a standard arrangement per kind that keeps its own rules, and no pages yet for customers and the till", () => {
    expect(TEMPLATE_KINDS.filter(hasTemplatePages)).toEqual(["backOffice", "staff"]);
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
    expect(parseTemplate({ kind: "till", pages: {} })).toBeNull();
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

  it("lays the sidebar's fold on the page as an attribute, and takes it off again", () => {
    const el = document.createElement("div");
    applyTemplate(el, { ...standardTemplate("backOffice"), sidebar: "folded" });
    expect(el.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe("folded");
    applyTemplate(el, { ...standardTemplate("backOffice"), sidebar: "auto" });
    expect(el.getAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe("auto");
    applyTemplate(el, null);
    expect(el.hasAttribute(SIDEBAR_FOLD_ATTRIBUTE)).toBe(false);
  });
});
