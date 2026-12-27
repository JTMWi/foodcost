import type { GuestLang } from "./loyalty-page-texts.ts";

/**
 * The words around the mails a guest gets from a loyalty card (ADR 0040): the one that asks to confirm special offers, and the frame of a
 * mailing (greeting, why you get it, the stop link). English, Dutch and French, informal. The message itself is whatever staff wrote.
 * Nothing about the guest is stored to pick the language: the confirmation follows the page the guest was on, a mailing the language staff chose.
 */
interface OptinWords {
  subject: string;
  hello: string;
  helloNamed: string;
  ask: string;
  link: string;
  works: string;
  ignore: string;
}
interface MailingWords {
  hello: string;
  helloNamed: string;
  why: string;
}

const optin: Record<GuestLang, OptinWords> = {
  en: {
    subject: "Confirm special offers from {name}",
    hello: "Hello,",
    helloNamed: "Hello {first},",
    ask: "Someone asked on a {name} loyalty card for special offers to be sent to this address. To say yes, open this link and press the button:",
    link: "{link}",
    works: "The link works for {days} days.",
    ignore: "If this was not you, do nothing: no offers will be sent to you.",
  },
  nl: {
    subject: "Bevestig speciale aanbiedingen van {name}",
    hello: "Hoi,",
    helloNamed: "Hoi {first},",
    ask: "Iemand heeft op een spaarkaart van {name} gevraagd om speciale aanbiedingen naar dit adres te sturen. Om ja te zeggen, open je deze link en druk je op de knop:",
    link: "{link}",
    works: "De link werkt {days} dagen.",
    ignore: "Was jij dit niet? Doe dan niets: je krijgt dan geen aanbiedingen.",
  },
  fr: {
    subject: "Confirme les offres spéciales de {name}",
    hello: "Salut,",
    helloNamed: "Salut {first},",
    ask: "Quelqu'un a demandé, sur une carte de fidélité de {name}, que des offres spéciales soient envoyées à cette adresse. Pour dire oui, ouvre ce lien et appuie sur le bouton :",
    link: "{link}",
    works: "Le lien fonctionne pendant {days} jours.",
    ignore: "Si ce n'était pas toi, ne fais rien : tu ne recevras aucune offre.",
  },
};

const mailing: Record<GuestLang, MailingWords> = {
  en: {
    hello: "Hello,",
    helloNamed: "Hello {first},",
    why: "You get this mail because you said yes to special offers from {name}. To stop them, open this link and press the button:",
  },
  nl: {
    hello: "Hoi,",
    helloNamed: "Hoi {first},",
    why: "Je krijgt deze mail omdat je ja hebt gezegd tegen speciale aanbiedingen van {name}. Wil je ze niet meer? Open deze link en druk op de knop:",
  },
  fr: {
    hello: "Salut,",
    helloNamed: "Salut {first},",
    why: "Tu reçois ce mail parce que tu as dit oui aux offres spéciales de {name}. Pour les arrêter, ouvre ce lien et appuie sur le bouton :",
  },
};

const put = (text: string, vars: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/** The mail that asks a guest to confirm special offers. */
export function optinMail(
  lang: GuestLang,
  v: { business: string; firstName: string | null; link: string; days: number },
): { subject: string; body: string } {
  const w = optin[lang];
  const hello = v.firstName ? put(w.helloNamed, { first: v.firstName }) : w.hello;
  return {
    subject: put(w.subject, { name: v.business }),
    body: `${hello}\n\n${put(w.ask, { name: v.business })}\n\n${v.link}\n\n${put(w.works, { days: v.days })} ${w.ignore}\n\n${v.business}`,
  };
}

/** One guest's copy of a mailing: staff's own words in the middle, our frame around them with the guest's stop link. */
export function mailingMail(
  lang: GuestLang,
  v: { business: string; firstName: string | null; subject: string; message: string; stopLink: string },
): { subject: string; body: string } {
  const w = mailing[lang];
  const hello = v.firstName ? put(w.helloNamed, { first: v.firstName }) : w.hello;
  return {
    subject: v.subject,
    body: `${hello}\n\n${v.message}\n\n${v.business}\n\n--\n${put(w.why, { name: v.business })}\n${v.stopLink}`,
  };
}
