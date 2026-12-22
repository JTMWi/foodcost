import type { PageState, QuotePage } from "./link.ts";

/*
 * The customer's page for a quote (ADR 0038, phase Q2): plain HTML with no script and no inline style, because the server's policy allows
 * only its own files. Everything comes from the version's snapshot, which never holds a cost. Every value is escaped. The words are in
 * Dutch, French and English; the quote's own language picks them.
 */
type Lang = "nl" | "fr" | "en";
const WORDS = {
  nl: {
    quote: "Offerte",
    from: "Van",
    to: "Voor",
    event: "Evenement",
    day: "Datum",
    time: "Uur",
    guests: "Aantal personen",
    place: "Plaats",
    valid: "Geldig tot",
    qty: "Aantal",
    unit: "Prijs per stuk",
    amount: "Bedrag",
    vat: "BTW",
    net: "Totaal excl. btw",
    vatTotal: "BTW",
    total: "Totaal",
    deposit: "Voorschot",
    depositNote: "Voorschot van {percent}%: {amount}",
    depositAmountNote: "Voorschot: {amount}",
    inclVat: "Alle prijzen zijn inclusief btw.",
    exclVat: "Alle prijzen zijn exclusief btw.",
    vatNumber: "BTW-nummer",
    yourName: "Uw naam",
    message: "Bericht (niet verplicht)",
    accept: "Ja, ik ga akkoord",
    decline: "Nee, bedankt",
    answerTitle: "Uw antwoord",
    accepted: "Bedankt, {name}. U hebt deze offerte aanvaard.",
    declined: "Bedankt, {name}. U hebt deze offerte afgewezen.",
    expired: "Deze offerte was geldig tot {day} en kan niet meer aanvaard worden. Vraag een nieuwe offerte.",
    withdrawn: "Deze offerte is ingetrokken. Neem contact op voor een nieuwe.",
    closed: "Deze offerte is afgehandeld.",
    version: "Versie {n}",
    title: "Offerte {number}",
  },
  fr: {
    quote: "Devis",
    from: "De la part de",
    to: "Pour",
    event: "Événement",
    day: "Date",
    time: "Heure",
    guests: "Nombre de personnes",
    place: "Lieu",
    valid: "Valable jusqu'au",
    qty: "Quantité",
    unit: "Prix unitaire",
    amount: "Montant",
    vat: "TVA",
    net: "Total hors TVA",
    vatTotal: "TVA",
    total: "Total",
    deposit: "Acompte",
    depositNote: "Acompte de {percent}% : {amount}",
    depositAmountNote: "Acompte : {amount}",
    inclVat: "Tous les prix s'entendent TVA comprise.",
    exclVat: "Tous les prix s'entendent hors TVA.",
    vatNumber: "N° de TVA",
    yourName: "Votre nom",
    message: "Message (facultatif)",
    accept: "Oui, j'accepte",
    decline: "Non, merci",
    answerTitle: "Votre réponse",
    accepted: "Merci, {name}. Vous avez accepté ce devis.",
    declined: "Merci, {name}. Vous avez refusé ce devis.",
    expired: "Ce devis était valable jusqu'au {day} et ne peut plus être accepté. Demandez-en un nouveau.",
    withdrawn: "Ce devis a été retiré. Contactez-nous pour en recevoir un nouveau.",
    closed: "Ce devis est clôturé.",
    version: "Version {n}",
    title: "Devis {number}",
  },
  en: {
    quote: "Quote",
    from: "From",
    to: "For",
    event: "Event",
    day: "Date",
    time: "Time",
    guests: "Guests",
    place: "Place",
    valid: "Valid until",
    qty: "Quantity",
    unit: "Price each",
    amount: "Amount",
    vat: "VAT",
    net: "Total before VAT",
    vatTotal: "VAT",
    total: "Total",
    deposit: "Deposit",
    depositNote: "Deposit of {percent}%: {amount}",
    depositAmountNote: "Deposit: {amount}",
    inclVat: "All prices include VAT.",
    exclVat: "All prices are before VAT.",
    vatNumber: "VAT number",
    yourName: "Your name",
    message: "Message (optional)",
    accept: "Yes, I accept",
    decline: "No, thank you",
    answerTitle: "Your answer",
    accepted: "Thank you, {name}. You accepted this quote.",
    declined: "Thank you, {name}. You declined this quote.",
    expired: "This quote was valid until {day} and can no longer be accepted. Ask for a new one.",
    withdrawn: "This quote was withdrawn. Get in touch for a new one.",
    closed: "This quote is closed.",
    version: "Version {n}",
    title: "Quote {number}",
  },
} as const;
type Words = Record<keyof (typeof WORDS)["en"], string>;

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const LOCALE: Record<Lang, string> = { nl: "nl-BE", fr: "fr-BE", en: "en-BE" };
const money = (lang: Lang, cents: number) =>
  new Intl.NumberFormat(LOCALE[lang], { style: "currency", currency: "EUR" }).format(cents / 100);
