/**
 * The words of the guest's own pages (ADR 0040): English, Dutch and French, all in the informal form (je / tu), as the glossary says.
 * A guest has no sign-in and nothing is stored about them, so the language comes from the phone (`Accept-Language`) and from a link the
 * guest can tap (`?lang=nl`), carried in the page's own address. A text with `{name}` takes values; `th` escapes them for HTML and leaves
 * the text's own tags (these texts are ours, never typed by anyone). Messages that come from the loyalty package's own refusals stay English.
 */
export const GUEST_LANGS = ["en", "nl", "fr"] as const;
export type GuestLang = (typeof GUEST_LANGS)[number];

export const GUEST_LANG_NAMES: Record<GuestLang, string> = { en: "English", nl: "Nederlands", fr: "Français" };

const en = {
  tooMany: "Too many requests. Try again in a minute.",
  notValid: "This address is not valid. Ask the business for a new card or link.",
  tooManyCards: "Too many cards made from here. Try again later.",
  tooManyMails: "Too many mails asked for from here. Try again later.",
  offersUnavailable: "Special offers cannot be sent from here.",
  language: "Language",
  joinTitle: "{name}: loyalty card",
  joinIntro: "Get a card on your phone and collect points. You can use it with no account and no app.",
  firstName: "First name",
  email: "Email address",
  birthDate: "Birth date",
  optional: "(optional)",
  agreePoints:
    "I agree that {name} keeps my card number, the details above and the points I collect, only to give me points and rewards. I can close my card and have it all deleted at any time.",
  agreePromo:
    "I would also like to hear about special offers from {name}. This is separate, I can switch it off at any time, and I will get a mail first to confirm it.",
  ageNote: "You must be {age} or older to have a card. Nothing about what you buy is kept with your card.",
  getCard: "Get my card",
  cardTitle: "{name}: your card",
  showAtTill: "Show this at the till when you pay.",
  addWallet: "Add to Google Wallet",
  keepPage:
    "Keep this page. It is your card: add it to your phone's home screen or bookmark it. Anyone with this address can see your points, so do not share it.",
  confirmH: "Please confirm",
  confirmText:
    "{name} asks to take <strong>{reward}</strong> ({cost} {unit}) from your card. Only say yes if you are at the till and asked for it.",
  yesUse: "Yes, use {cost} {unit}",
  noNotMe: "No, this was not me",
  yourPoints: "Your points",
  points: "{points} points",
  stamps: "{stamps} of {goal} stamps",
  noRewards: "No rewards are set up yet.",
  yourChoices: "Your choices",
  offersYes: "You have said yes to hearing about special offers.",
  stopOffers: "Stop special offers",
  mailWaiting: "We sent you a mail. Open the link in it and press the button to say yes to special offers. Until then you get none.",
  sendAgain: "Send the mail again",
  noOffers: "I do not want special offers",
  offersNo: "You are not getting special offers. If you want them, we will mail a link to the address on your card, and you say yes there.",
  sendOffers: "Send me special offers",
  offersNoEmail: "You are not getting special offers. They need an email address on your card, and yours has none.",
  download: "Download what is kept about me",
  closeH: "Close my card",
  closeText: "This deletes your details and your points. It cannot be undone.",
  closeSure: "Yes, close my card and delete my details.",
  closeBtn: "Close my card",
  askYes: "Thank you. Tell the staff you said yes.",
  askNo: "Cancelled. Nothing was taken from your card.",
  promoSent: "We sent you a mail. Open the link in it and press the button to say yes.",
  sureNeeded: "Tick the box to close your card.",
  closedTitle: "Card closed",
  closedText: "Your card is closed. Your details and your points are deleted.",
  optinTitle: "{name}: special offers",
  gone: "This link has been used or has run out. If you still want special offers, ask for them again on your card.",
  optinAsk: "Press the button to say yes to special offers from {name}. You can stop them at any time on your card.",
  optinBtn: "Yes, send me special offers",
  optinDone: "Thank you. You will get special offers from {name}. You can stop them at any time on your card.",
  stopTitle: "{name}: stop special offers",
  stopAsk: "Press the button to stop special offers from {name}. You can ask for them again on your card.",
  stopBtn: "Stop special offers",
  stopDone: "Done. You will get no more special offers from {name}.",
  stopGone: "This link is no longer valid. You can stop special offers on your card.",
};

