import type { Context, Hono } from "hono";
import type { BlockList } from "node:net";
import qrcode from "qrcode-generator";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, withCompany, type Db, type Sealer } from "@foodcost/db";
import {
  answerAsk,
  balanceOf,
  confirmOptIn,
  stopLinkValid,
  stopOffers,
  consentsOf,
  eraseGuest,
  exportGuest,
  getProgram,
  guestOfKey,
  joinGuest,
  listRewards,
  OPTIN_DAYS,
  optinState,
  optinWaiting,
  startOptIn,
  waitingAsk,
  withdrawConsent,
} from "@foodcost/loyalty";
import { queueMail } from "@foodcost/roster";
import { clientIp } from "./client-ip.ts";
import { googleSaveLink, walletSigner } from "./loyalty-wallet.ts";
import { optinMail } from "./loyalty-mail-texts.ts";
import { GUEST_LANGS, GUEST_LANG_NAMES, guestHtml, guestLang, guestText, type GuestKey, type GuestLang } from "./loyalty-page-texts.ts";

/**
 * The guest's own pages (ADR 0040, phase 2), the same idea as the quote page (ADR 0038): no sign-in and no script; the secret in the
 * address is the key. `/api/guest/join/<business>` is the page a poster or a till slip points at; `/api/guest/card/<business>/<code>/<key>`
 * is the guest's own card with its QR code, balance and choices. An unknown, replaced or closed card gets the same plain 404, one client
 * address may ask only so often, and joining is limited more tightly still. Nothing here shows what a guest bought, because nothing keeps it.
 */
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  // The words depend on the phone's language, so a shared cache must not mix them up.
  Vary: "Accept-Language",
};

