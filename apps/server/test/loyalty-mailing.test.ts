import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/* Special offers by mail (ADR 0040, promotions): staff write one, only guests who confirmed get it, each with their own stop link. */
let i: Install;
let companyId: string;
beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 9).toString("base64")), { send: async () => {} });
  companyId = i.companyId;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const get = (path: string, language?: string) =>
  i.app.request(`${BASE}${path}`, language ? { headers: { "Accept-Language": language } } : {});
const post = (path: string, form: Record<string, string>) =>
  i.app.request(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
const send = async (path: string, who: string, method = "GET", body?: unknown) => {
  const r = await i.call(path, who, method, body);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test answers are read loosely
  return { status: r.status, json: (await r.json()) as Record<string, any> };
};
const mails = (kind = "loyalty") =>
  i.db.kysely.selectFrom("mail_outbox").selectAll().where("kind", "=", kind).orderBy("created_at").execute();

/** A guest who joined on the page and pressed the button in the confirmation mail. */
async function agreed(name: string, email: string, language?: string) {
  const joined = await i.app.request(`${BASE}/api/guest/join/${companyId}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(language ? { "Accept-Language": language } : {}) },
    body: new URLSearchParams({ firstName: name, email, points: "yes", promotions: "yes" }).toString(),
  });
  expect(joined.status).toBe(303);
  const row = (await mails()).find((m) => m.to_email === email)!;
  const link = /(https?:\/\/\S+\/api\/guest\/optin\/[^\s?]+(?:\?lang=\w+)?)/.exec(row.body)![1]!;
  const url = new URL(link);
  expect((await post(url.pathname + url.search, {})).status).toBe(200);
  return { card: joined.headers.get("location")!, confirmation: row };
}

describe("the confirmation mail follows the page's language", () => {
  it("is in Dutch for a guest on the Dutch page and still has a working link", async () => {
    const { confirmation } = await agreed("Lea", "lea@example.com", "nl-BE");
    expect(confirmation.subject).toMatch(/^Bevestig speciale aanbiedingen van /);
    expect(confirmation.body).toContain("Hoi Lea,");
    expect(confirmation.body).toContain("De link werkt 7 dagen.");
  });
});

describe("a mailing", () => {
  let lea = "";
  it("is refused to a cook, and sends nothing before the password is typed again", async () => {
    const tom = await agreed("Tom", "tom@example.com");
    lea = tom.card;
    const before = (await mails()).length;
    expect((await send("/loyalty/mailings", i.owner, "POST", { subject: "Hi", body: "Hello", language: "en" })).status).toBe(403);
    expect((await mails()).length).toBe(before);
    expect((await send("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
  });

  it("needs a subject, a message and a language", async () => {
    expect((await send("/loyalty/mailings", i.cook, "POST", { subject: "Hi", body: "Hello", language: "en" })).status).toBe(403);
    expect((await send("/loyalty/mailings", i.cook)).status).toBe(403);
    expect((await send("/loyalty/mailings", i.owner, "POST", { subject: "", body: "Hello", language: "en" })).status).toBe(400);
    expect((await send("/loyalty/mailings", i.owner, "POST", { subject: "Hi", body: "Hello", language: "de" })).status).toBe(400);
  });

  it("goes to the guests who confirmed, once each, with the words around it in the language chosen", async () => {
    const before = (await mails()).length;
    const state = await send("/loyalty/mailings", i.owner);
    expect(state.json).toMatchObject({ mailOn: true, audience: 2, mailings: [] });
    const sent = await send("/loyalty/mailings", i.owner, "POST", {
      subject: "Christmas menu",
      body: "Come and taste our new menu.",
      language: "fr",
    });
    expect(sent.status).toBe(201);
    expect(sent.json.sent).toBe(2);
    const rows = (await mails()).slice(before);
    expect(rows.map((r) => r.to_email).sort()).toEqual(["lea@example.com", "tom@example.com"]);
    const one = rows.find((r) => r.to_email === "lea@example.com")!;
    expect(one.subject).toBe("Christmas menu");
    expect(one.body).toContain("Salut Lea,");
    expect(one.body).toContain("Come and taste our new menu.");
    expect(one.body).toContain("Tu reçois ce mail parce que");
    expect(one.body).toMatch(/\/api\/guest\/stop\/\S+\?lang=fr/);
    const list = await send("/loyalty/mailings", i.owner);
    expect(list.json.mailings).toMatchObject([{ subject: "Christmas menu", recipients: 2, language: "fr" }]);
    expect(JSON.stringify(list.json)).not.toContain("example.com");
  });

  it("is stopped by a guest's own link: a scanner only sees a button, the button stops it, and only for that guest", async () => {
    const rows = (await mails()).filter((r) => r.subject === "Christmas menu");
    const mine = rows.find((r) => r.to_email === "lea@example.com")!;
    const link = new URL(/(https?:\/\/\S+\/api\/guest\/stop\/\S+)/.exec(mine.body)![1]!);
    const preview = await get(link.pathname + link.search);
    expect(preview.status).toBe(200);
    const text = await preview.text();
    expect(text).toContain("Arrêter les offres spéciales");
    expect(text).toContain('<html lang="fr">');
    expect(await (await get(lea)).text()).toContain("said yes to hearing about special offers"); // opening it stopped nothing
    expect((await get(link.pathname.slice(0, -2) + "xx")).status).toBe(404);
    const done = await post(link.pathname + link.search, {});
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("Tu ne recevras plus");
    // Tom's own card still says yes; Lea's link did nothing to it.
    expect((await send("/loyalty/mailings", i.owner)).json.audience).toBe(1);
    const next = await send("/loyalty/mailings", i.owner, "POST", { subject: "Second", body: "Another one.", language: "en" });
    expect(next.json.sent).toBe(1);
    expect((await mails()).filter((r) => r.subject === "Second").map((r) => r.to_email)).toEqual(["tom@example.com"]);
    // Pressing the same link again is harmless: the card is open and the offers are already off.
    expect((await post(link.pathname + link.search, {})).status).toBe(200);
  });
});
