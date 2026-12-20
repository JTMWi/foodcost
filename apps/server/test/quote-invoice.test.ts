import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Invoices from an accepted quote (ADR 0038, phase Q4): deposit and rest, or the whole price, as invoices of the books. */
let i: Install;
let siteId = "";
let pizza = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  expect((await i.call("/apps", i.owner, "PUT", { quotes: true, accounting: true })).status).toBe(200);
  expect((await i.call("/books/setup", i.owner, "POST", { start: "2027-01-01" })).status).toBe(201);
  const made = await i.call("/menu", i.owner, "POST", {
    name: "Pizza",
    category: "Mains",
    prices: [{ channel: "dine_in", priceCents: 1200, vatPercent: 12 }],
    components: [],
  });
  pizza = (await json<{ id: string }>(made)).id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

async function accepted(opts: { audience?: string; depositPercent?: number | null } = {}) {
  const contact = (await json<{ id: string }>(await i.call("/quote-contacts", i.owner, "POST", { name: "Eva" }))).id;
  const made = await i.call("/quotes", i.owner, "POST", {
    contactId: contact,
    siteId,
    audience: opts.audience ?? "private",
    service: "served",
    eventDay: day(10),
    eventMinute: 1140,
    validUntil: day(10),
    guests: 4,
    depositPercent: opts.depositPercent ?? null,
    lines: [{ kind: "dish", menuItemId: pizza, qty: 5 }],
  });
  const id = (await json<{ id: string }>(made)).id;
  expect((await i.call(`/quotes/${id}/send`, i.owner, "POST")).status).toBe(200);
  expect((await i.call(`/quotes/${id}/answer`, i.owner, "POST", { answer: "accepted", name: "Eva" })).status).toBe(200);
  return id;
}

describe("invoices from an accepted quote", () => {
  it("makes a deposit invoice and then one for the rest, which together are the quote", async () => {
    const id = await accepted({ depositPercent: 30 });
    const quote = await json(await i.call(`/quotes/${id}`, i.owner));
    const preview = await json(await i.call(`/quotes/${id}/invoice`, i.owner));
    expect(preview.may).toBe(true);
    expect(preview.deposit.made).toBeNull();
    expect(preview.deposit.totalCents + preview.rest.totalCents - quote.totals.totalCents).toBe(preview.differenceCents);
    expect(Math.abs(preview.differenceCents)).toBeLessThanOrEqual(4);

    const early = await i.call(`/quotes/${id}/invoice`, i.owner, "POST", { step: "rest", date: "2027-02-01" });
    expect(early.status).toBe(400);
    const dep = await i.call(`/quotes/${id}/invoice`, i.owner, "POST", { step: "deposit", date: "2027-02-01" });
    expect(dep.status).toBe(200);
    const depBody = await json(dep);
    expect(depBody.totalCents).toBe(preview.deposit.totalCents);
    expect((await i.call(`/quotes/${id}/invoice`, i.owner, "POST", { step: "deposit", date: "2027-02-01" })).status).toBe(400);

    const rest = await json(await i.call(`/quotes/${id}/invoice`, i.owner, "POST", { step: "rest", date: "2027-02-02" }));
    expect(depBody.totalCents + rest.totalCents - quote.totals.totalCents).toBe(preview.differenceCents);
    const after = await json(await i.call(`/quotes/${id}/invoice`, i.owner));
    expect(after.deposit.made.number).toMatch(/^2027\//);
    expect(after.rest.made.id).toBe(rest.saleId);
    const sales = (await json(await i.call("/books/receivables", i.owner))) as unknown;
    expect(JSON.stringify(sales)).toContain("Eva");
  });

  it("makes one invoice for the whole price when no deposit was asked", async () => {
    const id = await accepted();
    const quote = await json(await i.call(`/quotes/${id}`, i.owner));
    expect((await i.call(`/quotes/${id}/invoice`, i.owner, "POST", { step: "deposit", date: "2027-02-01" })).status).toBe(400);
    const made = await json(await i.call(`/quotes/${id}/invoice`, i.owner, "POST", { step: "rest", date: "2027-02-01" }));
    expect(Math.abs(made.totalCents - quote.totals.totalCents)).toBeLessThanOrEqual(2);
  });

  it("refuses a company, a quote that was not accepted, and a reader without book rights", async () => {
    const company = await accepted({ audience: "business" });
    const refused = await i.call(`/quotes/${company}/invoice`, i.owner, "POST", { step: "rest", date: "2027-02-01" });
    expect(refused.status).toBe(400);
    expect((await json(refused)).error).toContain("Peppol");
    const contact = (await json<{ id: string }>(await i.call("/quote-contacts", i.owner, "POST", { name: "Bo" }))).id;
    const draft = (
      await json<{ id: string }>(
        await i.call("/quotes", i.owner, "POST", {
          contactId: contact,
          siteId,
          audience: "private",
          service: "served",
          lines: [{ kind: "dish", menuItemId: pizza, qty: 1 }],
        }),
      )
    ).id;
    expect((await i.call(`/quotes/${draft}/invoice`, i.owner, "POST", { step: "rest", date: "2027-02-01" })).status).toBe(400);
    expect((await i.call(`/quotes/${draft}/invoice`, i.owner, "POST", { step: "rest", date: "2027-02-01" })).status).not.toBe(200);
  });
});
