import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { sendDueMail } from "../src/mail-service.ts";

/* Emailing an order to the supplier's order address: it goes only to the saved address, marks the order as sent, and is sent once. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let owner: string;
let app: ReturnType<typeof createApp>;
let plain: ReturnType<typeof createApp>;
const sent: { to: string; subject: string; text: string }[] = [];
const mailer = {
  async send(mail: { to: string; subject: string; text: string }) {
    sent.push(mail);
  },
  last: () => null,
};
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (a: typeof app, path: string, method = "GET", body?: unknown) =>
  a.request(`${BASE}/api/kitchen${path}`, {
    method,
    headers: { cookie: owner, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const json = async (res: Response, status = 200) => {
  expect(res.status, await res.clone().text()).toBeLessThan(300);
  void status;
  return res.json();
};
let auth: Auth;
const ids: Record<string, string> = {};
beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "o".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, mailer });
  plain = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro Zuid", slug: "bistro", country: "BE", currency: "EUR" },
  });
  await auth.api
    .setActiveOrganization({ headers: new Headers({ cookie: owner }), body: { organizationId: company!.id } })
    .catch(() => undefined);
  ids.vendor = (await json(await call(app, "/vendors", "POST", { name: "Miller", orderEmail: " orders@miller.example " }))).id;
  ids.flour = (
    await json(
      await call(app, "/ingredients", "POST", { name: "Flour", vendorId: ids.vendor, pack: { priceCents: 1250, qty: 25, unit: "kg" } }),
    )
  ).id;
}, 30_000);
afterAll(async () => {
  await db.close();
});

const draft = async (vendorId: string | null | undefined, a = app) =>
  (
    await json(
      await call(a, "/stock/orders", "POST", {
        vendorId,
        note: "Before 9",
        lines: [{ ingredientId: ids.flour, packs: 3, packQty: 25, packUnit: "kg" }],
      }),
    )
  ).id as string;

describe("emailing an order", () => {
  it("keeps one plain address on the supplier and refuses anything else", async () => {
    const vendors = await json(await call(app, "/vendors"));
    expect(vendors.find((v: { id: string }) => v.id === ids.vendor).orderEmail).toBe("orders@miller.example");
    for (const bad of ["not an address", "a@b.example, c@d.example", "Name <a@b.example>", "a@b.example\nBcc: x@y.example"]) {
      const res = await call(app, `/vendors/${ids.vendor}`, "PATCH", { orderEmail: bad });
      expect(res.status, bad).toBe(400);
    }
    expect((await call(app, `/vendors/${ids.vendor}`, "PATCH", { orderEmail: null })).status).toBeLessThan(300);
    expect((await call(app, `/vendors/${ids.vendor}`, "PATCH", { orderEmail: "orders@miller.example" })).status).toBeLessThan(300);
  });

  it("says whether mail can go out at all", async () => {
    expect(await json(await call(app, "/stock/orders-email"))).toEqual({ on: true });
    expect(await json(await call(plain, "/stock/orders-email"))).toEqual({ on: false });
  });

  it("queues the mail to the saved address, marks the order as sent by email, and sends it once", async () => {
    const id = await draft(ids.vendor);
    const o = await json(await call(app, `/stock/orders/${id}`));
    expect(o.vendorEmail).toBe("orders@miller.example");
    const done = await json(await call(app, `/stock/orders/${id}/email`, "POST", { to: "someone-else@example.com" }));
    expect(done.status).toBe("ordered");
    expect(done.sentVia).toBe("email");
    const total = await sendDueMail(db, mailer, () => {});
    expect(total.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("orders@miller.example");
    expect(sent[0]!.subject).toContain("Bistro Zuid");
    expect(sent[0]!.text).toContain("3 x 25 kg  Flour");
    expect(sent[0]!.text).toContain("Before 9");
    // Once ordered it cannot be mailed again.
    expect((await call(app, `/stock/orders/${id}/email`, "POST")).status).toBe(400);
    expect((await sendDueMail(db, mailer, () => {})).sent).toBe(0);
  });

  it("refuses an order whose supplier has no address, and a server with no mail host", async () => {
    await call(app, `/vendors/${ids.vendor}`, "PATCH", { orderEmail: null });
    const noAddress = await draft(ids.vendor);
    expect((await call(app, `/stock/orders/${noAddress}/email`, "POST")).status).toBe(400);
    await call(app, `/vendors/${ids.vendor}`, "PATCH", { orderEmail: "orders@miller.example" });
    const noHost = await draft(ids.vendor);
    expect((await call(plain, `/stock/orders/${noHost}/email`, "POST")).status).toBe(400);
    expect((await json(await call(app, `/stock/orders/${noHost}`))).status).toBe("draft");
    const noSupplier = await draft(null);
    expect((await call(app, `/stock/orders/${noSupplier}/email`, "POST")).status).toBe(400);
  });
});
