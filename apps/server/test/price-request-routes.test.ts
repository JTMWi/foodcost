import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Price requests over the routes (ADR 0039, phase R1): a switch of their own on food costing, rights of their own, and a page that names one supplier only. */
let i: Install;
let siteId = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the price request routes", () => {
  it("belong to the requests switch, which stands on food costing", async () => {
    for (const p of ["/price-requests", "/price-requests/x/send"]) expect(appsOfPath(p), p).toEqual(["requests"]);
    expect(appsOfPath("/price-requests/x/orders")).toEqual(["requests", "stock"]);
    const off = await i.call("/price-requests", i.owner);
    expect(off.status).toBe(403);
    expect((await json(off)).appOff).toBe("requests");
    expect((await i.call("/apps", i.owner, "PUT", { requests: true })).status).toBe(200);
    expect((await i.call("/price-requests", i.owner)).status).toBe(200);
    expect((await i.call("/apps", i.owner, "PUT", { kitchen: false, shifts: true })).status).toBe(200);
    expect((await i.call("/price-requests", i.owner)).status).toBe(403);
    expect((await i.call("/apps", i.owner, "PUT", { kitchen: true })).status).toBe(200);
    expect((await i.call("/price-requests", i.owner)).status).toBe(200);
  });

  it("makes a request, hands each supplier a page of its own, and follows the answers", async () => {
    const v1 = (await json(await i.call("/vendors", i.owner, "POST", { name: "Bakery Supply", orderEmail: "orders@bakery.example" })))
      .id as string;
    const v2 = (await json(await i.call("/vendors", i.owner, "POST", { name: "Oil Co" }))).id as string;
    const flour = (await json(await i.call("/ingredients", i.owner, "POST", { name: "Flour", vendorId: v1 }))).id as string;
    const made = await i.call("/price-requests", i.owner, "POST", {
      siteId,
      title: "Winter order",
      replyBy: "2099-01-05",
      lines: [
        { ingredientId: flour, qty: 50, unit: "kg" },
        { name: "Olive oil", qty: 10, unit: "l", packNote: "5 l cans" },
      ],
      vendorIds: [v1, v2],
    });
    expect(made.status, await made.clone().text()).toBe(201);
    const id = (await json(made)).id as string;
    const got = await json(await i.call(`/price-requests/${id}`, i.owner));
    expect(got).toMatchObject({ status: "draft" });
    expect(got.lines[0]).toMatchObject({ name: "Flour", qty: 50, unit: "kg" });

    const page = await json(await i.call(`/price-requests/${id}/page/${v1}?language=en`, i.owner));
    expect(Object.keys(page).sort()).toEqual(
      ["email", "from", "language", "lines", "neededBy", "note", "number", "replyBy", "subject", "text", "title", "to"].sort(),
    );
    expect(page.to.name).toBe("Bakery Supply");
    expect(page.email).toBe("orders@bakery.example");
    expect(page.text).not.toContain("Oil Co");

    expect((await i.call(`/price-requests/${id}/send`, i.owner, "POST", { vendorIds: [v1], how: "mailto" })).status).toBe(200);
    expect((await i.call(`/price-requests/${id}/suppliers/${v1}`, i.owner, "PUT", { status: "answered" })).status).toBe(200);
    const after = await json(await i.call(`/price-requests/${id}`, i.owner));
    expect(after.status).toBe("sent");
    expect(after.suppliers.find((s: { vendorId: string }) => s.vendorId === v1).status).toBe("answered");
    expect((await i.call(`/price-requests/${id}`, i.owner, "DELETE")).status).toBe(400);
    const copy = await i.call(`/price-requests/${id}/copy`, i.owner, "POST");
    expect(copy.status).toBe(201);
    expect((await i.call(`/price-requests/${id}/close`, i.owner, "POST")).status).toBe(200);
    expect((await json(await i.call("/price-requests?status=closed", i.owner))).map((r: { id: string }) => r.id)).toEqual([id]);
  });

  it("types in answers, compares them and makes draft orders at the quoted pack and price", async () => {
    const v1 = (await json(await i.call("/vendors", i.owner, "POST", { name: "Mill A" }))).id as string;
    const v2 = (await json(await i.call("/vendors", i.owner, "POST", { name: "Mill B" }))).id as string;
    const flour = (await json(await i.call("/ingredients", i.owner, "POST", { name: "Rye flour" }))).id as string;
    const id = (
      await json(
        await i.call("/price-requests", i.owner, "POST", {
          siteId,
          title: "Flour",
          lines: [{ ingredientId: flour, qty: 100, unit: "kg" }],
          vendorIds: [v1, v2],
        }),
      )
    ).id as string;
    const lineId = (await json(await i.call(`/price-requests/${id}`, i.owner))).lines[0].id as string;
    // Not before it is out.
    expect((await i.call(`/price-requests/${id}/answers/${v1}`, i.owner, "PUT", { lines: [] })).status).toBe(400);
    await i.call(`/price-requests/${id}/send`, i.owner, "POST", { vendorIds: [v1, v2], how: "print" });
    const put = (v: string, body: unknown) => i.call(`/price-requests/${id}/answers/${v}`, i.owner, "PUT", body);
    expect(
      (
        await put(v1, {
          terms: { validUntil: "2099-01-31", deliveryCostCents: 1000 },
          lines: [{ lineId, packQty: 25, packUnit: "kg", packPriceCents: 3000 }],
        })
      ).status,
    ).toBe(200);
    expect((await put(v2, { lines: [{ lineId, packQty: 20, packUnit: "kg", packPriceCents: 2200 }] })).status).toBe(200);
    expect((await put(v2, { lines: [{ lineId, packQty: 20, packUnit: "bucket", packPriceCents: 2200 }] })).status).toBe(400);
    const saved = await json(await i.call(`/price-requests/${id}/answers/${v1}`, i.owner));
    expect(saved.terms).toMatchObject({ deliveryCostCents: 1000, validUntil: "2099-01-31" });
    const cmp = await json(await i.call(`/price-requests/${id}/compare`, i.owner));
    // 100 kg: Mill A 4 sacks x 30.00 = 120.00 + 10.00 delivery; Mill B 5 x 22.00 = 110.00, no delivery cost given.
    expect(cmp.bestSingle).toEqual({ vendorId: v2, totalCents: 11000 });
    expect(cmp.lines[0].offers.find((o: { vendorId: string }) => o.vendorId === v2).cheapest).toBe(true);

    const made = await i.call(`/price-requests/${id}/orders`, i.owner, "POST", {});
    expect(made.status, await made.clone().text()).toBe(201);
    const { orders } = await json(made);
    expect(orders).toHaveLength(1);
    const order = await json(await i.call(`/stock/orders/${orders[0].orderId}`, i.owner));
    expect(order).toMatchObject({ status: "draft", vendorId: v2 });
    expect(order.lines[0]).toMatchObject({ packs: 5, packQty: 20, packUnit: "kg", packPriceCents: 2200 });
    expect(order.note).toContain("From price request");
  });

  it("reads a supplier's quote file, proposes the answers and keeps the file as a paper", async () => {
    const v = (await json(await i.call("/vendors", i.owner, "POST", { name: "Quote Mill" }))).id as string;
    const id = (
      await json(
        await i.call("/price-requests", i.owner, "POST", {
          siteId,
          title: "From a file",
          lines: [
            { name: "Spelt flour", qty: 50, unit: "kg" },
            { name: "Saffron", qty: 1, unit: "each" },
          ],
          vendorIds: [v],
        }),
      )
    ).id as string;
    const send = (path: string, body: string, extra = "") =>
      i.app.request(`http://localhost:3000/api/kitchen${path}`, {
        method: "POST",
        headers: {
          cookie: i.owner,
          origin: "http://localhost:3000",
          "content-type": "application/octet-stream",
          "content-length": String(Buffer.byteLength(body)),
        },
        body: extra ? extra : body,
      });
    const csv =
      "Description;Quantity;Unit;Unit price;Total\nSpelt flour 25 kg;1;sack;31,50;31,50\nSea salt;1;kg;0,80;0,80\nTransport;1;;12,50;12,50\n";
    // Not before the request is out.
    expect((await send(`/price-requests/${id}/read/${v}?filename=q.csv`, csv)).status).toBe(400);
    await i.call(`/price-requests/${id}/send`, i.owner, "POST", { vendorIds: [v], how: "print" });
    const res = await send(`/price-requests/${id}/read/${v}?filename=q.csv`, csv);
    expect(res.status, await res.clone().text()).toBe(200);
    const out = await json(res);
    expect(out.proposals).toHaveLength(1);
    expect(out.proposals[0]).toMatchObject({ found: "Spelt flour 25 kg", packQty: 25, packUnit: "kg", packPriceCents: 3150 });
    expect(out.missing).toEqual(["Saffron"]);
    expect(out.unused).toEqual(["Sea salt"]);
    expect(out.deliveryCostCents).toBe(1250);
    // Reading saved no answer: that is the person's step.
    expect((await json(await i.call(`/price-requests/${id}/answers/${v}`, i.owner))).lines).toEqual([]);
    const lineId = out.proposals[0].lineId as string;
    expect(
      (
        await i.call(`/price-requests/${id}/answers/${v}`, i.owner, "PUT", {
          terms: { deliveryCostCents: out.deliveryCostCents },
          lines: [{ lineId, packQty: 25, packUnit: "kg", packPriceCents: 3150, source: "read" }],
        })
      ).status,
    ).toBe(200);
    const papers = await json(await i.call(`/vendors/${v}/papers`, i.owner));
    expect(papers).toHaveLength(1);
    expect(papers[0]).toMatchObject({ kind: "price_list", filename: "q.csv" });
    // Nobody without price rights reads files.
    expect(
      (
        await i.app.request(`http://localhost:3000/api/kitchen/price-requests/${id}/read/${v}`, {
          method: "POST",
          headers: { cookie: i.chef, origin: "http://localhost:3000", "content-length": "3" },
          body: "abc",
        })
      ).status,
    ).toBe(403);
  });

  it("puts the quoted prices on the price list only after a preview, once, and can be undone", async () => {
    const v = (await json(await i.call("/vendors", i.owner, "POST", { name: "Price Mill" }))).id as string;
    const flour = (
      await json(await i.call("/ingredients", i.owner, "POST", { name: "Durum flour", pack: { priceCents: 5000, qty: 25, unit: "kg" } }))
    ).id as string;
    const id = (
      await json(
        await i.call("/price-requests", i.owner, "POST", {
          siteId,
          title: "Use",
          lines: [{ ingredientId: flour, qty: 50, unit: "kg" }],
          vendorIds: [v],
        }),
      )
    ).id as string;
    const lineId = (await json(await i.call(`/price-requests/${id}`, i.owner))).lines[0].id as string;
    const use = (body: unknown, who = i.owner) => i.call(`/price-requests/${id}/use-prices`, who, "POST", body);
    // Not before it is out, and not before there is a priced answer.
    expect((await use({ dryRun: true })).status).toBe(400);
    await i.call(`/price-requests/${id}/send`, i.owner, "POST", { vendorIds: [v], how: "print" });
    expect((await use({ dryRun: true })).status).toBe(400);
    await i.call(`/price-requests/${id}/answers/${v}`, i.owner, "PUT", {
      lines: [{ lineId, packQty: 25, packUnit: "kg", packPriceCents: 4000 }],
    });
    const price = async () =>
      (await json<{ id: string; pack: { priceCents: number } }[]>(await i.call("/ingredients", i.owner))).find((x) => x.id === flour)!.pack
        .priceCents;
    const preview = await json(await use({ dryRun: true }));
    expect(preview).toMatchObject({ dryRun: true, summary: { ingredients: 1 } });
    expect(await price()).toBe(5000);
    expect((await use({}, i.chef)).status).toBe(403);
    const done = await use({});
    expect(done.status, await done.clone().text()).toBe(200);
    expect(await price()).toBe(4000);
    // A second press is refused unless it is asked for again.
    expect((await use({})).status).toBe(409);
    expect((await use({ again: true })).status).toBe(200);
  });

  it("refuses draft orders made twice unless asked again", async () => {
    const v = (await json(await i.call("/vendors", i.owner, "POST", { name: "Twice Mill" }))).id as string;
    const f = (await json(await i.call("/ingredients", i.owner, "POST", { name: "Barley flour" }))).id as string;
    const id = (
      await json(
        await i.call("/price-requests", i.owner, "POST", {
          siteId,
          title: "Twice",
          lines: [{ ingredientId: f, qty: 50, unit: "kg" }],
          vendorIds: [v],
        }),
      )
    ).id as string;
    const lineId = (await json(await i.call(`/price-requests/${id}`, i.owner))).lines[0].id as string;
    await i.call(`/price-requests/${id}/send`, i.owner, "POST", { vendorIds: [v], how: "print" });
    await i.call(`/price-requests/${id}/answers/${v}`, i.owner, "PUT", {
      lines: [{ lineId, packQty: 25, packUnit: "kg", packPriceCents: 4000 }],
    });
    expect((await i.call(`/price-requests/${id}/orders`, i.owner, "POST", {})).status).toBe(201);
    expect((await i.call(`/price-requests/${id}/orders`, i.owner, "POST", {})).status).toBe(409);
    expect((await i.call(`/price-requests/${id}/orders`, i.owner, "POST", { again: true })).status).toBe(201);
  });

  it("is for managers and owners only", async () => {
    expect((await i.call("/price-requests", i.manager)).status).toBe(200);
    for (const who of [i.cook, i.chef, i.help, i.viewer]) {
      expect((await i.call("/price-requests", who)).status).toBe(403);
      expect((await i.call("/price-requests", who, "POST", { siteId, title: "x" })).status).toBe(403);
    }
  });
});
