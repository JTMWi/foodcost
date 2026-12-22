import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  accessFor,
  bundleSwitches,
  checkGive,
  holdersOf,
  createAuth,
  listRoles,
  loadAccess,
  migrateAuth,
  removeRole,
  saveRole,
  setInvitationRoles,
  setMemberRoles,
  SWITCHES,
  type Auth,
  type AuthConfig,
  type Invitation,
} from "../src/index.ts";

const PASSWORD = "correct horse battery staple";
const ctx = (): ChangeContext => ({ userId: null, source: "app", batchId: crypto.randomUUID() });
const owner = accessFor("owner");
const admin = accessFor("admin");
const manager = accessFor("manager");

for (const target of TARGETS) {
  describe(`making and giving roles on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let auth: Auth;
    let companyId: string;
    let ownerHeaders: Headers;
    const sent: Invitation[] = [];
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: "test-secret-that-is-at-least-32-characters-long",
      baseURL: "http://localhost:3000",
      sendInvitation: async (i) => {
        sent.push(i);
      },
    });
    const save = (actor: ReturnType<typeof accessFor>, input: Parameters<typeof saveRole>[3]) =>
      withCompany(db, companyId, (s) => saveRole(s, ctx(), actor, input));
    const drop = async (key: string) => {
      const held = await holdersOf(db, companyId, key);
      return withCompany(db, companyId, (s) => removeRole(s, ctx(), key, held));
    };
    const members = async () => (await auth.api.listMembers({ headers: ownerHeaders, query: { organizationId: companyId } })).members;

    beforeAll(async () => {
      ({ db, close } = await target.open((a) => migrateAuth(config(a))));
      auth = createAuth(config(db));
      const up = await auth.api.signUpEmail({ body: { email: "o@example.com", password: PASSWORD, name: "O" }, returnHeaders: true });
      ownerHeaders = new Headers({
        cookie: up.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      });
      companyId = (await auth.api.createOrganization({
        headers: ownerHeaders,
        body: { name: "A", slug: "a", country: "BE", currency: "EUR" },
      }))!.id;
    }, 30_000);
    afterAll(async () => close?.());

    it("lists the nine built-in roles as they are, with nothing saved", async () => {
      const roles = await listRoles(db, companyId);
      expect(roles.map((r) => r.key)).toEqual([
        "owner",
        "admin",
        "manager",
        "chef",
        "cook",
        "kitchen_help",
        "front_of_house",
        "rental_staff",
        "viewer",
      ]);
      expect(roles.every((r) => r.builtIn && !r.saved && r.changed === null)).toBe(true);
      expect(roles.find((r) => r.key === "cook")!.switches).toEqual(bundleSwitches("cook"));
      expect(roles.find((r) => r.key === "owner")).toMatchObject({ locked: true, holders: 1, taskLevel: "owner" });
    });

    it("makes a role from a preset and shows what was changed from it", async () => {
      const key = await save(owner, {
        name: "Pastry chef",
        switches: [...bundleSwitches("cook"), "cost.read"],
        preset: "cook",
        taskLevel: "cook",
      });
      expect(key).toMatch(/^r_[a-z0-9]{12}$/);
      const role = (await listRoles(db, companyId)).find((r) => r.key === key)!;
      expect(role).toMatchObject({
        name: "Pastry chef",
        builtIn: false,
        saved: true,
        preset: "cook",
        taskLevel: "cook",
        changed: { on: ["cost.read"], off: [] },
      });
      expect((await loadAccess(db, companyId, key)).has("cost", "read")).toBe(true);
      // Flip a switch off again and one on: the list of changes follows, in both directions.
      await save(owner, {
        key,
        name: "Pastry chef",
        switches: [...bundleSwitches("cook").filter((s) => s !== "stock.count"), "price.read"],
        preset: "cook",
        taskLevel: "cook",
      });
      expect((await listRoles(db, companyId)).find((r) => r.key === key)!.changed).toEqual({ on: ["price.read"], off: ["stock.count"] });
    });

    it("keeps what a preset set when it was picked, whatever the app says about it later", async () => {
      const key = (await listRoles(db, companyId)).find((r) => r.name === "Pastry chef")!.key;
      await withCompany(db, companyId, (s) =>
        s
          .updateTable("company_roles")
          .set({ preset_snapshot: JSON.stringify(["recipe.read"]) })
          .where("key", "=", key)
          .execute(),
      );
      await save(owner, { key, name: "Pastry chef", switches: ["recipe.read", "recipe.write"], preset: "cook", taskLevel: "cook" });
      const role = (await listRoles(db, companyId)).find((r) => r.key === key)!;
      expect(role.presetSwitches).toEqual(["recipe.read"]);
      expect(role.changed).toEqual({ on: ["recipe.write"], off: [] });
    });

    it("refuses what would lock the business out or hand out more than the giver has", async () => {
      await expect(save(owner, { key: "owner", switches: [], taskLevel: "owner" })).rejects.toThrow(/can't be changed/);
      await expect(save(owner, { key: "admin", switches: [], taskLevel: "owner" })).rejects.toThrow(/can't be changed/);
      await expect(save(admin, { name: "Boss", switches: [...SWITCHES], taskLevel: "owner" })).rejects.toThrow(/rights you don't have/);
      await expect(save(manager, { name: "Planner", switches: ["hr.read"], taskLevel: "cook" })).rejects.toThrow(/rights you don't have/);
      await expect(save(manager, { name: "Planner", switches: ["recipe.read"], taskLevel: "owner" })).rejects.toThrow(/higher level/);
      await expect(save(owner, { name: "X", switches: ["nonsense.read"], taskLevel: "cook" })).rejects.toThrow(/isn't one this app knows/);
      await expect(save(owner, { name: "X", switches: "all", taskLevel: "cook" })).rejects.toThrow(/Choose the rights/);
      await expect(save(owner, { name: "X", switches: [], taskLevel: "king" })).rejects.toThrow(/level/);
      await expect(save(owner, { name: "  ", switches: [], taskLevel: "cook" })).rejects.toThrow(/name/);
      await expect(save(owner, { name: "Chef", switches: [], taskLevel: "cook" })).rejects.toThrow(/ready-made role/);
      await expect(save(owner, { name: "pastry CHEF", switches: [], taskLevel: "cook" })).rejects.toThrow(/already has that name/);
      await expect(save(owner, { name: "Y", switches: [], preset: "see_costs", taskLevel: "cook" })).rejects.toThrow(
        /ready-made role isn't known/,
      );
      await expect(save(owner, { key: "r_gone00000000", name: "Gone", switches: [], taskLevel: "cook" })).rejects.toThrow(
        /isn't there any more/,
      );
      await expect(save(owner, { key: "bogus", name: "Gone", switches: [], taskLevel: "cook" })).rejects.toThrow(/isn't known/);
    });

    it("edits a built-in role in place and puts it back with reset", async () => {
      const dropped = bundleSwitches("chef").filter((s) => s !== "menu.read");
      await save(owner, { key: "chef", switches: dropped, taskLevel: "chef" });
      let chef = (await listRoles(db, companyId)).find((r) => r.key === "chef")!;
      expect(chef).toMatchObject({ saved: true, preset: "chef", name: null, changed: { on: [], off: ["menu.read"] } });
      expect((await loadAccess(db, companyId, "chef")).has("menu", "read")).toBe(false);
      expect((await loadAccess(db, companyId, "cook")).has("menu", "read")).toBe(true); // others untouched
      const reset = await drop("chef");
      expect(reset).toEqual({ reset: true });
      chef = (await listRoles(db, companyId)).find((r) => r.key === "chef")!;
      expect(chef).toMatchObject({ saved: false, changed: null });
      expect((await loadAccess(db, companyId, "chef")).has("menu", "read")).toBe(true);
    });

    it("checks the roles a person is about to be given", async () => {
      const key = (await listRoles(db, companyId)).find((r) => r.name === "Pastry chef")!.key;
      expect(await checkGive(db, companyId, admin, ["cook", key])).toEqual({ keys: ["cook", key], big: false });
      expect(await checkGive(db, companyId, owner, "cook,cook")).toEqual({ keys: ["cook"], big: false });
      await expect(checkGive(db, companyId, admin, [])).rejects.toThrow(/at least one/);
      await expect(checkGive(db, companyId, admin, ["owner"])).rejects.toThrow(/Only an owner/);
      await expect(checkGive(db, companyId, manager, ["admin"])).rejects.toThrow(/rights you don't have/);
      await expect(checkGive(db, companyId, owner, ["r_nothere00000"])).rejects.toThrow(/isn't there any more/);
      expect((await checkGive(db, companyId, owner, ["owner"])).big).toBe(true);
      expect((await checkGive(db, companyId, owner, ["admin"])).big).toBe(true); // hr and roles rights
      expect((await checkGive(db, companyId, owner, ["manager"])).big).toBe(false);
    });

    it("writes several roles on a person and on an invitation, which the library then reads", async () => {
      const key = (await listRoles(db, companyId)).find((r) => r.name === "Pastry chef")!.key;
      await auth.api.createInvitation({ headers: ownerHeaders, body: { email: "a@example.com", role: "cook", organizationId: companyId } });
      const inv = await sql<{ id: string }>`select id from invitations where email = 'a@example.com'`.execute(db.kysely);
      await setInvitationRoles(db, companyId, inv.rows[0]!.id, ["cook", key]);
      const id = sent.at(-1)!.url.split("/").at(-1)!;
      const up = await auth.api.signUpEmail({
        headers: new Headers({ "x-invitation-id": id }),
        body: { email: "a@example.com", password: PASSWORD, name: "A" },
        returnHeaders: true,
      });
      await auth.api.acceptInvitation({
        headers: new Headers({
          cookie: up.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .join("; "),
        }),
        body: { invitationId: id },
      });
      const a = (await members()).find((m) => m.user.email === "a@example.com")!;
      expect(a.role).toBe(`cook,${key}`);
      await setMemberRoles(db, companyId, a.id, ["manager", key]);
      expect((await members()).find((m) => m.id === a.id)!.role).toBe(`manager,${key}`);
      expect((await loadAccess(db, companyId, `manager,${key}`)).has("price", "write")).toBe(true);
      await expect(setMemberRoles(db, companyId, "nobody", ["cook"])).rejects.toThrow(/isn't in this business/);
    });

    it("keeps at least one owner", async () => {
      const o = (await members()).find((m) => m.role === "owner")!;
      await expect(setMemberRoles(db, companyId, o.id, ["manager"])).rejects.toThrow(/at least one owner/);
      const a = (await members()).find((m) => m.user.email === "a@example.com")!;
      await setMemberRoles(db, companyId, a.id, ["owner", "cook"]); // a second owner...
      await setMemberRoles(db, companyId, o.id, ["manager"]); // ...and now the first may step down
      await setMemberRoles(db, companyId, o.id, ["owner"]);
      await setMemberRoles(db, companyId, a.id, ["cook"]);
    });

    it("deletes a role nobody holds and refuses one somebody does", async () => {
      const key = (await listRoles(db, companyId)).find((r) => r.name === "Pastry chef")!.key;
      const a = (await members()).find((m) => m.user.email === "a@example.com")!;
      await setMemberRoles(db, companyId, a.id, ["cook", key]);
      await expect(drop(key)).rejects.toThrow(/One person or invitation has/);
      expect((await listRoles(db, companyId)).find((r) => r.key === key)!.holders).toBe(1);
      await setMemberRoles(db, companyId, a.id, ["cook"]);
      // The invitation that named it was used; nothing else holds it.
      await drop(key);
      expect((await listRoles(db, companyId)).some((r) => r.key === key)).toBe(false);
      await expect(drop("owner")).rejects.toThrow(/can't be removed/);
      await expect(drop(key)).rejects.toThrow(/isn't there any more/);
    });
  });
}
