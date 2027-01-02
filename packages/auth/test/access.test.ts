import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  accessFor,
  bundleSwitches,
  can,
  createAuth,
  loadAccess,
  migrateAuth,
  ROLE_NAMES,
  rolesOf,
  SWITCHES,
  taskLevel,
  type AuthConfig,
  type StoredRole,
} from "../src/index.ts";

const has = (a: ReturnType<typeof accessFor>, s: string) => a.switches.has(s);

describe("what a person may do from their roles (ADR 0027)", () => {
  it("reads roles from the text a membership holds", () => {
    expect(rolesOf("cook")).toEqual(["cook"]);
    expect(rolesOf("cook, chef,,cook")).toEqual(["cook", "chef"]);
    expect(rolesOf("")).toEqual([]);
  });

  it("gives a ready-made role exactly what can() says, for every switch there is", () => {
    for (const role of ROLE_NAMES) {
      const access = accessFor(role);
      for (const s of SWITCHES) {
        const [area, action] = s.split(".") as [string, string];
        expect(access.has(area, action), `${role} ${s}`).toBe(can(role, area as never, action as never));
      }
      expect(access.taskLevel, role).toBe(taskLevel(role));
    }
    expect(bundleSwitches("cook")).toEqual([
      "recipe.read",
      "recipe.write",
      "menu.read",
      "stock.read",
      "stock.count",
      "clock.use",
      "order.read",
      "order.sendback",
      "order.book",
      "floor.read",
      "mealplan.read",
      "foodsafety.read",
      "foodsafety.write",
    ]);
  });

  it("never reads a saved row for Owner or Admin: their rights are the ready-made ones", () => {
    const row = (key: string, switches: string[]): StoredRole => ({ key, name: key, switches, taskLevel: "staff" });
    const stored = new Map([
      ["owner", row("owner", [])],
      ["admin", row("admin", [...SWITCHES])],
    ]);
    expect([...accessFor("owner", stored).switches].sort()).toEqual([...accessFor("owner").switches].sort());
    expect(accessFor("owner", stored).taskLevel).toBe("owner");
    expect(has(accessFor("admin", stored), "roles.write")).toBe(false);
  });

  it("adds the team reach of several roles: one with a team gives it, and a role with only a team plans nobody else", () => {
    const row = (key: string, plan: StoredRole["plan"]): StoredRole => ({
      key,
      name: key,
      switches: ["roster.read", "roster.write"],
      taskLevel: "staff",
      plan,
    });
    const stored = new Map([
      ["lead", row("lead", { all: false, positions: [], sites: [], team: true })],
      ["cooks", row("cooks", { all: false, positions: ["p1"], sites: [] })],
    ]);
    expect(accessFor("lead", stored).plan).toEqual({ all: false, positions: [], sites: [], team: true });
    expect(accessFor("cooks", stored).plan.team).toBe(false);
    expect(accessFor("lead,cooks", stored).plan).toEqual({ all: false, positions: ["p1"], sites: [], team: true });
  });

  it("adds the switches of several roles together and takes the highest task level", () => {
    const both = accessFor("cook,viewer");
    expect(has(both, "recipe.write")).toBe(true); // from cook
    expect(has(both, "price.read")).toBe(true); // from viewer
    expect(has(both, "price.write")).toBe(false); // neither
    expect(both.taskLevel).toBe("owner"); // a viewer reads at the top
    expect(accessFor("kitchen_help,cook").taskLevel).toBe("cook");
    expect(accessFor("cook,manager").roles).toEqual(["cook", "manager"]);
    expect(taskLevel("kitchen_help,chef")).toBe("chef");
    expect(can("cook,manager", "price", "write")).toBe(true);
    expect(can("cook,viewer", "price", "write")).toBe(false);
  });

  it("knows who is an owner among several roles", () => {
    expect(accessFor("owner").isOwner).toBe(true);
    expect(accessFor("chef,owner").isOwner).toBe(true);
    expect(accessFor("admin").isOwner).toBe(false);
  });

  it("lets a name nobody knows allow nothing, and leaves the other roles alone", () => {
    expect(accessFor("pastry").switches.size).toBe(0);
    expect(accessFor("pastry").taskLevel).toBe("staff");
    expect(accessFor("pastry,cook").has("recipe", "write")).toBe(true);
    expect(accessFor("__proto__,constructor").switches.size).toBe(0);
  });

  it("uses a saved role instead of the ready-made one with the same name, and drops switches that do not exist", () => {
    const stored = new Map<string, StoredRole>([
      ["chef", { key: "chef", name: "Chef", switches: ["recipe.read", "cost.read", "nonsense.read", "recipe"], taskLevel: "manager" }],
      ["r_pastry", { key: "r_pastry", name: "Pastry", switches: ["recipe.write"], taskLevel: "cook" }],
    ]);
    const chef = accessFor("chef", stored);
    expect([...chef.switches].sort()).toEqual(["cost.read", "recipe.read"]);
    expect(chef.taskLevel).toBe("manager");
    const both = accessFor("r_pastry,cook", stored);
    expect(has(both, "recipe.write")).toBe(true);
    expect(both.taskLevel).toBe("cook");
    // Another business has no saved chef: the ready-made one.
    expect(accessFor("chef").has("cost", "read")).toBe(false);
  });
});

