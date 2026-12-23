import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/* The guest's own pages (ADR 0040, phase 2): join, the card with its QR, the choices, export and closing, with no sign-in. */
let i: Install;
let companyId: string;
let card = "";
beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 9).toString("base64")), { send: async () => {} });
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

  it("shows the points staff credited", async () => {
    const code = decodeURIComponent(card.split("/")[5]!);
    await i.call("/loyalty/credit", i.manager, "POST", { code, saleId: "s1", totalCents: 1000 });
    expect(await (await get(card)).text()).toContain("10 points");
  });

  it("takes a big reward only after the guest confirms it on their own page (L4)", async () => {
    const code = decodeURIComponent(card.split("/")[5]!);
    const staffRedeem = async (extra: Record<string, unknown> = {}) => {
      const r = await i.call("/loyalty/redeem", i.manager, "POST", { code, rewardId, ...extra });
      return { status: r.status, json: (await r.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const made = await i.call("/loyalty/rewards", i.owner, "POST", {
      name: "Big dessert",
      kind: "percent",
      percent: 100,
      cost: 4,
      unit: "points",
    });
    const rewardId = ((await made.json()) as { id: string }).id;
    // With the switch at 0 nothing changes: the reward is taken at once.
    expect((await i.call("/loyalty/program", i.owner, "PUT", { confirmFrom: 0 })).status).toBe(200);
    const plain = await staffRedeem();
    expect(plain.status).toBe(200);
    expect(plain.json.balance.points).toBe(6);
    await i.call("/loyalty/credit", i.manager, "POST", { code, saleId: "s-big", totalCents: 400 });
    expect((await i.call("/loyalty/program", i.owner, "PUT", { confirmFrom: 4 })).status).toBe(200);
    // A big reward is not taken: an ask is made and the balance stays.
    const first = await staffRedeem();
    expect(first.status).toBe(200);
    const askId = first.json.waiting.ask.id as string;
    expect(first.json.waiting.ask.state).toBe("waiting");
    expect(await (await get(card)).text()).toContain("10 points");
    // Staff cannot skip it: no ask id, an ask that is not yet confirmed, or a made-up one.
    expect((await staffRedeem({ askId })).status).toBe(400);
    expect((await staffRedeem({ askId: "nope" })).status).toBe(400);
    expect((await i.call(`/loyalty/asks/${askId}`, i.manager)).status).toBe(200);
    // The guest sees the question on their own page, and only the right address can answer it.
    const page = await (await get(card)).text();
    expect(page).toContain("Please confirm");
    expect(page).toContain("Big dessert");
    const wrong = card.slice(0, -1) + (card.endsWith("a") ? "b" : "a");
    expect((await post(`${wrong}/ask/${askId}/yes`, {})).status).toBe(404);
    expect((await staffRedeem({ askId })).status).toBe(400);
    expect(await (await post(`${card}/ask/${askId}/yes`, {})).text()).toContain("Thank you");
    expect(((await (await i.call(`/loyalty/asks/${askId}`, i.manager)).json()) as { state: string }).state).toBe("confirmed");
    // Now it goes through, once.
    const done = await staffRedeem({ askId });
    expect(done.status).toBe(200);
    expect(done.json.balance.points).toBe(6);
    expect((await staffRedeem({ askId })).status).toBe(400);
    // A "no" takes nothing, and an ask the staff member withdrew can no longer be confirmed.
    const second = (await staffRedeem()).json.waiting.ask.id as string;
    expect(await (await post(`${card}/ask/${second}/no`, {})).text()).toContain("Nothing was taken");
    expect((await staffRedeem({ askId: second })).status).toBe(400);
    const third = (await staffRedeem()).json.waiting.ask.id as string;
    expect((await i.call(`/loyalty/asks/${third}/cancel`, i.manager, "POST", {})).status).toBe(200);
    expect(await (await post(`${card}/ask/${third}/yes`, {})).text()).toContain("run out");
    // A new ask withdraws the one before it; an expired one cannot be used.
    const fourth = (await staffRedeem()).json.waiting.ask.id as string;
    const fifth = (await staffRedeem()).json.waiting.ask.id as string;
    expect(fifth).not.toBe(fourth);
    expect(await (await post(`${card}/ask/${fourth}/yes`, {})).text()).toContain("run out");
    await i.db.kysely
      .updateTable("loyalty_asks")
      .set({ expires_at: Date.now() - 1000 })
      .where("id", "=", fifth)
      .execute();
    expect(await (await post(`${card}/ask/${fifth}/yes`, {})).text()).toContain("run out");
    expect((await i.call("/loyalty/redeem", i.cook, "POST", { code, rewardId })).status).toBe(403);
    await i.call("/loyalty/program", i.owner, "PUT", { confirmFrom: 0 });
  });

  it("says special offers need an email address when the card has none", async () => {
    const text = await (await get(card)).text();
    expect(text).toContain("yours has none");
    expect(text).not.toContain("Send me special offers");
  });

  it("agrees to special offers only after the guest opens the link in the mail and presses the button (double opt-in)", async () => {
    const joined = await post(`/api/guest/join/${companyId}`, {
      firstName: "Lea",
      email: "lea@example.com",
      points: "yes",
      promotions: "yes",
    });
    expect(joined.status).toBe(303);
    const lea = joined.headers.get("location")!;
    // ticking the box agrees to nothing yet
    const waiting = await (await get(lea)).text();
    expect(waiting).toContain("We sent you a mail");
    expect(waiting).not.toContain("said yes to hearing");
    const rows = await i.db.kysely.selectFrom("mail_outbox").selectAll().where("kind", "=", "loyalty").execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.to_email).toBe("lea@example.com");
    expect(rows[0]!.subject).toContain("Confirm special offers");
    const link = /(https?:\/\/\S+\/api\/guest\/optin\/\S+)/.exec(rows[0]!.body)![1]!;
    const path = new URL(link).pathname;
    // a wrong secret and a scanner that only opens the link change nothing
    expect((await get(path.slice(0, -2) + "xx")).status).toBe(404);
    const preview = await get(path);
    expect(preview.status).toBe(200);
    expect(await preview.text()).toContain("Yes, send me special offers");
    expect(await (await get(lea)).text()).not.toContain("said yes to hearing");
    // asking again at once is told to wait, and sends no second mail
    expect(await (await post(`${lea}/promotions`, { on: "yes" })).text()).toContain("a moment ago");
    expect(await i.db.kysely.selectFrom("mail_outbox").select("id").where("kind", "=", "loyalty").execute()).toHaveLength(1);
    // the button is the second step
    const done = await post(path, {});
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("Thank you");
    expect(await (await get(lea)).text()).toContain("said yes to hearing about special offers");
    // the link works once
    expect((await post(path, {})).status).toBe(404);
    // stopping is one tap and needs no mail
    expect((await post(`${lea}/promotions`, { on: "no" })).status).toBe(303);
    expect(await (await get(lea)).text()).toContain("not getting special offers");
    // asking again from the card sends a new mail only after the wait
    await i.db.kysely.updateTable("loyalty_optins").set({ created_at: 1 }).execute();
    expect(await (await post(`${lea}/promotions`, { on: "yes" })).text()).toContain("We sent you a mail");
    expect(await i.db.kysely.selectFrom("mail_outbox").select("id").where("kind", "=", "loyalty").execute()).toHaveLength(2);
  });

  it("refuses to take special offers for a join without an email address", async () => {
    const r = await post(`/api/guest/join/${companyId}`, { firstName: "Max", points: "yes", promotions: "yes" });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("need your email address");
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