type Texts = typeof en;

const nl: Texts = {
  tooMany: "Te veel verzoeken. Probeer het over een minuut opnieuw.",
  notValid: "Dit adres is niet geldig. Vraag de zaak om een nieuwe kaart of link.",
  tooManyCards: "Hier zijn te veel kaarten gemaakt. Probeer het later opnieuw.",
  tooManyMails: "Hier zijn te veel mails gevraagd. Probeer het later opnieuw.",
  offersUnavailable: "Speciale aanbiedingen kunnen hier niet verstuurd worden.",
  language: "Taal",
  joinTitle: "{name}: spaarkaart",
  joinIntro: "Haal een kaart op je telefoon en spaar punten. Je hebt geen account en geen app nodig.",
  firstName: "Voornaam",
  email: "E-mailadres",
  birthDate: "Geboortedatum",
  optional: "(niet verplicht)",
  agreePoints:
    "Ik ga ermee akkoord dat {name} mijn kaartnummer, de gegevens hierboven en de punten die ik spaar bewaart, alleen om mij punten en beloningen te geven. Ik kan mijn kaart op elk moment sluiten en alles laten wissen.",
  agreePromo:
    "Ik wil ook graag speciale aanbiedingen van {name} ontvangen. Dit staat los van het vorige, je kunt het op elk moment uitzetten, en je krijgt eerst een mail om het te bevestigen.",
  ageNote: "Je moet {age} jaar of ouder zijn om een kaart te hebben. Er wordt niets bewaard over wat je koopt.",
  getCard: "Mijn kaart maken",
  cardTitle: "{name}: jouw kaart",
  showAtTill: "Laat dit aan de kassa zien als je betaalt.",
  addWallet: "Toevoegen aan Google Wallet",
  keepPage:
    "Bewaar deze pagina. Dit is je kaart: zet hem op het beginscherm van je telefoon of maak er een bladwijzer van. Iedereen met dit adres kan je punten zien, deel het dus niet.",
  confirmH: "Bevestig even",
  confirmText:
    "{name} vraagt om <strong>{reward}</strong> ({cost} {unit}) van je kaart te halen. Zeg alleen ja als je aan de kassa staat en erom gevraagd hebt.",
  yesUse: "Ja, gebruik {cost} {unit}",
  noNotMe: "Nee, dit was ik niet",
  yourPoints: "Jouw punten",
  points: "{points} punten",
  stamps: "{stamps} van {goal} stempels",
  noRewards: "Er zijn nog geen beloningen ingesteld.",
  yourChoices: "Jouw keuzes",
  offersYes: "Je hebt ja gezegd tegen speciale aanbiedingen.",
  stopOffers: "Stop met speciale aanbiedingen",
  mailWaiting:
    "We hebben je een mail gestuurd. Open de link erin en druk op de knop om ja te zeggen tegen speciale aanbiedingen. Tot dan krijg je er geen.",
  sendAgain: "Stuur de mail opnieuw",
  noOffers: "Ik wil geen speciale aanbiedingen",
  offersNo: "Je krijgt geen speciale aanbiedingen. Als je ze wilt, mailen we een link naar het adres op je kaart en zeg je daar ja.",
  sendOffers: "Stuur me speciale aanbiedingen",
  offersNoEmail: "Je krijgt geen speciale aanbiedingen. Daarvoor is een e-mailadres op je kaart nodig, en jouw kaart heeft er geen.",
  download: "Download wat er over mij bewaard wordt",
  closeH: "Mijn kaart sluiten",
  closeText: "Hiermee worden je gegevens en je punten gewist. Dit kan niet ongedaan gemaakt worden.",
  closeSure: "Ja, sluit mijn kaart en wis mijn gegevens.",
  closeBtn: "Mijn kaart sluiten",
  askYes: "Bedankt. Zeg tegen het personeel dat je ja hebt gezegd.",
  askNo: "Geannuleerd. Er is niets van je kaart afgehaald.",
  promoSent: "We hebben je een mail gestuurd. Open de link erin en druk op de knop om ja te zeggen.",
  sureNeeded: "Vink het vakje aan om je kaart te sluiten.",
  closedTitle: "Kaart gesloten",
  closedText: "Je kaart is gesloten. Je gegevens en je punten zijn gewist.",
  optinTitle: "{name}: speciale aanbiedingen",
  gone: "Deze link is al gebruikt of is verlopen. Wil je nog steeds speciale aanbiedingen, vraag ze dan opnieuw aan op je kaart.",
  optinAsk: "Druk op de knop om ja te zeggen tegen speciale aanbiedingen van {name}. Je kunt ze op elk moment stopzetten op je kaart.",
  optinBtn: "Ja, stuur me speciale aanbiedingen",
  optinDone: "Bedankt. Je krijgt speciale aanbiedingen van {name}. Je kunt ze op elk moment stopzetten op je kaart.",
  stopTitle: "{name}: stop met speciale aanbiedingen",
  stopAsk: "Druk op de knop om te stoppen met speciale aanbiedingen van {name}. Je kunt ze op je kaart opnieuw aanvragen.",
  stopBtn: "Stop met speciale aanbiedingen",
  stopDone: "Klaar. Je krijgt geen speciale aanbiedingen meer van {name}.",
  stopGone: "Deze link is niet meer geldig. Je kunt speciale aanbiedingen stopzetten op je kaart.",
};

