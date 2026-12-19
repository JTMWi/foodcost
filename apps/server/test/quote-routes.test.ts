import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Quotes over the routes (ADR 0038, phase Q1): a switch of their own, standing on food costing, and rights of their own. */
let i: Install;
let siteId = "";
let dishId = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  const water = (await json<{ id: string }>(await i.call("/ingredients", i.owner, "POST", { name: "Water" }))).id;
  const made = await i.call("/menu", i.owner, "POST", {
    name: "Penne",
    category: "Pasta",
    prices: [
      { channel: "dine_in", priceCents: 900, vatPercent: 12 },
      { channel: "takeaway", priceCents: 800, vatPercent: 6 },
    ],
    components: [{ ingredientId: water, qty: 100, unit: "ml" }],
  });
  dishId = (await json<{ id: string }>(made)).id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const quote = (over: Record<string, unknown> = {}) => ({
  siteId,
  audience: "private",
  service: "served",
  eventDay: "2099-06-01",
  validUntil: "2099-05-01",
  guests: 30,
  lines: [
    { kind: "dish", menuItemId: dishId, qty: 30 },
    { kind: "fee", name: "Waiter", qty: 1, unitCents: 6000, vatPercent: 21 },
  ],
  ...over,
});

describe("the quote routes", () => {
  it("belong to the quotes switch, which stands on food costing", async () => {
    for (const p of ["/quotes", "/quotes/x/send", "/quote-contacts"]) expect(appsOfPath(p), p).toEqual(["quotes"]);
    // Off until an owner chooses it, for everyone.
    for (const who of [i.owner, i.manager]) {
      const off = await i.call("/quotes", who);
      expect(off.status).toBe(403);
      expect((await json(off)).appOff).toBe("quotes");
    }
    expect((await i.call("/apps", i.owner, "PUT", { quotes: true })).status).toBe(200);
    expect((await i.call("/quotes", i.owner)).status).toBe(200);
    // With food costing off (shift planning stays), quotes are off whatever was chosen, and come back with it.
    expect((await i.call("/apps", i.owner, "PUT", { kitchen: false, shifts: true })).status).toBe(200);
    expect((await i.call("/quotes", i.owner)).status).toBe(403);
    expect((await i.call("/apps", i.owner, "PUT", { kitchen: true })).status).toBe(200);
    expect((await i.call("/quotes", i.owner)).status).toBe(200);
  });

  it("makes a quote from the menu, sends it, records the answer and copies it", async () => {
    const contact = await i.call("/quote-contacts", i.owner, "POST", { name: "Eva Peeters", language: "fr" });
    expect(contact.status).toBe(201);
    const contactId = (await json(contact)).id as string;
    const made = await i.call("/quotes", i.owner, "POST", quote({ contactId }));
    expect(made.status, await made.clone().text()).toBe(201);
    const id = (await json(made)).id as string;
    const got = await json(await i.call(`/quotes/${id}`, i.owner));
    // 30 x 9.00 (dine in, VAT in the price) + 60.00 for the waiter = 330.00.
    expect(got).toMatchObject({ status: "draft", audience: "private", language: "fr", totals: { totalCents: 33000 } });
    expect(got.lines[0]).toMatchObject({ name: "Penne", unitCents: 900, vatPercent: 12, lineCents: 27000 });
    expect("costCents" in got).toBe(true); // the owner reads costs

    // A takeaway quote starts from the takeaway price, without VAT for a business.
    const biz = await json(
      await i.call(
        `/quotes/${(await json(await i.call("/quotes", i.owner, "POST", quote({ contactId, audience: "business", service: "collected" })))).id}`,
        i.owner,
      ),
    );
    expect(biz.lines[0]).toMatchObject({ unitCents: 755, vatPercent: 6 }); // 8.00 with 6 % in it is 7.55 without

    const sent = await i.call(`/quotes/${id}/send`, i.owner, "POST");
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect(await json(sent)).toMatchObject({ version: 1 });
    const answered = await i.call(`/quotes/${id}/answer`, i.owner, "POST", { answer: "accepted", name: "Eva Peeters" });
    expect(answered.status, await answered.clone().text()).toBe(200);
    expect((await json(await i.call(`/quotes/${id}`, i.owner))).status).toBe("accepted");
    expect((await json(await i.call("/quotes?status=accepted", i.owner))).map((q: { id: string }) => q.id)).toEqual([id]);
    const copy = await i.call(`/quotes/${id}/copy`, i.owner, "POST");
    expect(copy.status).toBe(201);
    expect((await i.call(`/quotes/${id}`, i.owner, "PUT", quote({ contactId }))).status).toBe(400);
    expect((await i.call(`/quotes/${id}`, i.owner, "DELETE")).status).toBe(400);
  });

  it("is for managers and owners only: nobody kept from prices sees a quote", async () => {
    expect((await i.call("/quotes", i.manager)).status).toBe(200);
    for (const who of [i.cook, i.chef, i.help, i.viewer]) {
      expect((await i.call("/quotes", who)).status).toBe(403);
      expect((await i.call("/quote-contacts", who)).status).toBe(403);
      expect((await i.call("/quotes", who, "POST", quote())).status).toBe(403);
    }
  });
});
