import type { Hono } from "hono";
import { claimTill, listTills, revokeDevice, setTillNationalNumbers } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { issueGiftCard, listGiftCards, voidGiftCard } from "@foodcost/stock";
import {
  getTillDisplay,
  listDepartments,
  listTimedPrices,
  setTimedPrices,
  saveDepartments,
  setTillDisplay,
  setTillFields,
  tillDishes,
} from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The hubs of our own till, from the back office (ADR 0011): whoever may change devices types the code a hub shows and picks its
 * site; the hub then collects its token once. A site has one hub. Removing one stops it at once and asks for the password again,
 * because a till that can't reach Foodcost keeps selling but sends nothing back. Also here: the till fields of a dish (product code,
 * department) and the list of departments, for whoever may change the menu.
 */
export function tillRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, body, log, passwordAgain, run, changeContext } = k;
  // What a till needs to know of each dish: its product code and department. The fixed paths come before "/tills/:id".
  app.get("/tills/products", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    return c.json(await run(c, async (s) => ({ departments: await listDepartments(s), ...(await tillDishes(s)) })));
  });
  app.put("/tills/products/:id", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<{ productCode?: unknown; departmentId?: unknown }>(c);
    await run(c, (s) =>
      setTillFields(s, { menuItemId: c.req.param("id"), productCode: input.productCode, departmentId: input.departmentId }),
    );
    return c.json({ ok: true });
  });
  // Timed prices such as a happy hour (contract 0.9.0): notes the next menu version is made from. Nothing a till sells at changes until it is published.
  app.get("/tills/timed-prices", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    return c.json({ prices: await run(c, (s) => listTimedPrices(s)) });
  });
  app.put("/tills/products/:id/timed-prices", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<{ prices?: unknown }>(c);
    return c.json({ prices: await run(c, (s) => setTimedPrices(s, c.req.param("id"), input.prices)) });
  });
  app.put("/tills/departments", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<{ departments?: unknown }>(c);
    return c.json({ departments: await run(c, (s) => saveDepartments(s, changeContext(c), input.departments)) });
  });
  // How a site's till screen looks (Training shown as a band or a background, layout preset, order of the tabs): managers only.
  app.get("/tills/display", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const siteId = c.req.query("siteId");
    if (!siteId) throw new InputError("Choose a site.", "siteId");
    return c.json({ display: await run(c, (s) => getTillDisplay(s, siteId)), mayChange: allowed(c, "device", "write") });
  });
  app.put("/tills/display", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown } & Record<string, unknown>>(c);
    const display = await run(c, (s) => setTillDisplay(s, input.siteId, input));
    await log(c, "till.display", { site: input.siteId });
    return c.json({ display });
  });
  // Gift cards (till contract 0.8.0): made here, spent at the till. The code is shown once, when the card is made.
  app.get("/tills/gift-cards", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    return c.json({ cards: await run(c, (s) => listGiftCards(s, Date.now())), mayChange: allowed(c, "device", "write") });
  });
  app.post("/tills/gift-cards", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ amountCents?: unknown; siteId?: unknown; expiresAt?: unknown; note?: unknown }>(c);
    const made = await run(c, (s) =>
      issueGiftCard(
        s,
        {
          amountCents: input.amountCents as number,
          siteId: typeof input.siteId === "string" && input.siteId ? input.siteId : null,
          expiresAt: typeof input.expiresAt === "number" ? input.expiresAt : null,
          note: typeof input.note === "string" ? input.note : null,
          userId: c.get("member").userId,
        },
        Date.now(),
      ),
    );
    await log(c, "till.gift_card_made", { last4: made.last4, cents: input.amountCents });
    return c.json(made, 201);
  });
  app.post("/tills/gift-cards/:id/void", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    await run(c, (s) => voidGiftCard(s, c.req.param("id"), Date.now()));
    await log(c, "till.gift_card_voided", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
  app.get("/tills", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    return c.json({ tills: await listTills(db, c.get("member").companyId) });
  });
  app.post("/tills", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ code?: unknown; siteId?: unknown; name?: unknown }>(c);
    if (typeof input.code !== "string" || typeof input.siteId !== "string" || typeof input.name !== "string")
      throw new InputError("Type the code the till shows, choose its site and give it a name.", "code");
    const made = await claimTill(db, c.get("member").companyId, { code: input.code, siteId: input.siteId, name: input.name });
    await log(c, "till.enrolled", { till: input.name, site: input.siteId });
    return c.json({ id: made.deviceId }, 201);
  });
  // National numbers go to a till only when someone who may read them says so, with the password again (ADR 0011). Whoever may
  // change devices could otherwise enrol a "till" of their own and read every number.
  app.put("/tills/:id/national-numbers", async (c) => {
    if (!allowed(c, "device", "write") || !allowed(c, "hr", "read")) return refuse(c);
    const input = await body<{ send?: unknown }>(c);
    if (typeof input.send !== "boolean") throw new InputError("Say whether this till receives national numbers.", "send");
    const again = passwordAgain(c);
    if (again) return again;
    if (!(await setTillNationalNumbers(db, c.get("member").companyId, c.req.param("id"), input.send)))
      return c.json({ error: "That till isn't enrolled any more." }, 404);
    await log(c, "till.national_numbers", { id: c.req.param("id"), send: input.send });
    return c.json({ ok: true });
  });
  app.delete("/tills/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const companyId = c.get("member").companyId;
    if (
      !(await listTills(db, companyId)).some((t) => t.id === c.req.param("id")) ||
      !(await revokeDevice(db, companyId, c.req.param("id")))
    )
      return c.json({ error: "That till isn't enrolled any more." }, 404);
    await log(c, "till.removed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
}