// These routes read no session variable, so any app environment fits (app.ts has its own, apart from the kitchen routes).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const esc = (v: unknown): string =>
  String(v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export const GUEST_PAGE_CSS = `
:root{color-scheme:light dark;--ink:#1d1b18;--paper:#fbfaf7;--line:#d9d4c9;--soft:#6a655b;--brand:#2b5d3a;--on-brand:#fff;--bad:#9b2c2c}
@media (prefers-color-scheme:dark){:root{--ink:#f1eee6;--paper:#171614;--line:#3a3731;--soft:#a9a398;--brand:#8bc79b;--on-brand:#10200f;--bad:#f0a0a0}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:30rem;margin:0 auto;padding:1.5rem 1rem 4rem}
h1{font-size:1.5rem;margin:.2rem 0}
h2{font-size:1.1rem;margin:1.8rem 0 .5rem}
p,li{color:var(--ink)}
.soft{color:var(--soft)}
.card{border:1px solid var(--line);border-radius:.8rem;padding:1rem;margin:1rem 0;text-align:center}
.card svg{width:min(15rem,70vw);height:auto;border-radius:.4rem}
.code{font:600 1.1rem ui-monospace,monospace;letter-spacing:.05em;margin:.4rem 0}
.big{font-size:2.2rem;font-weight:700;margin:.2rem 0}
form{display:grid;gap:.8rem;margin:1rem 0}
label{display:grid;gap:.25rem;font-weight:600}
label.tick{display:flex;gap:.6rem;align-items:flex-start;font-weight:400}
label.tick input{margin-top:.3rem}
input[type=text],input[type=email],input[type=date]{font:inherit;padding:.6rem;border:1px solid var(--line);border-radius:.4rem;background:var(--paper);color:var(--ink)}
button,.button{font:inherit;font-weight:600;padding:.65rem 1rem;border-radius:.4rem;border:1px solid var(--brand);background:var(--brand);color:var(--on-brand);cursor:pointer;text-decoration:none;display:inline-block;text-align:center}
button.second,.button.second{background:transparent;color:var(--brand)}
button.danger{background:transparent;border-color:var(--bad);color:var(--bad)}
.error{border:1px solid var(--bad);color:var(--bad);border-radius:.4rem;padding:.6rem .8rem}
ul.rewards{list-style:none;padding:0;margin:.5rem 0}
ul.rewards li{display:flex;justify-content:space-between;gap:1rem;padding:.4rem 0;border-bottom:1px solid var(--line)}
nav.langs{margin:2.5rem 0 0;text-align:center;color:var(--soft)}
nav.langs a{color:var(--brand);margin:0 .4rem}
nav.langs span{margin:0 .4rem;font-weight:700}
`;

/** The language of one request, and whether the guest chose it by a link (then the choice is carried to the next page). */
type Lg = { lang: GuestLang; chosen: boolean };
const langOf = (c: Context): Lg => guestLang(c.req.query("lang"), c.req.header("accept-language"));
/** What goes after a page address so the next page keeps the language: nothing for the English default nobody asked for. */
const keep = (g: Lg) => (g.chosen || g.lang !== "en" ? `?lang=${g.lang}` : "");

/** `switchTo` is the plain address of this page: the three links go to it with `?lang=`. A page with no address of its own has no links. */
const page = (g: Lg, title: string, inner: string, switchTo: string | null = null) =>
  `<!doctype html><html lang="${g.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/api/guest-page.css"></head><body><main>${inner}${
    switchTo
      ? `<nav class="langs" aria-label="${esc(guestText(g.lang, "language"))}">${GUEST_LANGS.map((l) =>
          l === g.lang
            ? `<span lang="${l}" aria-current="true">${esc(GUEST_LANG_NAMES[l])}</span>`
            : `<a lang="${l}" hreflang="${l}" href="${esc(switchTo)}?lang=${l}">${esc(GUEST_LANG_NAMES[l])}</a>`,
        ).join("")}</nav>`
      : ""
  }</main></body></html>`;

const qrSvg = (data: string): string => {
  const q = qrcode(0, "M");
  q.addData(data);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
};

export function loyaltyPageRoutes(
  app: Hono<Any>,
  deps: {
    db: Db;
    startApp: StartApp;
    sealer: Sealer | null;
    baseURL: string;
    trustedProxies: BlockList | null;
    /** Whether this install can send mail. Without it special offers are not offered at all: the second step could never be taken. */
    mailOn?: boolean;
  },
) {
  const { db, startApp, sealer, baseURL, trustedProxies } = deps;
  const mailOn = deps.mailOn === true;
  const asks = new Map<string, { at: number; n: number }>();
  const joins = new Map<string, { at: number; n: number }>();
  const limited = (c: Context, seen: Map<string, { at: number; n: number }>, window: number, most: number): boolean => {
    const ip = clientIp(c, trustedProxies) ?? "unknown";
    const now = Date.now();
    const s = seen.get(ip);
    if (!s || now - s.at > window) seen.set(ip, { at: now, n: 1 });
    else if (++s.n > most) return true;
    if (seen.size > 5000) for (const [k, v] of seen) if (now - v.at > window) seen.delete(k);
    return false;
  };
  const tooMany = (c: Context) => limited(c, asks, 60_000, 60);
  const slow = (c: Context) => c.text(guestText(langOf(c).lang, "tooMany"), 429, { "Retry-After": "60", Vary: "Accept-Language" });
  const miss = (c: Context) =>
    c.text(guestText(langOf(c).lang, "notValid"), 404, {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      Vary: "Accept-Language",
    });
  const html = (body: string, status: 200 | 400 | 404 = 200) => new Response(body, { status, headers: HEADERS });

  app.get("/api/guest-page.css", (c) =>
    c.body(GUEST_PAGE_CSS, 200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=3600" }),
  );

  /** Whether this business runs loyalty, and its name; null for anything else, the same for every reason. */
  const business = async (companyId: string) => {
    if (!/^[\w-]{8,64}$/.test(companyId)) return null;
    const row = await db.kysely.selectFrom("companies").select(["id", "name"]).where("id", "=", companyId).executeTakeFirst();
    if (!row) return null;
    const on = await withCompany(db, row.id, async (s) => (await getCompanyApps(s, startApp)).loyalty).catch(() => false);
    return on ? { id: row.id, name: row.name } : null;
  };

  const cardAddress = (companyId: string, code: string, key: string) =>
    `/api/guest/card/${encodeURIComponent(companyId)}/${encodeURIComponent(code)}/${encodeURIComponent(key)}`;
  const joinAddress = (companyId: string) => `/api/guest/join/${encodeURIComponent(companyId)}`;
  const optinAddress = (companyId: string, token: string) =>
    `/api/guest/optin/${encodeURIComponent(companyId)}/${encodeURIComponent(token)}`;

  /** The QR a poster carries: only this install's public join address. */
  app.get("/api/guest/join-qr/:companyId", async (c) => {
    if (tooMany(c)) return slow(c);
    const b = await business(c.req.param("companyId"));
    if (!b) return miss(c);
    return c.body(qrSvg(`${baseURL}/api/guest/join/${b.id}`), 200, { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" });
  });

  /** Starts the second step of agreeing to special offers: a link goes to the address on the card, and nothing is agreed until it is opened. */
  const askForOffers = async (b: { id: string; name: string }, guestId: string, lang: GuestLang) => {
    if (!mailOn || !sealer) throw new InputError(guestText(lang, "offersUnavailable"));
    await withCompany(db, b.id, async (s) => {
      const m = await startOptIn(s, sealer, guestId);
      const mail = optinMail(lang, {
        business: b.name,
        firstName: m.firstName,
        link: `${baseURL}${optinAddress(b.id, m.token)}${lang === "en" ? "" : `?lang=${lang}`}`,
        days: OPTIN_DAYS,
      });
      await queueMail(s, {
        staffId: null,
        to: m.email,
        subject: mail.subject,
        body: mail.body,
        kind: "loyalty",
        key: `loyalty-optin:${m.token.slice(0, 16)}`,
      });
    });
  };

  const joinPage = async (
    g: Lg,
    b: { id: string; name: string },
    error: string | null,
    typed: Record<string, string> = {},
    status: 200 | 400 = 200,
  ) => {
    const program = await withCompany(db, b.id, (s) => getProgram(s));
    const h = (key: GuestKey, vars: Record<string, string | number> = {}) => guestHtml(g.lang, key, vars);
    const ask = (mode: string, name: string, label: GuestKey, type: string) =>
      mode === "off"
        ? ""
        : `<label>${h(label)}${mode === "optional" ? ` ${h("optional")}` : ""}<input type="${type}" name="${name}" value="${esc(typed[name] ?? "")}"${mode === "required" ? " required" : ""} autocomplete="${name === "email" ? "email" : name === "firstName" ? "given-name" : "bday"}"></label>`;
    return html(
      page(
        g,
        guestText(g.lang, "joinTitle", { name: b.name }),
        `<h1>${esc(b.name)}</h1><p class="soft">${h("joinIntro")}</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
<form method="post" action="${esc(joinAddress(b.id))}${keep(g)}">
${ask(program.firstNameMode, "firstName", "firstName", "text")}
${ask(program.emailMode, "email", "email", "email")}
${ask(program.birthDateMode, "birthDate", "birthDate", "date")}
<label class="tick"><input type="checkbox" name="points" value="yes" required>${h("agreePoints", { name: b.name })}</label>
${
  mailOn && program.emailMode !== "off"
    ? `<label class="tick"><input type="checkbox" name="promotions" value="yes">${h("agreePromo", { name: b.name })}</label>`
    : ""
}
<p class="soft">${h("ageNote", { age: 16 })}</p>
<div class="buttons"><button type="submit">${h("getCard")}</button></div>
</form>`,
        joinAddress(b.id),
      ),
      status,
    );
  };

  app.get("/api/guest/join/:companyId", async (c) => {
    if (tooMany(c)) return slow(c);
    const b = await business(c.req.param("companyId"));
    return b ? joinPage(langOf(c), b, null) : miss(c);
  });

  app.post("/api/guest/join/:companyId", async (c) => {
    if (tooMany(c)) return slow(c);
    const g = langOf(c);
    if (limited(c, joins, 3_600_000, 10))
      return c.text(guestText(g.lang, "tooManyCards"), 429, { "Retry-After": "3600", Vary: "Accept-Language" });
    const b = await business(c.req.param("companyId"));
    if (!b) return miss(c);
    if (!sealer) return miss(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const val = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : "");
    const typed = { firstName: val("firstName"), email: val("email"), birthDate: val("birthDate") };
    try {
      const joined = await withCompany(db, b.id, (s) =>
        joinGuest(s, sealer, { ...typed, points: val("points") === "yes", promotions: mailOn && val("promotions") === "yes", how: "page" }),
      );
      // The card is made either way; a failed mail only means the guest asks again on the card.
      if (joined.promotionsAsked) await askForOffers(b, joined.guestId, g.lang).catch(() => null);
      return c.redirect(cardAddress(b.id, joined.code, joined.key) + keep(g), 303);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return joinPage(g, b, e.message, typed, 400);
    }
  });

  /** The guest of this address, or null. */
  const open = async (companyId: string, code: string, key: string) => {
    const b = await business(companyId);
    if (!b) return null;
    const guestId = await withCompany(db, b.id, (s) => guestOfKey(s, code, key)).catch(() => null);
    return guestId ? { b, guestId } : null;
  };

  const cardPage = async (
    lg: Lg,
    g: { b: { id: string; name: string }; guestId: string },
    code: string,
    key: string,
    notice: string | null,
  ) => {
    const data = await withCompany(db, g.b.id, async (s) => ({
      program: await getProgram(s),
      balance: await balanceOf(s, g.guestId),
      rewards: await listRewards(s, true),
      consent: await consentsOf(s, g.guestId),
      wallet: await walletSigner(s, sealer),
      ask: await waitingAsk(s, g.guestId),
      optin: await optinState(s, g.guestId),
    }));
    const plain = cardAddress(g.b.id, code, key);
    const here = esc(plain);
    const q = keep(lg);
    const h = (k: GuestKey, vars: Record<string, string | number> = {}) => guestHtml(lg.lang, k, vars);
    const { program, balance, rewards, consent, wallet, ask, optin } = data;
    const asked = ask ? rewards.find((r) => r.id === ask.rewardId) : null;
    const walletLink = wallet ? googleSaveLink(wallet, g.b.id, code) : null;
    return html(
      page(
        lg,
        guestText(lg.lang, "cardTitle", { name: g.b.name }),
        `<h1>${esc(g.b.name)}</h1>
${notice ? `<p role="status">${esc(notice)}</p>` : ""}
<div class="card">${qrSvg(code)}<p class="code">${esc(code)}</p><p class="soft">${h("showAtTill")}</p>${
          walletLink ? `<p><a class="button second" href="${esc(walletLink)}">${h("addWallet")}</a></p>` : ""
        }</div>
<p class="soft">${h("keepPage")}</p>
${
  ask && asked
    ? `<div class="card"><h2>${h("confirmH")}</h2><p>${h("confirmText", { name: g.b.name, reward: asked.name, cost: asked.cost, unit: asked.unit })}</p>
<form method="post" action="${here}/ask/${esc(encodeURIComponent(ask.id))}/yes${q}"><div class="buttons"><button type="submit">${h("yesUse", { cost: asked.cost, unit: asked.unit })}</button></div></form>
<form method="post" action="${here}/ask/${esc(encodeURIComponent(ask.id))}/no${q}"><div class="buttons"><button class="second" type="submit">${h("noNotMe")}</button></div></form></div>`
    : ""
}
<h2>${h("yourPoints")}</h2>
<p class="big">${h("points", { points: balance.points })}${program.stampsOn ? ` · ${h("stamps", { stamps: balance.stamps, goal: program.stampGoal })}` : ""}</p>
${
  rewards.length
    ? `<ul class="rewards">${rewards.map((r) => `<li><span>${esc(r.name)}</span><span>${esc(r.cost)} ${esc(r.unit)}</span></li>`).join("")}</ul>`
    : `<p class="soft">${h("noRewards")}</p>`
}
<h2>${h("yourChoices")}</h2>
${
  consent.promotions
    ? `<form method="post" action="${here}/promotions${q}"><input type="hidden" name="on" value="no">
<p>${h("offersYes")}</p>
<div class="buttons"><button class="second" type="submit">${h("stopOffers")}</button></div></form>`
    : !mailOn
      ? ""
      : optin.pending
        ? `<form method="post" action="${here}/promotions${q}"><input type="hidden" name="on" value="yes">
<p>${h("mailWaiting")}</p>
<div class="buttons"><button class="second" type="submit">${h("sendAgain")}</button></div></form>
<form method="post" action="${here}/promotions${q}"><input type="hidden" name="on" value="no"><div class="buttons"><button class="second" type="submit">${h("noOffers")}</button></div></form>`
        : optin.hasEmail
          ? `<form method="post" action="${here}/promotions${q}"><input type="hidden" name="on" value="yes">
<p>${h("offersNo")}</p>
<div class="buttons"><button class="second" type="submit">${h("sendOffers")}</button></div></form>`
          : `<p class="soft">${h("offersNoEmail")}</p>`
}
<p><a class="button second" href="${here}/export">${h("download")}</a></p>
<h2>${h("closeH")}</h2>
<p class="soft">${h("closeText")}</p>
<form method="post" action="${here}/erase${q}"><label class="tick"><input type="checkbox" name="sure" value="yes" required>${h("closeSure")}</label>
<div class="buttons"><button class="danger" type="submit">${h("closeBtn")}</button></div></form>`,
        plain,
      ),
    );
  };

  app.get("/api/guest/card/:companyId/:code/:key", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key } = c.req.param();
    const g = await open(companyId, code, key);
    return g ? cardPage(langOf(c), g, code, key, null) : miss(c);
  });

  /** The guest's answer to a big reward's ask (L4). Only the card's own secret address can answer, and only its own waiting ask. */
  app.post("/api/guest/card/:companyId/:code/:key/ask/:askId/:answer", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key, askId, answer } = c.req.param();
    const g = await open(companyId, code, key);
    if (!g || (answer !== "yes" && answer !== "no")) return miss(c);
    const lg = langOf(c);
    try {
      await withCompany(db, g.b.id, (s) => answerAsk(s, g.guestId, askId, answer === "yes"));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return cardPage(lg, g, code, key, e.message);
    }
    return cardPage(lg, g, code, key, guestText(lg.lang, answer === "yes" ? "askYes" : "askNo"));
  });

  app.post("/api/guest/card/:companyId/:code/:key/promotions", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key } = c.req.param();
    const g = await open(companyId, code, key);
    if (!g) return miss(c);
    const lg = langOf(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    if (form.on !== "yes") {
      await withCompany(db, g.b.id, (s) => withdrawConsent(s, g.guestId, "promotions", "page"));
      return c.redirect(cardAddress(g.b.id, code, key) + keep(lg), 303);
    }
    if (limited(c, joins, 3_600_000, 20))
      return c.text(guestText(lg.lang, "tooManyMails"), 429, { "Retry-After": "3600", Vary: "Accept-Language" });
    try {
      await askForOffers(g.b, g.guestId, lg.lang);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return cardPage(lg, g, code, key, e.message);
    }
    return cardPage(lg, g, code, key, guestText(lg.lang, "promoSent"));
  });

  const gone = (lg: Lg) => `<p>${guestHtml(lg.lang, "gone")}</p>`;

  /** The link in the mail. Opening it only shows a button, so a mail scanner that fetches links agrees to nothing. */
  app.get("/api/guest/optin/:companyId/:token", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, token } = c.req.param();
    const b = await business(companyId);
    if (!b) return miss(c);
    const lg = langOf(c);
    const title = guestText(lg.lang, "optinTitle", { name: b.name });
    const waiting = await withCompany(db, b.id, (s) => optinWaiting(s, token));
    if (!waiting) return html(page(lg, title, `<h1>${esc(b.name)}</h1>${gone(lg)}`, optinAddress(b.id, token)), 404);
    return html(
      page(
        lg,
        title,
        `<h1>${esc(b.name)}</h1><p>${guestHtml(lg.lang, "optinAsk", { name: b.name })}</p>
<form method="post" action="${esc(optinAddress(b.id, token))}${keep(lg)}"><div class="buttons"><button type="submit">${guestHtml(lg.lang, "optinBtn")}</button></div></form>`,
        optinAddress(b.id, token),
      ),
    );
  });

  app.post("/api/guest/optin/:companyId/:token", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, token } = c.req.param();
    const b = await business(companyId);
    if (!b) return miss(c);
    const lg = langOf(c);
    const title = guestText(lg.lang, "optinTitle", { name: b.name });
    try {
      await withCompany(db, b.id, (s) => confirmOptIn(s, token));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return html(page(lg, title, `<h1>${esc(b.name)}</h1>${gone(lg)}`), 404);
    }
    return html(page(lg, title, `<h1>${esc(b.name)}</h1><p role="status">${guestHtml(lg.lang, "optinDone", { name: b.name })}</p>`));
  });

  const stopAddress = (companyId: string, token: string) => `/api/guest/stop/${encodeURIComponent(companyId)}/${encodeURIComponent(token)}`;

  /** The stop link in a mailing. Like the confirmation link, opening it only shows a button, so a mail scanner stops nothing. */
  app.get("/api/guest/stop/:companyId/:token", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, token } = c.req.param();
    const b = await business(companyId);
    if (!b) return miss(c);
    const lg = langOf(c);
    const title = guestText(lg.lang, "stopTitle", { name: b.name });
    const valid = await withCompany(db, b.id, (s) => stopLinkValid(s, token));
    if (!valid)
      return html(page(lg, title, `<h1>${esc(b.name)}</h1><p>${guestHtml(lg.lang, "stopGone")}</p>`, stopAddress(b.id, token)), 404);
    return html(
      page(
        lg,
        title,
        `<h1>${esc(b.name)}</h1><p>${guestHtml(lg.lang, "stopAsk", { name: b.name })}</p>
<form method="post" action="${esc(stopAddress(b.id, token))}${keep(lg)}"><div class="buttons"><button type="submit">${guestHtml(lg.lang, "stopBtn")}</button></div></form>`,
        stopAddress(b.id, token),
      ),
    );
  });

  app.post("/api/guest/stop/:companyId/:token", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, token } = c.req.param();
    const b = await business(companyId);
    if (!b) return miss(c);
    const lg = langOf(c);
    const title = guestText(lg.lang, "stopTitle", { name: b.name });
    try {
      await withCompany(db, b.id, (s) => stopOffers(s, token));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return html(page(lg, title, `<h1>${esc(b.name)}</h1><p>${guestHtml(lg.lang, "stopGone")}</p>`), 404);
    }
    return html(page(lg, title, `<h1>${esc(b.name)}</h1><p role="status">${guestHtml(lg.lang, "stopDone", { name: b.name })}</p>`));
  });

  app.get("/api/guest/card/:companyId/:code/:key/export", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key } = c.req.param();
    const g = await open(companyId, code, key);
    if (!g || !sealer) return miss(c);
    const data = await withCompany(db, g.b.id, (s) => exportGuest(s, sealer, g.guestId));
    return c.body(JSON.stringify(data, null, 2), 200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="my-loyalty-data.json"',
      "Cache-Control": "no-store",
    });
  });

  app.post("/api/guest/card/:companyId/:code/:key/erase", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key } = c.req.param();
    const g = await open(companyId, code, key);
    if (!g) return miss(c);
    const lg = langOf(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    if (form.sure !== "yes") return cardPage(lg, g, code, key, guestText(lg.lang, "sureNeeded"));
    await withCompany(db, g.b.id, (s) => eraseGuest(s, g.guestId, "page"));
    return html(page(lg, guestText(lg.lang, "closedTitle"), `<h1>${esc(g.b.name)}</h1><p>${guestHtml(lg.lang, "closedText")}</p>`));
  });
}
