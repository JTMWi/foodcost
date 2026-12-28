import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";
import { guestLang } from "../src/loyalty-page-texts.ts";

/* The guest's pages in English, Dutch and French: the phone's language, a tapped link, and nothing stored about the guest. */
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
const post = (path: string, form: Record<string, string>, language?: string) =>
  i.app.request(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(language ? { "Accept-Language": language } : {}) },
    body: new URLSearchParams(form).toString(),
  });

describe("choosing the language", () => {
  it("takes the phone's list in its own order, a tapped link first, and English when nothing fits", () => {
    expect(guestLang(undefined, "nl-BE,nl;q=0.9,en;q=0.5")).toEqual({ lang: "nl", chosen: false });
    expect(guestLang(undefined, "de;q=0.9, fr-CA;q=0.8, en;q=0.2")).toEqual({ lang: "fr", chosen: false });
    expect(guestLang(undefined, "en;q=0.3, nl;q=0.9")).toEqual({ lang: "nl", chosen: false });
    expect(guestLang(undefined, "nl;q=0")).toEqual({ lang: "en", chosen: false });
    expect(guestLang(undefined, "de, ja")).toEqual({ lang: "en", chosen: false });
    expect(guestLang(undefined, undefined)).toEqual({ lang: "en", chosen: false });
    expect(guestLang("fr", "nl")).toEqual({ lang: "fr", chosen: true });
    expect(guestLang("klingon", "nl")).toEqual({ lang: "nl", chosen: false });
  });
});

describe("the pages in another language", () => {
  let card = "";

  it("shows the join page in Dutch for a Dutch phone, with links to the other languages and no stored choice", async () => {
    const r = await get(`/api/guest/join/${companyId}`, "nl-BE,nl;q=0.9");
    expect(r.status).toBe(200);
    expect(r.headers.get("vary")).toContain("Accept-Language");
    expect(r.headers.get("set-cookie")).toBeNull();
    const text = await r.text();
    expect(text).toContain('<html lang="nl">');
    expect(text).toContain("Mijn kaart maken");
    expect(text).toContain(`href="/api/guest/join/${companyId}?lang=fr"`);
    expect(text).toContain(`href="/api/guest/join/${companyId}?lang=en"`);
    expect(text).not.toContain("<script");
  });

  it("lets a tapped link win over the phone, and keeps the choice in the form and the redirect", async () => {
    const fr = await (await get(`/api/guest/join/${companyId}?lang=fr`, "nl")).text();
    expect(fr).toContain('<html lang="fr">');
    expect(fr).toContain("Obtenir ma carte");
    expect(fr).toContain(`action="/api/guest/join/${companyId}?lang=fr"`);
    const en = await (await get(`/api/guest/join/${companyId}?lang=en`, "nl")).text();
    expect(en).toContain("Get my card");
    const joined = await post(`/api/guest/join/${companyId}?lang=fr`, { firstName: "Lea", points: "yes" }, "nl");
    expect(joined.status).toBe(303);
    card = joined.headers.get("location")!;
    expect(card).toContain("?lang=fr");
  });

  it("draws the card in French, and its forms stay in French", async () => {
    const text = await (await get(card)).text();
    expect(text).toContain("Montre ceci à la caisse");
    expect(text).toContain("0 points");
    expect(text).toContain("Fermer ma carte");
    expect(text).toMatch(/action="[^"]+\/erase\?lang=fr"/);
    const path = card.split("?")[0]!;
    expect(await (await get(`${path}?lang=nl`)).text()).toContain("Laat dit aan de kassa zien");
  });

  it("answers a closing mistake and the card's end in the guest's language", async () => {
    const path = card.split("?")[0]!;
    expect(await (await post(`${path}/erase?lang=nl`, {})).text()).toContain("Vink het vakje aan");
    const done = await post(`${path}/erase?lang=nl`, { sure: "yes" });
    expect(await done.text()).toContain("Je kaart is gesloten");
  });

  it("says a wrong address in the guest's language, with the same 404", async () => {
    const r = await get("/api/guest/join/not-a-company", "fr-BE");
    expect(r.status).toBe(404);
    expect(await r.text()).toContain("Cette adresse n'est pas valide");
  });
});
