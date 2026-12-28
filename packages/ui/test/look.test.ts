import { describe, expect, it } from "vitest";
import { lookProperties, parseLook } from "../src/look";

/* The look of a business (ADR 0047) as the screens apply it: custom properties over the starting look's tokens. */
describe("a business's look on the page", () => {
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
    });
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
