// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyLook, kitchenLookOf, LOOK_KINDS, lookOfKind, lookProperties, lookSizesOf, menuPlacesOf, parseLook } from "../src/look";

/* The look of a business (ADR 0047) as the screens apply it: custom properties over the starting look's tokens. */
describe("a business's look on the page", () => {
  it("takes the look of the app's kind of screen from the business, and the business's look from an older server", () => {
    expect([...LOOK_KINDS]).toEqual(["backOffice", "staff", "kitchen", "customer"]);
    const own = { theme: "ticket" };
    const business = { theme: "menu" };
    expect(lookOfKind({ look: business, looks: { backOffice: own, staff: null } }, "backOffice")).toBe(own);
    // Resolved by the server: null for the kind means the standard look, even while the business's field holds one.
    expect(lookOfKind({ look: business, looks: { backOffice: own, staff: null } }, "staff")).toBeNull();
    expect(lookOfKind({ look: business }, "staff")).toBe(business);
    expect(lookOfKind(null, "staff")).toBeNull();
  });

  it("reads what the server answered and drops what is not a look", () => {
    expect(parseLook(null)).toBeNull();
    expect(parseLook({ theme: "neon" })).toBeNull();
    expect(parseLook({ theme: "label" })).toEqual({
      theme: "label",
      density: "comfortable",
      font: null,
      corners: null,
      band: null,
      button: null,
      kitchen: null,
      menus: null,
      sizes: null,
    });
    expect(
      parseLook({ theme: "label", density: "compact", font: "system", corners: "square", band: { color: "#000000", text: "#FFFFFF" } }),
    ).toEqual({
      theme: "label",
      density: "compact",
      font: "system",
      corners: "square",
      band: { color: "#000000", text: "#ffffff" },
      button: null,
      kitchen: null,
      menus: null,
      sizes: null,
    });
  });

  it("reads the kitchen display's choices, and gives a display the standard ones where a look has none", () => {
    expect(
      parseLook({ theme: "ticket", kitchen: { layout: "list", columns: 3, first: "dishes", text: "larger", hide: ["note", "guests"] } })
        ?.kitchen,
    ).toEqual({
      layout: "list",
      columns: 3,
      first: "dishes",
      text: "larger",
      hide: ["guests", "note"],
    });
    // A name the list lacks is dropped, and what is not a list hides nothing.
    expect(parseLook({ theme: "ticket", kitchen: { layout: "tiles", columns: 9, hide: "note" } })?.kitchen).toEqual({
      layout: "cards",
      columns: null,
      first: "order",
      text: "normal",
      hide: [],
    });
    expect(parseLook({ theme: "ticket", kitchen: { hide: ["price", "others"] } })?.kitchen?.hide).toEqual(["others"]);
    const standard = { layout: "cards", columns: null, first: "order", text: "normal", hide: [] };
    expect(kitchenLookOf(null)).toEqual(standard);
    expect(kitchenLookOf(parseLook({ theme: "ticket" }))).toEqual(standard);
  });

  it("reads where the menus stand, gives the standard places where a look has none, and marks a moved menu on the page", () => {
    expect(parseLook({ theme: "ticket", menus: { tabMenu: "row", actionMenu: "bottom", sidebar: "bottom" } })?.menus).toEqual({
      tabMenu: "row",
      actionMenu: "bottom",
      sidebar: "bottom",
    });
    expect(parseLook({ theme: "ticket", menus: { tabMenu: "ceiling" } })?.menus).toEqual({
      tabMenu: "band",
      actionMenu: "top",
      sidebar: "left",
    });
    expect(menuPlacesOf(null)).toEqual({ tabMenu: "band", actionMenu: "top", sidebar: "left" });
    const el = document.createElement("div");
    applyLook(el, parseLook({ theme: "ticket", menus: { tabMenu: "row", actionMenu: "bottom" } }), "light");
    expect(el.getAttribute("data-fc-tab-menu")).toBe("row");
    expect(el.getAttribute("data-fc-action-menu")).toBe("bottom");
    expect(el.hasAttribute("data-fc-sidebar")).toBe(false);
    // A later look with the menus in their places takes the marks off again.
    applyLook(el, parseLook({ theme: "ticket" }), "light");
    expect(el.hasAttribute("data-fc-tab-menu")).toBe(false);
    expect(el.hasAttribute("data-fc-action-menu")).toBe(false);
  });

  it("reads the sizes, gives the standard ones where a look has none, and marks a size that is not standard on the page", () => {
    expect(parseLook({ theme: "ticket", sizes: { text: "larger", controls: "large", width: "wide" } })?.sizes).toEqual({
      text: "larger",
      controls: "large",
      width: "wide",
    });
    expect(parseLook({ theme: "ticket", sizes: { text: "huge" } })?.sizes).toEqual({ text: "normal", controls: "normal", width: "normal" });
    expect(lookSizesOf(null)).toEqual({ text: "normal", controls: "normal", width: "normal" });
    const el = document.createElement("div");
    applyLook(el, parseLook({ theme: "ticket", sizes: { text: "large", width: "wide" } }), "light");
    expect(el.getAttribute("data-fc-text")).toBe("large");
    expect(el.getAttribute("data-fc-controls")).toBeNull();
    expect(el.getAttribute("data-fc-width")).toBe("wide");
    applyLook(el, parseLook({ theme: "ticket" }), "light");
    expect(el.hasAttribute("data-fc-text")).toBe(false);
    expect(el.hasAttribute("data-fc-width")).toBe(false);
  });

  it("sets only what the business chose, and no colours in high contrast", () => {
    expect(lookProperties(null, "light")).toEqual({});
    expect(lookProperties(parseLook({ theme: "ticket" }), "light")).toEqual({});
    const look = parseLook({ theme: "ticket", corners: "round", font: "newsreader", button: { color: "#17191b", text: "#fcfcfa" } });
    expect(lookProperties(look, "dark")).toEqual({
      "--fc-action": "#17191b",
      "--fc-on-action": "#fcfcfa",
      "--fc-radius-control": "14px",
      "--fc-font-body": "'Newsreader Variable', Georgia, serif",
      "--fc-font-display": "'Newsreader Variable', Georgia, serif",
      "--fc-font-numbers": "'Newsreader Variable', Georgia, serif",
      "--fc-number-stretch": "100%",
    });
    const contrast = lookProperties(look, "contrast");
    expect(contrast["--fc-action"]).toBeUndefined();
    expect(contrast["--fc-radius-control"]).toBe("14px");
  });
});