const dayText = (lang: Lang, iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? new Intl.DateTimeFormat(LOCALE[lang], { dateStyle: "full", timeZone: "UTC" }).format(Date.parse(`${iso}T00:00:00Z`))
    : iso;
const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => esc(values[k] ?? ""));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const lines = (text: string) => esc(text).split(/\r?\n/).join("<br>");

/** The stylesheet, served by the server as its own file. */
export const QUOTE_PAGE_CSS = `
:root{color-scheme:light dark;--ink:#1d1b18;--paper:#fbfaf7;--line:#d9d4c9;--soft:#6a655b;--brand:#2b5d3a;--on-brand:#fff}
@media (prefers-color-scheme:dark){:root{--ink:#f1eee6;--paper:#171614;--line:#3a3731;--soft:#a9a398;--brand:#8bc79b;--on-brand:#10200f}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1rem 4rem}
h1{font-size:1.6rem;margin:.2rem 0}
h2{font-size:1.1rem;margin:1.8rem 0 .5rem}
.who{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));margin:1rem 0}
.who p,.facts{margin:0;color:var(--soft)}
.who strong{color:var(--ink)}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem}
dl.facts dt{color:var(--soft)}dl.facts dd{margin:0;color:var(--ink)}
table{width:100%;border-collapse:collapse;margin:.5rem 0}
th,td{padding:.45rem .3rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th.n,td.n{text-align:right;white-space:nowrap}
tr.head th{padding-top:1.1rem;font-size:1rem}
td small{display:block;color:var(--soft)}
tfoot td{font-weight:600}
.total td{font-size:1.15rem}
.note{color:var(--soft)}
.state{padding:.9rem 1rem;border:1px solid var(--line);border-radius:.5rem;margin:1.5rem 0}
form{display:grid;gap:.8rem;margin:1rem 0}
label{display:grid;gap:.25rem;font-weight:600}
input,textarea{font:inherit;padding:.6rem;border:1px solid var(--line);border-radius:.4rem;background:var(--paper);color:var(--ink)}
.buttons{display:flex;gap:.7rem;flex-wrap:wrap}
button{font:inherit;padding:.7rem 1.2rem;border-radius:.4rem;border:1px solid var(--brand);background:transparent;color:var(--ink);cursor:pointer;min-height:44px}
button.yes{background:var(--brand);color:var(--on-brand)}
button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--brand);outline-offset:2px}
@media print{button,form{display:none}body{background:#fff;color:#000}}
`;

export const langOf = (snapshot: Record<string, unknown>): Lang =>
  snapshot.language === "fr" || snapshot.language === "en" ? snapshot.language : "nl";

