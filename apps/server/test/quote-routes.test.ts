import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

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

describe("the customer's page", () => {
  const page = (path: string, init?: RequestInit) => i.app.request(`${BASE}${path}`, init);
  const answer = (path: string, fields: Record<string, string>) =>
    page(`${path}/answer`, {
      method: "POST",
      headers: { origin: BASE, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });

  it("opens only after the quote was sent, shows the sent version without a cost, and takes the customer's yes once", async () => {
    expect(
      (await i.call("/quotes/seller", i.owner, "PUT", { name: "Chez Test", vatNumber: "be 0123.456.789", footer: "Pay by transfer." }))
        .status,
    ).toBe(200);
    expect(await json(await i.call("/quotes/seller", i.owner))).toMatchObject({ name: "Chez Test", vatNumber: "BE0123456789" });
    const contactId = (await json(await i.call("/quote-contacts", i.owner, "POST", { name: "Jan <b>Peeters</b>", language: "en" })))
      .id as string;
    const id = (await json(await i.call("/quotes", i.owner, "POST", quote({ contactId, note: "Hello <script>x</script>" })))).id as string;
    // Nothing to show before a version was sent.
    expect((await i.call(`/quotes/${id}/link`, i.owner, "POST")).status).toBe(400);
    expect((await i.call(`/quotes/${id}/send`, i.owner, "POST")).status).toBe(200);
    const made = await i.call(`/quotes/${id}/link`, i.owner, "POST");
    expect(made.status).toBe(201);
    const path = (await json<{ path: string }>(made)).path;
    expect(path).toMatch(/^\/api\/quote\/[\w-]+\.[\w-]{43}$/);
    expect(await json(await i.call(`/quotes/${id}/link`, i.owner))).toMatchObject({ exists: true });

    const shown = await page(path);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toContain("text/html");
    expect(shown.headers.get("x-robots-tag")).toContain("noindex");
    const html = await shown.text();
    expect(html).toContain("Chez Test");
    expect(html).toContain("Penne");
    expect(html).toContain("€330.00");
    expect(html).toContain("Pay by transfer.");
    // Words typed by people are escaped, and the page runs no script and costs nothing to show.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<b>Peeters");
    expect(html.toLowerCase()).not.toContain("cost");
    expect((await page("/api/quote-page.css")).status).toBe(200);

    expect((await answer(path, { answer: "accepted", name: "" })).status).toBe(400);
    const yes = await answer(path, { answer: "accepted", name: "Jan Peeters", message: "Thanks" });
    expect(yes.status).toBe(303);
    expect(await (await page(path)).text()).toContain("You accepted this quote.");
    expect((await answer(path, { answer: "declined", name: "Jan" })).status).toBe(400);
    expect((await json(await i.call(`/quotes/${id}`, i.owner))).status).toBe("accepted");
    expect((await json(await i.call(`/quotes/${id}`, i.owner))).answer).toMatchObject({ source: "link", name: "Jan Peeters" });

    // A new address ends the old one; so does taking it away or a wrong secret.
    const again = (await json<{ path: string }>(await i.call(`/quotes/${id}/link`, i.owner, "POST"))).path;
    expect((await page(path)).status).toBe(404);
    expect((await page(again)).status).toBe(200);
    expect((await page(`${path.slice(0, -3)}abc`)).status).toBe(404);
    expect((await i.call(`/quotes/${id}/link`, i.owner, "DELETE")).status).toBe(200);
    expect((await page(again)).status).toBe(404);
  });

  it("closes while the quotes switch is off, and an answer from another site is refused", async () => {
    const contactId = (await json(await i.call("/quote-contacts", i.owner, "POST", { name: "Li" }))).id as string;
    const id = (await json(await i.call("/quotes", i.owner, "POST", quote({ contactId })))).id as string;
    await i.call(`/quotes/${id}/send`, i.owner, "POST");
    const path = (await json<{ path: string }>(await i.call(`/quotes/${id}/link`, i.owner, "POST"))).path;
    const cross = await page(`${path}/answer`, {
      method: "POST",
      headers: { origin: "https://elsewhere.test", "content-type": "application/x-www-form-urlencoded" },
      body: "answer=accepted&name=Li",
    });
    expect(cross.status).toBe(403);
    expect((await i.call("/apps", i.owner, "PUT", { quotes: false })).status).toBe(200);
    expect((await page(path)).status).toBe(404);
    expect((await i.call("/apps", i.owner, "PUT", { quotes: true })).status).toBe(200);
    expect((await page(path)).status).toBe(200);
  });

  it("is made and removed only by people who may send quotes", async () => {
    const id = (await json<{ id: string }[]>(await i.call("/quotes", i.owner)))[0]!.id;
    for (const who of [i.cook, i.viewer]) expect((await i.call(`/quotes/${id}/link`, who, "POST")).status).toBe(403);
  });
});
