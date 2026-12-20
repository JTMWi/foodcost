import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/* The guest's own pages (ADR 0040, phase 2): join, the card with its QR, the choices, export and closing, with no sign-in. */
let i: Install;
let companyId: string;
let card = "";
beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 9).toString("base64")));
  companyId = i.companyId;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const get = (path: string) => i.app.request(`${BASE}${path}`);
const post = (path: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
  i.app.request(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(form).toString(),
  });

describe("the join page", () => {
  it("shows the form with the two separate boxes, neither ticked, and the style file", async () => {
    const r = await get(`/api/guest/join/${companyId}`);
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).toContain('name="points"');
    expect(text).toContain('name="promotions"');
    expect(text).not.toContain("checked");
    expect(text).not.toContain("<script");
    expect((await get("/api/guest-page.css")).status).toBe(200);
  });

  it("gives the same plain 404 for a business that is unknown or has loyalty off", async () => {
    expect((await get("/api/guest/join/not-a-company")).status).toBe(404);
    await i.call("/apps", i.owner, "PUT", { loyalty: false });
    expect((await get(`/api/guest/join/${companyId}`)).status).toBe(404);
    await i.call("/apps", i.owner, "PUT", { loyalty: true });
  });

  it("refuses to join without the points box, and says why on the page", async () => {
    const r = await post(`/api/guest/join/${companyId}`, { firstName: "Noor" });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("agree to collect points");
  });

  it("joins and sends the guest to their own card", async () => {
    const r = await post(`/api/guest/join/${companyId}`, { firstName: "Noor", points: "yes" });
    expect(r.status).toBe(303);
    card = r.headers.get("location")!;
    expect(card).toMatch(new RegExp(`^/api/guest/card/${companyId}/FC1-`));
  });
});

describe("the guest's card", () => {
  it("shows the QR code, the code and the balance, and keeps no script", async () => {
    const r = await get(card);
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).toContain("<svg");
    expect(text).toContain("FC1-");
    expect(text).toContain("0 points");
    expect(text).not.toContain("<script");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("is 404 for a wrong key, however close", async () => {
    const wrong = card.slice(0, -1) + (card.endsWith("a") ? "b" : "a");
    expect((await get(wrong)).status).toBe(404);
    expect((await get(card.replace("/FC1-", "/FC1-0"))).status).toBe(404);
  });

  it("shows the points a counter credited", async () => {
    const code = decodeURIComponent(card.split("/")[5]!);
    await i.call("/loyalty/credit", i.manager, "POST", { code, saleId: "s1", totalCents: 1000 });
    expect(await (await get(card)).text()).toContain("10 points");
  });

  it("switches special offers on and off as a separate choice", async () => {
    expect((await post(`${card}/promotions`, { on: "yes" })).status).toBe(303);
    expect(await (await get(card)).text()).toContain("said yes to hearing about special offers");
    await post(`${card}/promotions`, { on: "no" });
    expect(await (await get(card)).text()).toContain("not getting special offers");
  });

  it("exports what is kept, then closes the card only with the box ticked", async () => {
    const out = await get(`${card}/export`);
    expect(out.status).toBe(200);
    const data = (await out.json()) as { guest: { firstName: string }; consents: { purpose: string }[] };
    expect(data.guest.firstName).toBe("Noor");
    expect(data.consents.map((c) => c.purpose)).toContain("points");
    const notSure = await post(`${card}/erase`, {});
    expect(await notSure.text()).toContain("Tick the box");
    expect((await get(card)).status).toBe(200);
    const done = await post(`${card}/erase`, { sure: "yes" });
    expect(done.status).toBe(200);
    expect((await get(card)).status).toBe(404);
  });
});

describe("the join QR", () => {
  it("is an image of the public join address and nothing else", async () => {
    const r = await get(`/api/guest/join-qr/${companyId}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/svg+xml");
    expect((await get("/api/guest/join-qr/nope")).status).toBe(404);
  });
});