/** The page for a secret, as a whole HTML document. `action` is where the answer form posts and `css` the stylesheet's address. */
export function renderQuotePage(page: QuotePage, opts: { action: string; css: string; error?: string | null }): string {
  const s = page.snapshot;
  const lang = langOf(s);
  const w: Words = WORDS[lang];
  const seller = obj(s.seller);
  const contact = obj(s.contact);
  const event = obj(s.event);
  const totals = obj(s.totals);
  const deposit = s.deposit ? obj(s.deposit) : null;
  const incl = s.audience !== "business";
  const rows = list(s.lines).map((raw) => {
    const l = obj(raw);
    if (str(l.heading) && !str(l.name)) return `<tr class="head"><th colspan="4">${esc(l.heading)}</th></tr>`;
    const head = str(l.heading) ? `<tr class="head"><th colspan="4">${esc(l.heading)}</th></tr>` : "";
    return `${head}<tr><td>${esc(l.name)}${str(l.note) ? `<small>${esc(l.note)}</small>` : ""}</td><td class="n">${esc(num(l.qty))}</td><td class="n">${esc(
      money(lang, num(l.unitCents)),
    )}</td><td class="n">${esc(money(lang, num(l.lineCents)))}</td></tr>`;
  });
  const rates = list(totals.byRate).map((raw) => {
    const r = obj(raw);
    return `<tr><td colspan="3">${esc(w.vat)} ${esc(num(r.vatPercent))}%</td><td class="n">${esc(money(lang, num(r.vatCents)))}</td></tr>`;
  });
  const facts: [string, string][] = [];
  if (str(event.day)) facts.push([w.day, dayText(lang, str(event.day))]);
  if (typeof event.minute === "number") facts.push([w.time, clock(event.minute)]);
  if (num(event.guests)) facts.push([w.guests, String(num(event.guests))]);
  if (str(event.address)) facts.push([w.place, str(event.address)]);
  if (str(s.validUntil)) facts.push([w.valid, dayText(lang, str(s.validUntil))]);

  const stateText = (state: PageState): string => {
    if (state === "accepted" || state === "declined") return fill(w[state], { name: page.answered?.name ?? "" });
    if (state === "expired") return fill(w.expired, { day: dayText(lang, str(s.validUntil)) });
    if (state === "withdrawn") return w.withdrawn;
    return w.closed;
  };
  const answer =
    page.state === "open"
      ? `<h2>${esc(w.answerTitle)}</h2>${opts.error ? `<p class="state" role="alert">${esc(opts.error)}</p>` : ""}<form method="post" action="${esc(
          opts.action,
        )}"><label>${esc(w.yourName)}<input name="name" required maxlength="120" autocomplete="name"></label><label>${esc(
          w.message,
        )}<textarea name="message" rows="3" maxlength="1000"></textarea></label><div class="buttons"><button class="yes" type="submit" name="answer" value="accepted">${esc(
          w.accept,
        )}</button><button type="submit" name="answer" value="declined" formnovalidate>${esc(w.decline)}</button></div></form>`
      : `<p class="state" role="status">${esc(stateText(page.state))}</p>`;

  const sellerLines = [
    str(seller.address),
    str(seller.vatNumber) ? `${w.vatNumber}: ${str(seller.vatNumber)}` : "",
    str(seller.email),
    str(seller.phone),
  ]
    .filter(Boolean)
    .join("\n");
  const contactLines = [
    str(contact.business),
    str(contact.address),
    str(contact.vatNumber) ? `${w.vatNumber}: ${str(contact.vatNumber)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(
    fill(w.title, { number: str(s.number) }),
  )}</title><link rel="stylesheet" href="${esc(opts.css)}"></head><body><main>
<p class="note">${esc(w.quote)} ${esc(s.number)} · ${esc(fill(w.version, { n: String(page.version) }))}</p>
<h1>${esc(str(s.title) || fill(w.title, { number: str(s.number) }))}</h1>
<div class="who"><p><strong>${esc(w.from)}</strong><br>${esc(str(seller.name))}${sellerLines ? `<br>${lines(sellerLines)}` : ""}</p><p><strong>${esc(w.to)}</strong><br>${esc(
    str(contact.name),
  )}${contactLines ? `<br>${lines(contactLines)}` : ""}</p></div>
${facts.length ? `<h2>${esc(w.event)}</h2><dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
${str(s.note) ? `<p>${lines(str(s.note))}</p>` : ""}
<table><thead><tr><th>&nbsp;</th><th class="n">${esc(w.qty)}</th><th class="n">${esc(w.unit)}</th><th class="n">${esc(w.amount)}</th></tr></thead><tbody>${rows.join("")}</tbody>
<tfoot><tr><td colspan="3">${esc(w.net)}</td><td class="n">${esc(money(lang, num(totals.netCents)))}</td></tr>${rates.join("")}<tr class="total"><td colspan="3">${esc(w.total)}</td><td class="n">${esc(
    money(lang, num(totals.totalCents)),
  )}</td></tr>${deposit ? `<tr><td colspan="3">${esc(fill(num(deposit.percent) > 0 ? w.depositNote : w.depositAmountNote, { percent: String(num(deposit.percent)), amount: money(lang, num(deposit.cents)) }))}</td><td class="n">${esc(money(lang, num(deposit.cents)))}</td></tr>` : ""}</tfoot></table>
<p class="note">${esc(incl ? w.inclVat : w.exclVat)}</p>
${str(seller.footer) ? `<p class="note">${lines(str(seller.footer))}</p>` : ""}
${answer}
</main></body></html>`;
}
