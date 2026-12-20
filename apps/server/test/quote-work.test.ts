import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* An accepted quote turned into drafts by a button (ADR 0038, phase Q3): planned batches, a parked order, supplier orders. */
let i: Install;
let siteId = "";
let pizza = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  expect((await i.call("/apps", i.owner, "PUT", { quotes: true })).status).toBe(200);
  const vendor = (await json<{ id: string }>(await i.call("/vendors", i.owner, "POST", { name: "Miller" }))).id;
  const flour = (
    await json<{ id: string }>(
      await i.call("/ingredients", i.owner, "POST", { name: "Flour", vendorId: vendor, pack: { priceCents: 3000, qty: 25, unit: "kg" } }),
    )
  ).id;
  const loc = (await json<{ id: string }>(await i.call("/stock/locations", i.owner, "POST", { name: "Dry store" }))).id;
  expect((await i.call("/stock/items", i.owner, "POST", { ingredientId: flour, unit: "kg", locationIds: [loc] })).status).toBe(201);
  const dough = (
    await json<{ id: string }>(
      await i.call("/recipes", i.owner, "POST", { name: "Dough", servings: 2, lines: [{ ingredientId: flour, qty: 500, unit: "g" }] }),
    )
  ).id;
  const made = await i.call("/menu", i.owner, "POST", {
    name: "Pizza",
    category: "Mains",
    prices: [{ channel: "dine_in", priceCents: 1200, vatPercent: 12 }],
    components: [{ recipeId: dough, qty: 1 }],
  });
  pizza = (await json<{ id: string }>(made)).id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

async function accepted(eventDay: string | null) {
  const contact = (await json<{ id: string }>(await i.call("/quote-contacts", i.owner, "POST", { name: "Eva" }))).id;
  const made = await i.call("/quotes", i.owner, "POST", {
    contactId: contact,
    siteId,
    audience: "private",
    service: "served",
    eventDay,
    eventMinute: 1140,
    validUntil: day(10),
    guests: 4,
    lines: [{ kind: "dish", menuItemId: pizza, qty: 4 }],
  });
  const id = (await json<{ id: string }>(made)).id;
  expect((await i.call(`/quotes/${id}/send`, i.owner, "POST")).status).toBe(200);
  expect((await i.call(`/quotes/${id}/answer`, i.owner, "POST", { answer: "accepted", name: "Eva" })).status).toBe(200);
  return id;
}

describe("turning an accepted quote into work", () => {
  it("shows what it would make, then makes drafts once", async () => {
    const id = await accepted(day(30));
    const preview = await json(await i.call(`/quotes/${id}/work`, i.owner));
    expect(preview).toMatchObject({ may: true, done: false, plans: [{ name: "Dough", servings: 4 }], parkedOrder: true });

    const res = await i.call(`/quotes/${id}/work`, i.owner, "POST");
    expect(res.status, await res.clone().text()).toBe(200);
    const made = await json(res);
    expect(made.planIds).toHaveLength(1);
    expect(made.orderId).toBeTruthy();
    // 4 servings of dough take 1 kg of flour: one 25 kg pack, from the one supplier.
    expect(made.supplierOrderIds).toHaveLength(1);

    const plans = await json(await i.call("/stock/production", i.owner));
    expect(plans.find((p: { id: string }) => p.id === made.planIds[0])).toMatchObject({ servings: 4, day: day(30), status: "planned" });
    const order = await json(await i.call(`/stock/orders/${made.supplierOrderIds[0]}`, i.owner));
    expect(order).toMatchObject({ status: "draft", vendorName: "Miller" });
    expect(order.lines).toHaveLength(1);
    const parked = await json(await i.call(`/orders/parked?siteId=${siteId}`, i.owner));
    expect(parked.orders.map((o: { id: string }) => o.id)).toContain(made.orderId);

    // The quote remembers; a second press makes nothing.
    expect((await json(await i.call(`/quotes/${id}`, i.owner))).work).toMatchObject({ orderId: made.orderId });
    expect((await i.call(`/quotes/${id}/work`, i.owner, "POST")).status).toBe(400);
    expect(await json(await i.call(`/quotes/${id}/work`, i.owner))).toMatchObject({ done: true });
  });

  it("needs an accepted quote with a day, and rights to plan and order", async () => {
    const noDay = await accepted(null);
    const r = await i.call(`/quotes/${noDay}/work`, i.owner, "POST");
    expect(r.status).toBe(400);
    expect((await json(r)).error).toMatch(/day of the event/);
    const contact = (await json<{ id: string }>(await i.call("/quote-contacts", i.owner, "POST", { name: "Bo" }))).id;
    const draft = (
      await json<{ id: string }>(
        await i.call("/quotes", i.owner, "POST", {
          contactId: contact,
          siteId,
          audience: "private",
          service: "served",
          lines: [{ kind: "free", name: "x", qty: 1, unitCents: 100, vatPercent: 6 }],
        }),
      )
    ).id;
    expect((await i.call(`/quotes/${draft}/work`, i.owner, "POST")).status).toBe(400);
    expect((await i.call(`/quotes/${noDay}/work`, i.cook, "POST")).status).toBe(403);
  });

  it("is closed while stock is off, and comes back with it", async () => {
    const id = await accepted(day(20));
    expect((await i.call("/apps", i.owner, "PUT", { stock: false })).status).toBe(200);
    const off = await i.call(`/quotes/${id}/work`, i.owner, "POST");
    expect(off.status).toBe(400);
    expect((await json(off)).error).toMatch(/Switch Stock on/);
    expect((await json(await i.call(`/quotes/${id}/work`, i.owner))).may).toBe(false);
    expect((await i.call("/apps", i.owner, "PUT", { stock: true })).status).toBe(200);
    expect((await i.call(`/quotes/${id}/work`, i.owner, "POST")).status).toBe(200);
  });
});
