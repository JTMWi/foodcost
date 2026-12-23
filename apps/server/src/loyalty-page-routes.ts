import type { Context, Hono } from "hono";
import type { BlockList } from "node:net";
import qrcode from "qrcode-generator";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, withCompany, type Db, type Sealer } from "@foodcost/db";
import {
  answerAsk,
  balanceOf,
  confirmOptIn,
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
`;

const page = (title: string, inner: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/api/guest-page.css"></head><body><main>${inner}</main></body></html>`;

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
  const slow = (c: Context) => c.text("Too many requests. Try again in a minute.", 429, { "Retry-After": "60" });
  const miss = (c: Context) =>
    c.text("This address is not valid. Ask the business for a new card or link.", 404, {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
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

  /** The QR a poster carries: only this install's public join address. */
  app.get("/api/guest/join-qr/:companyId", async (c) => {
    if (tooMany(c)) return slow(c);
    const b = await business(c.req.param("companyId"));
    if (!b) return miss(c);
    return c.body(qrSvg(`${baseURL}/api/guest/join/${b.id}`), 200, { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" });
  });

  /** Starts the second step of agreeing to special offers: a link goes to the address on the card, and nothing is agreed until it is opened. */
  const askForOffers = async (b: { id: string; name: string }, guestId: string) => {
    if (!mailOn || !sealer) throw new InputError("Special offers cannot be sent from here.");
    await withCompany(db, b.id, async (s) => {
      const m = await startOptIn(s, sealer, guestId);
      await queueMail(s, {
        staffId: null,
        to: m.email,
        subject: `Confirm special offers from ${b.name}`,
        body: `Hello${m.firstName ? ` ${m.firstName}` : ""},

Someone asked on a ${b.name} loyalty card for special offers to be sent to this address. To say yes, open this link and press the button:

${baseURL}/api/guest/optin/${encodeURIComponent(b.id)}/${m.token}

The link works for ${OPTIN_DAYS} days. If this was not you, do nothing: no offers will be sent to you.

${b.name}`,
        kind: "loyalty",
        key: `loyalty-optin:${m.token.slice(0, 16)}`,
      });
    });
  };

  const joinPage = async (
    b: { id: string; name: string },
    error: string | null,
    typed: Record<string, string> = {},
    status: 200 | 400 = 200,
  ) => {
    const program = await withCompany(db, b.id, (s) => getProgram(s));
    const ask = (mode: string, name: string, label: string, type: string) =>
      mode === "off"
        ? ""
        : `<label>${esc(label)}${mode === "optional" ? " (optional)" : ""}<input type="${type}" name="${name}" value="${esc(typed[name] ?? "")}"${mode === "required" ? " required" : ""} autocomplete="${name === "email" ? "email" : name === "firstName" ? "given-name" : "bday"}"></label>`;
    return html(
      page(
        `${b.name}: loyalty card`,
        `<h1>${esc(b.name)}</h1><p class="soft">Get a card on your phone and collect points. You can use it with no account and no app.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
<form method="post" action="/api/guest/join/${esc(encodeURIComponent(b.id))}">
${ask(program.firstNameMode, "firstName", "First name", "text")}
${ask(program.emailMode, "email", "Email address", "email")}
${ask(program.birthDateMode, "birthDate", "Birth date", "date")}
<label class="tick"><input type="checkbox" name="points" value="yes" required>I agree that ${esc(b.name)} keeps my card number, the details above and the points I collect, only to give me points and rewards. I can close my card and have it all deleted at any time.</label>
${
  mailOn && program.emailMode !== "off"
    ? `<label class="tick"><input type="checkbox" name="promotions" value="yes">I would also like to hear about special offers from ${esc(b.name)}. This is separate, I can switch it off at any time, and I will get a mail first to confirm it.</label>`
    : ""
}
<p class="soft">You must be ${16} or older to have a card. Nothing about what you buy is kept with your card.</p>
<div class="buttons"><button type="submit">Get my card</button></div>
</form>`,
      ),
      status,
    );
  };

  app.get("/api/guest/join/:companyId", async (c) => {
    if (tooMany(c)) return slow(c);
    const b = await business(c.req.param("companyId"));
    return b ? joinPage(b, null) : miss(c);
  });

  app.post("/api/guest/join/:companyId", async (c) => {
    if (tooMany(c)) return slow(c);
    if (limited(c, joins, 3_600_000, 10)) return c.text("Too many cards made from here. Try again later.", 429, { "Retry-After": "3600" });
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
      if (joined.promotionsAsked) await askForOffers(b, joined.guestId).catch(() => null);
      return c.redirect(cardAddress(b.id, joined.code, joined.key), 303);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return joinPage(b, e.message, typed, 400);
    }
  });

  /** The guest of this address, or null. */
  const open = async (companyId: string, code: string, key: string) => {
    const b = await business(companyId);
    if (!b) return null;
    const guestId = await withCompany(db, b.id, (s) => guestOfKey(s, code, key)).catch(() => null);
    return guestId ? { b, guestId } : null;
  };

  const cardPage = async (g: { b: { id: string; name: string }; guestId: string }, code: string, key: string, notice: string | null) => {
    const data = await withCompany(db, g.b.id, async (s) => ({
      program: await getProgram(s),
      balance: await balanceOf(s, g.guestId),
      rewards: await listRewards(s, true),
      consent: await consentsOf(s, g.guestId),
      wallet: await walletSigner(s, sealer),
      ask: await waitingAsk(s, g.guestId),
      optin: await optinState(s, g.guestId),
    }));
    const here = cardAddress(g.b.id, code, key);
    const { program, balance, rewards, consent, wallet, ask, optin } = data;
    const asked = ask ? rewards.find((r) => r.id === ask.rewardId) : null;
    const walletLink = wallet ? googleSaveLink(wallet, g.b.id, code) : null;
    return html(
      page(
        `${g.b.name}: your card`,
        `<h1>${esc(g.b.name)}</h1>
${notice ? `<p role="status">${esc(notice)}</p>` : ""}
<div class="card">${qrSvg(code)}<p class="code">${esc(code)}</p><p class="soft">Show this at the till when you pay.</p>${
          walletLink ? `<p><a class="button second" href="${esc(walletLink)}">Add to Google Wallet</a></p>` : ""
        }</div>
<p class="soft">Keep this page. It is your card: add it to your phone's home screen or bookmark it. Anyone with this address can see your points, so do not share it.</p>
${
  ask && asked
    ? `<div class="card"><h2>Please confirm</h2><p>${esc(g.b.name)} asks to take <strong>${esc(asked.name)}</strong> (${asked.cost} ${asked.unit}) from your card. Only say yes if you are at the till and asked for it.</p>
<form method="post" action="${here}/ask/${esc(encodeURIComponent(ask.id))}/yes"><div class="buttons"><button type="submit">Yes, use ${asked.cost} ${asked.unit}</button></div></form>
<form method="post" action="${here}/ask/${esc(encodeURIComponent(ask.id))}/no"><div class="buttons"><button class="second" type="submit">No, this was not me</button></div></form></div>`
    : ""
}
<h2>Your points</h2>
<p class="big">${balance.points} points${program.stampsOn ? ` · ${balance.stamps} of ${program.stampGoal} stamps` : ""}</p>
${
  rewards.length
    ? `<ul class="rewards">${rewards.map((r) => `<li><span>${esc(r.name)}</span><span>${r.cost} ${r.unit}</span></li>`).join("")}</ul>`
    : `<p class="soft">No rewards are set up yet.</p>`
}
<h2>Your choices</h2>
${
  consent.promotions
    ? `<form method="post" action="${here}/promotions"><input type="hidden" name="on" value="no">
<p>You have said yes to hearing about special offers.</p>
<div class="buttons"><button class="second" type="submit">Stop special offers</button></div></form>`
    : !mailOn
      ? ""
      : optin.pending
        ? `<form method="post" action="${here}/promotions"><input type="hidden" name="on" value="yes">
<p>We sent you a mail. Open the link in it and press the button to say yes to special offers. Until then you get none.</p>
<div class="buttons"><button class="second" type="submit">Send the mail again</button></div></form>
<form method="post" action="${here}/promotions"><input type="hidden" name="on" value="no"><div class="buttons"><button class="second" type="submit">I do not want special offers</button></div></form>`
        : optin.hasEmail
          ? `<form method="post" action="${here}/promotions"><input type="hidden" name="on" value="yes">
<p>You are not getting special offers. If you want them, we will mail a link to the address on your card, and you say yes there.</p>
<div class="buttons"><button class="second" type="submit">Send me special offers</button></div></form>`
          : `<p class="soft">You are not getting special offers. They need an email address on your card, and yours has none.</p>`
}
<p><a class="button second" href="${here}/export">Download what is kept about me</a></p>
<h2>Close my card</h2>
<p class="soft">This deletes your details and your points. It cannot be undone.</p>
<form method="post" action="${here}/erase"><label class="tick"><input type="checkbox" name="sure" value="yes" required>Yes, close my card and delete my details.</label>
<div class="buttons"><button class="danger" type="submit">Close my card</button></div></form>`,
      ),
    );
  };

  app.get("/api/guest/card/:companyId/:code/:key", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key } = c.req.param();
    const g = await open(companyId, code, key);
    return g ? cardPage(g, code, key, null) : miss(c);
  });

  /** The guest's answer to a big reward's ask (L4). Only the card's own secret address can answer, and only its own waiting ask. */
  app.post("/api/guest/card/:companyId/:code/:key/ask/:askId/:answer", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key, askId, answer } = c.req.param();
    const g = await open(companyId, code, key);
    if (!g || (answer !== "yes" && answer !== "no")) return miss(c);
    try {
      await withCompany(db, g.b.id, (s) => answerAsk(s, g.guestId, askId, answer === "yes"));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return cardPage(g, code, key, e.message);
    }
    return cardPage(
      g,
      code,
      key,
      answer === "yes" ? "Thank you. Tell the staff you said yes." : "Cancelled. Nothing was taken from your card.",
    );
  });

  app.post("/api/guest/card/:companyId/:code/:key/promotions", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, code, key } = c.req.param();
    const g = await open(companyId, code, key);
    if (!g) return miss(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    if (form.on !== "yes") {
      await withCompany(db, g.b.id, (s) => withdrawConsent(s, g.guestId, "promotions", "page"));
      return c.redirect(cardAddress(g.b.id, code, key), 303);
    }
    if (limited(c, joins, 3_600_000, 20))
      return c.text("Too many mails asked for from here. Try again later.", 429, { "Retry-After": "3600" });
    try {
      await askForOffers(g.b, g.guestId);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return cardPage(g, code, key, e.message);
    }
    return cardPage(g, code, key, "We sent you a mail. Open the link in it and press the button to say yes.");
  });

  const gone = `<p>This link has been used or has run out. If you still want special offers, ask for them again on your card.</p>`;

  /** The link in the mail. Opening it only shows a button, so a mail scanner that fetches links agrees to nothing. */
  app.get("/api/guest/optin/:companyId/:token", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, token } = c.req.param();
    const b = await business(companyId);
    if (!b) return miss(c);
    const waiting = await withCompany(db, b.id, (s) => optinWaiting(s, token));
    if (!waiting) return html(page(`${b.name}: special offers`, `<h1>${esc(b.name)}</h1>${gone}`), 404);
    return html(
      page(
        `${b.name}: special offers`,
        `<h1>${esc(b.name)}</h1><p>Press the button to say yes to special offers from ${esc(b.name)}. You can stop them at any time on your card.</p>
<form method="post" action="/api/guest/optin/${esc(encodeURIComponent(b.id))}/${esc(encodeURIComponent(token))}"><div class="buttons"><button type="submit">Yes, send me special offers</button></div></form>`,
      ),
    );
  });

  app.post("/api/guest/optin/:companyId/:token", async (c) => {
    if (tooMany(c)) return slow(c);
    const { companyId, token } = c.req.param();
    const b = await business(companyId);
    if (!b) return miss(c);
    try {
      await withCompany(db, b.id, (s) => confirmOptIn(s, token));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return html(page(`${b.name}: special offers`, `<h1>${esc(b.name)}</h1>${gone}`), 404);
    }
    return html(
      page(
        `${b.name}: special offers`,
        `<h1>${esc(b.name)}</h1><p role="status">Thank you. You will get special offers from ${esc(b.name)}. You can stop them at any time on your card.</p>`,
      ),
    );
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
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    if (form.sure !== "yes") return cardPage(g, code, key, "Tick the box to close your card.");
    await withCompany(db, g.b.id, (s) => eraseGuest(s, g.guestId, "page"));
    return html(page("Card closed", `<h1>${esc(g.b.name)}</h1><p>Your card is closed. Your details and your points are deleted.</p>`));
  });
}