const fr: Texts = {
  tooMany: "Trop de demandes. Réessaie dans une minute.",
  notValid: "Cette adresse n'est pas valide. Demande une nouvelle carte ou un nouveau lien à l'établissement.",
  tooManyCards: "Trop de cartes ont été créées d'ici. Réessaie plus tard.",
  tooManyMails: "Trop de mails ont été demandés d'ici. Réessaie plus tard.",
  offersUnavailable: "Les offres spéciales ne peuvent pas être envoyées d'ici.",
  language: "Langue",
  joinTitle: "{name} : carte de fidélité",
  joinIntro: "Prends une carte sur ton téléphone et collecte des points. Pas besoin de compte ni d'application.",
  firstName: "Prénom",
  email: "Adresse e-mail",
  birthDate: "Date de naissance",
  optional: "(facultatif)",
  agreePoints:
    "J'accepte que {name} garde mon numéro de carte, les informations ci-dessus et les points que je collecte, uniquement pour me donner des points et des récompenses. Je peux fermer ma carte et tout faire effacer à tout moment.",
  agreePromo:
    "Je voudrais aussi recevoir les offres spéciales de {name}. C'est un choix à part, tu peux l'arrêter à tout moment, et tu recevras d'abord un mail pour le confirmer.",
  ageNote: "Tu dois avoir {age} ans ou plus pour avoir une carte. Rien de ce que tu achètes n'est gardé avec ta carte.",
  getCard: "Obtenir ma carte",
  cardTitle: "{name} : ta carte",
  showAtTill: "Montre ceci à la caisse quand tu paies.",
  addWallet: "Ajouter à Google Wallet",
  keepPage:
    "Garde cette page. C'est ta carte : ajoute-la à l'écran d'accueil de ton téléphone ou mets-la en favori. Toute personne qui a cette adresse peut voir tes points, ne la partage donc pas.",
  confirmH: "Confirme s'il te plaît",
  confirmText:
    "{name} demande de prendre <strong>{reward}</strong> ({cost} {unit}) sur ta carte. Ne dis oui que si tu es à la caisse et que tu l'as demandé.",
  yesUse: "Oui, utiliser {cost} {unit}",
  noNotMe: "Non, ce n'était pas moi",
  yourPoints: "Tes points",
  points: "{points} points",
  stamps: "{stamps} sur {goal} tampons",
  noRewards: "Aucune récompense n'est encore prévue.",
  yourChoices: "Tes choix",
  offersYes: "Tu as dit oui pour recevoir des offres spéciales.",
  stopOffers: "Arrêter les offres spéciales",
  mailWaiting:
    "Nous t'avons envoyé un mail. Ouvre le lien qu'il contient et appuie sur le bouton pour dire oui aux offres spéciales. D'ici là, tu n'en reçois pas.",
  sendAgain: "Renvoyer le mail",
  noOffers: "Je ne veux pas d'offres spéciales",
  offersNo:
    "Tu ne reçois pas d'offres spéciales. Si tu en veux, nous enverrons un lien à l'adresse de ta carte, et tu dis oui à cet endroit.",
  sendOffers: "M'envoyer des offres spéciales",
  offersNoEmail: "Tu ne reçois pas d'offres spéciales. Il faut une adresse e-mail sur ta carte, et la tienne n'en a pas.",
  download: "Télécharger ce qui est gardé à mon sujet",
  closeH: "Fermer ma carte",
  closeText: "Cela efface tes informations et tes points. Impossible de revenir en arrière.",
  closeSure: "Oui, fermer ma carte et effacer mes informations.",
  closeBtn: "Fermer ma carte",
  askYes: "Merci. Dis au personnel que tu as dit oui.",
  askNo: "Annulé. Rien n'a été pris sur ta carte.",
  promoSent: "Nous t'avons envoyé un mail. Ouvre le lien qu'il contient et appuie sur le bouton pour dire oui.",
  sureNeeded: "Coche la case pour fermer ta carte.",
  closedTitle: "Carte fermée",
  closedText: "Ta carte est fermée. Tes informations et tes points sont effacés.",
  optinTitle: "{name} : offres spéciales",
  gone: "Ce lien a déjà été utilisé ou a expiré. Si tu veux toujours des offres spéciales, redemande-les sur ta carte.",
  optinAsk: "Appuie sur le bouton pour dire oui aux offres spéciales de {name}. Tu peux les arrêter à tout moment sur ta carte.",
  optinBtn: "Oui, m'envoyer des offres spéciales",
  optinDone: "Merci. Tu recevras les offres spéciales de {name}. Tu peux les arrêter à tout moment sur ta carte.",
  stopTitle: "{name} : arrêter les offres spéciales",
  stopAsk: "Appuie sur le bouton pour arrêter les offres spéciales de {name}. Tu peux les redemander sur ta carte.",
  stopBtn: "Arrêter les offres spéciales",
  stopDone: "C'est fait. Tu ne recevras plus d'offres spéciales de {name}.",
  stopGone: "Ce lien n'est plus valide. Tu peux arrêter les offres spéciales sur ta carte.",
};