for (const target of TARGETS) {
  describe(`saved roles on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let companyId: string;
    let otherId: string;
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: "test-secret-that-is-at-least-32-characters-long",
      baseURL: "http://localhost:3000",
      sendInvitation: async () => {},
    });

    beforeAll(async () => {
      ({ db, close } = await target.open((a) => migrateAuth(config(a))));
      const auth = createAuth(config(db));
      const up = await auth.api.signUpEmail({
        body: { email: "o@example.com", password: "correct horse battery staple", name: "O" },
        returnHeaders: true,
      });
      const headers = new Headers({
        cookie: up.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      });
      companyId = (await auth.api.createOrganization({ headers, body: { name: "A", slug: "a", country: "BE", currency: "EUR" } }))!.id;
      otherId = (await auth.api.createOrganization({ headers, body: { name: "B", slug: "b", country: "BE", currency: "EUR" } }))!.id;
    }, 30_000);
    afterAll(async () => close?.());

    const save = (id: string, company: string, key: string, switches: string[], level = "cook", archivedAt: number | null = null) =>
      withCompany(db, company, (s) =>
        s
          .insertInto("company_roles", {
            id,
            key,
            name: key,
            switches: JSON.stringify(switches),
            preset: null,
            preset_snapshot: null,
            task_level: level,
            created_at: 1,
            archived_at: archivedAt,
          })
          .execute(),
      );

    it("reads a saved role in its own business only, and ignores an archived one", async () => {
      await save("r1", companyId, "r_pastry", ["recipe.write", "cost.read"], "chef");
      await save("r2", otherId, "r_pastry", ["price.write"]);
      await save("r3", companyId, "r_old", ["price.write"], "cook", 5);
      const mine = await loadAccess(db, companyId, "r_pastry,r_old");
      expect([...mine.switches].sort()).toEqual(["cost.read", "recipe.write"]);
      expect(mine.taskLevel).toBe("chef");
      const theirs = await loadAccess(db, otherId, "r_pastry");
      expect([...theirs.switches]).toEqual(["price.write"]);
    });

    it("keeps the ready-made role when none is saved, and reads a broken saved role as allowing nothing", async () => {
      expect((await loadAccess(db, companyId, "cook")).has("recipe", "write")).toBe(true);
      await withCompany(db, companyId, (s) =>
        s
          .insertInto("company_roles", {
            id: "r4",
            key: "r_bad",
            name: "Bad",
            switches: "{not json",
            preset: null,
            preset_snapshot: null,
            task_level: "nonsense",
            created_at: 1,
            archived_at: null,
          })
          .execute(),
      );
      const bad = await loadAccess(db, companyId, "r_bad");
      expect(bad.switches.size).toBe(0);
      expect(bad.taskLevel).toBe("staff");
    });
  });
}
