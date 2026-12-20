import { InputError, type CompanyScope } from "@foodcost/db";
import { getRequest } from "./requests.ts";

/*
 * What one supplier is sent (ADR 0039, phase R1): a clean list of what we ask for, with who asks and by when to answer. It holds only
 * that supplier's own name: never the other suppliers, never a price of ours, never a cost. A test lists the keys. The back office
 * draws it for printing (or saving as a PDF) and builds the plain text for copying and for a mail link from the same data.
 */
export const PAGE_LANGUAGES = ["nl", "fr", "en"] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

export interface RequestPage {
  number: string;
  title: string;
  language: PageLanguage;
  from: { name: string; address: string | null };
  to: { name: string };
  neededBy: string | null;
  replyBy: string | null;
  note: string | null;
  lines: { name: string; qty: number; unit: string; packNote: string | null; note: string | null }[];
  /** The same words as plain text, for copying and for the body of a mail. */
  text: string;
  /** The subject of the mail. */
  subject: string;
  /** Where mail goes (the supplier's order address), or null. */
  email: string | null;
}

const WORDS: Record<PageLanguage, Record<string, string>> = {
  nl: {
    request: "Prijsaanvraag",
    hello: "Goedendag,",
    ask: "Graag ontvangen we uw prijs voor de onderstaande producten.",
    from: "Van",
    neededBy: "Nodig tegen",
    replyBy: "Antwoord graag voor",
    pack: "Verpakking",
    each: "stuk",
    ps: "Vermeld per product de prijs, de verpakkingsgrootte, de levertijd en of het beschikbaar is. Vermeld ook uw leveringskosten, minimumbestelling en hoe lang de prijzen geldig zijn.",
    thanks: "Alvast bedankt.",
  },
  fr: {
    request: "Demande de prix",
    hello: "Bonjour,",
    ask: "Nous vous remercions de nous communiquer votre prix pour les produits ci-dessous.",
    from: "De la part de",
    neededBy: "Nécessaire pour le",
    replyBy: "Réponse souhaitée avant le",
    pack: "Conditionnement",
    each: "pièce",
    ps: "Indiquez pour chaque produit le prix, la taille du conditionnement, le délai de livraison et la disponibilité. Indiquez aussi vos frais de livraison, votre commande minimale et la durée de validité des prix.",
    thanks: "Merci d'avance.",
  },
  en: {
    request: "Price request",
    hello: "Hello,",
    ask: "Please send us your price for the products below.",
    from: "From",
    neededBy: "Needed by",
    replyBy: "Please reply by",
    pack: "Pack",
    each: "piece",
    ps: "For each product, please give the price, the pack size, the delivery time and whether it is available. Please also give your delivery cost, minimum order and how long the prices hold.",
    thanks: "Thank you.",
  },
};

export const wordsOf = (lang: PageLanguage) => WORDS[lang];
const amount = (n: number) => String(Math.round(n * 1000) / 1000);

export async function requestPage(scope: CompanyScope, id: string, vendorId: string, language: unknown): Promise<RequestPage> {
  const lang = (PAGE_LANGUAGES as readonly unknown[]).includes(language) ? (language as PageLanguage) : "nl";
  const w = WORDS[lang];
  const r = await getRequest(scope, id);
  const s = r.suppliers.find((x) => x.vendorId === vendorId);
  if (!s) throw new InputError("That supplier is not on this request.", "vendorId");
  const site = await scope
    .selectFrom("sites")
    .select(["name", "commercial_name", "receipt_address"])
    .where("id", "=", r.siteId)
    .executeTakeFirst();
  const from = { name: site?.commercial_name || site?.name || "", address: site?.receipt_address?.trim() || null };
  const lines = r.lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, packNote: l.packNote, note: l.note }));
  const unit = (u: string) => (u === "each" ? w.each! : u);
  const text = [
    w.hello,
    "",
    w.ask,
    "",
    `${w.request} ${r.number}: ${r.title}`,
    `${w.from}: ${[from.name, from.address].filter(Boolean).join(", ")}`,
    ...(r.neededBy ? [`${w.neededBy}: ${r.neededBy}`] : []),
    ...(r.replyBy ? [`${w.replyBy}: ${r.replyBy}`] : []),
    "",
    ...lines.map(
      (l) =>
        `- ${l.name}: ${amount(l.qty)} ${unit(l.unit)}${l.packNote ? ` (${w.pack}: ${l.packNote})` : ""}${l.note ? ` - ${l.note}` : ""}`,
    ),
    ...(r.note ? ["", r.note] : []),
    "",
    w.ps,
    "",
    w.thanks,
    from.name,
  ].join("\n");
  return {
    number: r.number,
    title: r.title,
    language: lang,
    from,
    to: { name: s.name },
    neededBy: r.neededBy,
    replyBy: r.replyBy,
    note: r.note,
    lines,
    text,
    subject: `${w.request} ${r.number}: ${r.title}`,
    email: s.email,
  };
}