const ALL: Record<GuestLang, Texts> = { en, nl, fr };
export type GuestKey = keyof Texts;

const fill = (text: string, vars: Record<string, string | number>, safe: (v: string) => string) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? safe(String(vars[k])) : m));

const escape = (v: string) => v.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Plain words, for a title or a text answer. */
export const guestText = (lang: GuestLang, key: GuestKey, vars: Record<string, string | number> = {}): string =>
  fill(ALL[lang][key], vars, (v) => v);

/** Words for a page: the values are escaped, the text's own tags stay. */
export const guestHtml = (lang: GuestLang, key: GuestKey, vars: Record<string, string | number> = {}): string =>
  fill(ALL[lang][key], vars, escape);

/**
 * The language of one request: a tapped link (`?lang=nl`) wins, then the phone's list in its own order of preference, else English.
 * `chosen` says the guest tapped a link, so the choice is carried on to the next page.
 */
export function guestLang(query: string | undefined, header: string | undefined): { lang: GuestLang; chosen: boolean } {
  const q = (query ?? "").toLowerCase();
  if ((GUEST_LANGS as readonly string[]).includes(q)) return { lang: q as GuestLang, chosen: true };
  const wanted = (header ?? "")
    .slice(0, 300)
    .split(",")
    .map((part, i) => {
      const [tag = "", ...rest] = part.trim().split(";");
      const weight = Number(rest.join(";").match(/q=([\d.]+)/)?.[1] ?? 1);
      return { primary: tag.trim().toLowerCase().split("-")[0] ?? "", weight: Number.isFinite(weight) ? weight : 0, i };
    })
    .filter((w) => w.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.i - b.i);
  for (const w of wanted)
    if ((GUEST_LANGS as readonly string[]).includes(w.primary)) return { lang: w.primary as GuestLang, chosen: false };
  return { lang: "en", chosen: false };
}
