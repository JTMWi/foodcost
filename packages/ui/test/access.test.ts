import { describe, expect, it } from "vitest";
import { holdsOwner, mayDo, plansForPositions, plansPosition, plansSite, rememberAccess } from "../src/index.ts";

describe("what the screens know about a person's roles", () => {
  it("asks the guess until /me has said what the roles allow", () => {
    expect(mayDo("r_never_seen", "cost", "read", () => true)).toBe(true);
    expect(mayDo("r_never_seen", "cost", "read", () => false)).toBe(false);
  });

  it("then answers from the switches the server sent, whatever the roles are called", () => {
    rememberAccess("r_pastry,cook", ["recipe.write", "cost.read"], ["r_pastry", "cook"]);
    expect(mayDo("r_pastry,cook", "cost", "read", () => false)).toBe(true);
    expect(mayDo("r_pastry,cook", "price", "write", () => true)).toBe(false);
    expect(holdsOwner("r_pastry,cook")).toBe(false);
  });

  it("knows an owner among several roles, with or without an answer from /me", () => {
    expect(holdsOwner("chef,owner")).toBe(true);
    expect(holdsOwner("chef")).toBe(false);
    rememberAccess("chef,owner", [], ["chef", "owner"]);
    expect(holdsOwner("chef,owner")).toBe(true);
  });

  it("keeps the last answer when /me is asked again", () => {
    rememberAccess("r_x", ["price.write"]);
    expect(mayDo("r_x", "price", "write", () => false)).toBe(true);
    rememberAccess("r_x", []);
    expect(mayDo("r_x", "price", "write", () => true)).toBe(false);
    rememberAccess("r_x", undefined); // an old server that sends none changes nothing
    expect(mayDo("r_x", "price", "write", () => true)).toBe(false);
  });
});

describe("whom a person plans for", () => {
  it("is everyone when nothing is known or the person plans everyone", () => {
    expect(plansForPositions("nobody-known", [])).toBe(true);
    rememberAccess("owner-plan", ["roster.write"], ["owner"], { all: true, positions: [], sites: [] });
    expect(plansForPositions("owner-plan", [])).toBe(true);
    expect(plansSite("owner-plan", "s9")).toBe(true);
  });
  it("is the people whose positions are all listed, and the sites listed (none listed: every site)", () => {
    rememberAccess("chef-plan", ["roster.write"], ["chef"], { all: false, positions: ["dish"], sites: [] });
    expect(plansForPositions("chef-plan", ["dish"])).toBe(true);
    expect(plansForPositions("chef-plan", ["dish", "cook"])).toBe(false);
    expect(plansForPositions("chef-plan", [])).toBe(false);
    expect(plansPosition("chef-plan", "dish")).toBe(true);
    expect(plansPosition("chef-plan", "cook")).toBe(false);
    expect(plansSite("chef-plan", "any")).toBe(true);
    rememberAccess("chef-site", ["roster.write"], ["chef"], { all: false, positions: ["dish"], sites: ["s1"] });
    expect(plansSite("chef-site", "s1")).toBe(true);
    expect(plansSite("chef-site", "s2")).toBe(false);
  });
});
