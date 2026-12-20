import type { Context, Hono } from "hono";
import { listLogins } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { staffOfUser } from "@foodcost/roster";
import {
  addContract,
  addPerson,
  addPosition,
  addUsualPositions,
  allManagers,
  setManagers,
  teamOf,
  removePositions,
  correctContract,
  getPerson,
  linkLoginByEmail,
  listPeople,
  listPositions,
  removeContract,
  todayOf,
  updatePerson,
  updatePosition,
  type ContractInput,
  type ManagerInput,
  type PersonInput,
} from "@foodcost/staff";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * People and positions for shift planning (ADR 0017). Names and positions need `staff` (managers read,
 * owners and admins change); contracts are HR data and need `hr`, so a manager's answers carry none. Cooks,
 * who are ordinary staff here, get nothing from these routes.
 */
export function peopleRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, changeContext, run, body } = k;
  const hr = (c: Context<Env>) => allowed(c, "hr", "read");
  const view = (c: Context<Env>, id: string) => run(c, async (s) => getPerson(s, id, { withContracts: hr(c), today: await todayOf(s) }));
  /** A login can be linked only when it belongs to this business. Read before the company transaction. */
  async function checkLogin(c: Context<Env>, input: PersonInput) {
    if (input.userId == null || input.userId === "") return;
    const logins = await listLogins(db, c.get("member").companyId);
    if (!logins.some((l) => l.userId === input.userId)) throw new InputError("Choose a login from the list.", "userId");
  }

  /** After a person is saved with an email: the login of this business with that address, if there is one, is linked. */
  async function linkSaved(c: Context<Env>, input: PersonInput) {
    if (input.userId || typeof input.email !== "string" || !input.email.trim()) return;
    const want = input.email.trim().toLowerCase();
    const logins = (await listLogins(db, c.get("member").companyId)).filter((l) => l.email.trim().toLowerCase() === want);
    if (logins.length !== 1) return;
    const ctx = changeContext(c);
    await run(c, (s) => linkLoginByEmail(s, ctx, logins[0]!));
  }

  app.get("/people", async (c) => {
    if (!allowed(c, "staff", "read")) return refuse(c);
    // Who can sign in, for linking a person to their login: only for those who may change people.
    const logins = allowed(c, "staff", "write") ? await listLogins(db, c.get("member").companyId) : undefined;
    const people = await run(c, async (s) =>
      listPeople(s, { withContracts: hr(c), today: await todayOf(s), archived: c.req.query("archived") === "1" }),
    );
    return c.json({ people, ...(logins ? { logins } : {}) });
  });
  // Who reports to whom (ADR 0036): names and links only, for everyone who may read the people list.
  app.get("/people/managers", async (c) => {
    if (!allowed(c, "staff", "read")) return refuse(c);
    const all = await run(c, (s) => allManagers(s));
    return c.json({ managers: Object.fromEntries(all) });
  });
  app.put("/people/:id/managers", async (c) => {
    const everyone = allowed(c, "staff", "write");
    // Whoever arranges teams (`staff arrange`) sets managers only for people in their own team, never for themselves.
    if (!everyone && !(allowed(c, "staff", "read") && allowed(c, "staff", "arrange"))) return refuse(c);
    const input = await body<ManagerInput>(c);
    const ctx = changeContext(c);
    const id = c.req.param("id");
    if (!everyone) {
      const mine = await run(c, async (s) => {
        const me = await staffOfUser(s, c.get("member").userId);
        return me && me.id !== id ? (await teamOf(s, me.id)).has(id) : false;
      });
      if (!mine) return c.json({ error: "You can only arrange people in your own team." }, 403);
    }
    await run(c, (s) => setManagers(s, ctx, id, input));
    const all = await run(c, (s) => allManagers(s));
    return c.json({ managers: all.get(id) ?? [] });
  });
  app.get("/people/:id", async (c) => {
    if (!allowed(c, "staff", "read")) return refuse(c);
    return c.json(await view(c, c.req.param("id")));
  });
  app.post("/people", async (c) => {
    if (!allowed(c, "staff", "write")) return refuse(c);
    const input = await body<PersonInput>(c);
    await checkLogin(c, input);
    const ctx = changeContext(c);
    const id = await run(c, async (s) => addPerson(s, ctx, input, { today: await todayOf(s) }));
    await linkSaved(c, input);
    return c.json(await view(c, id), 201);
  });
  app.put("/people/:id", async (c) => {
    if (!allowed(c, "staff", "write")) return refuse(c);
    const input = await body<PersonInput>(c);
    await checkLogin(c, input);
    const ctx = changeContext(c);
    const id = c.req.param("id");
    await run(c, async (s) => updatePerson(s, ctx, id, input, { today: await todayOf(s) }));
    await linkSaved(c, input);
    return c.json(await view(c, id));
  });

  app.post("/people/:id/contracts", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<ContractInput>(c);
    const ctx = changeContext(c);
    const id = c.req.param("id");
    await run(c, (s) => addContract(s, ctx, id, input));
    return c.json(await view(c, id), 201);
  });
  app.put("/people/:id/contracts/:contractId", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const input = await body<ContractInput>(c);
    const ctx = changeContext(c);
    const id = c.req.param("id");
    await run(c, (s) => correctContract(s, ctx, id, c.req.param("contractId"), input));
    return c.json(await view(c, id));
  });
  app.delete("/people/:id/contracts/:contractId", async (c) => {
    if (!allowed(c, "hr", "write")) return refuse(c);
    const ctx = changeContext(c);
    const id = c.req.param("id");
    await run(c, (s) => removeContract(s, ctx, id, c.req.param("contractId")));
    return c.json(await view(c, id));
  });

  app.get("/positions", async (c) => {
    if (!allowed(c, "staff", "read")) return refuse(c);
    return c.json(await run(c, (s) => listPositions(s, { archived: c.req.query("archived") === "1" })));
  });
  app.post("/positions", async (c) => {
    if (!allowed(c, "staff", "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => addPosition(s, ctx, input)), 201);
  });
  // The usual five, for a business that is starting its list.
  app.post("/positions/usual", async (c) => {
    if (!allowed(c, "staff", "write")) return refuse(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => addUsualPositions(s, ctx)), 201);
  });
  /** Deletes the positions chosen; one that is still used is archived instead. */
  app.post("/positions/delete", async (c) => {
    if (!allowed(c, "staff", "write")) return refuse(c);
    const input = await body<{ ids?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => removePositions(s, ctx, input))), batchId: ctx.batchId });
  });
  app.patch("/positions/:id", async (c) => {
    if (!allowed(c, "staff", "write")) return refuse(c);
    const input = await body<{ name?: unknown; archived?: unknown; color?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => updatePosition(s, ctx, c.req.param("id"), input)));
  });
}
