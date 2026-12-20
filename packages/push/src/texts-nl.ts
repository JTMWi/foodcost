/*
 * The notifications in Dutch (ADR 0015): the English text with its {{values}} is the name, informal "je", the words of the
 * glossary. A text left out is sent in English. A day written `{{date}}` is written in the language by `dayIn`.
 */
export const NL: Record<string, string> = {
  "Your roster changed": "Je rooster is gewijzigd",
  "1 new shift": "1 nieuwe shift",
  "{{count}} new shifts": "{{count}} nieuwe shifts",
  "1 changed shift": "1 gewijzigde shift",
  "{{count}} changed shifts": "{{count}} gewijzigde shifts",
  "1 shift taken off": "1 shift geschrapt",
  "{{count}} shifts taken off": "{{count}} shifts geschrapt",
  "{{parts}}. {{when}}.": "{{parts}}. {{when}}.",
  "{{date1}}": "{{date1}}",
  "{{date1}} to {{date2}}": "{{date1}} tot {{date2}}",
  "{{days}}.": "{{days}}.",
  "Days off approved": "Verlof goedgekeurd",
  "Days off not approved": "Verlof niet goedgekeurd",
  "Shift swap": "Shiftruil",
  "{{name}} offers you a shift on {{date}}.": "{{name}} biedt je een shift aan op {{date}}.",
  "{{name}} said yes to your shift of {{date}}. Your manager still has to answer.":
    "{{name}} zei ja op je shift van {{date}}. Je manager moet nog antwoorden.",
  "{{name}} said no to your shift of {{date}}.": "{{name}} zei nee op je shift van {{date}}.",
  "Your manager did not approve the swap of {{date}}. Nothing changed on the roster.":
    "Je manager keurde de ruil van {{date}} niet goed. Er is niets veranderd op het rooster.",
  "Days off asked": "Verlof gevraagd",
  "{{name}} asks for days off. {{days}}.": "{{name}} vraagt verlof. {{days}}.",
  "Open shift asked": "Open shift gevraagd",
  "{{name}} asks for the open shift of {{date}}.": "{{name}} vraagt de open shift van {{date}}.",
  "Shift swap to answer": "Shiftruil om te beantwoorden",
  "{{taker}} takes the shift of {{from}} on {{date}}. It waits for your answer.":
    "{{taker}} neemt de shift van {{from}} over op {{date}}. Het wacht op jouw antwoord.",
  "Not clocked in": "Niet ingeklokt",
  "{{name}} has not clocked in. {{date}}.": "{{name}} heeft niet ingeklokt. {{date}}.",
  "Open shift": "Open shift",
  "You did not get the open shift of {{date}}.": "Je kreeg de open shift van {{date}} niet.",
  "New task": "Nieuwe taak",
  "You have a task for {{date}}.": "Je hebt een taak voor {{date}}.",
  "Task not started": "Taak niet gestart",
  "Start your task now": "Start je taak nu",
  "A task of {{date}} has not been started.": "Een taak van {{date}} is niet gestart.",
  "A task of {{date}} has to be started now to be finished before your shift ends.":
    "Een taak van {{date}} moet nu starten om klaar te zijn voor je shift eindigt.",
  "{{name}} has a task of {{date}} that has not been started.": "{{name}} heeft een taak van {{date}} die niet gestart is.",
  "{{name}} has a task of {{date}} that has to be started now to be finished before the shift ends.":
    "{{name}} heeft een taak van {{date}} die nu moet starten om klaar te zijn voor de shift eindigt.",
  "Backup failed": "Backup mislukt",
  "Backup copy failed": "Backupkopie mislukt",
  "The nightly backup could not be made. Open the back office, Backups, to see why.":
    "De nachtelijke backup kon niet gemaakt worden. Open de back office, Backups, om te zien waarom.",
  "The nightly backup was made, but not every copy reached its place. Open the back office, Backups.":
    "De nachtelijke backup is gemaakt, maar niet elke kopie is op zijn plaats geraakt. Open de back office, Backups.",
  "An order is due": "Een bestelling is aan de beurt",
  "An order for the delivery of {{date}} has to go out today.": "Een bestelling voor de levering van {{date}} moet vandaag de deur uit.",
  "Allergens to check": "Allergenen om na te kijken",
  "1 ingredient needs a second look at its allergens.": "1 ingrediënt heeft een tweede blik nodig op zijn allergenen.",
  "{{count}} ingredients need a second look at their allergens.": "{{count}} ingrediënten hebben een tweede blik nodig op hun allergenen.",
  // Mail (packages/shifts/src/mailbox.ts)
  "from {{start}}": "vanaf {{start}}",
  "{{date}}, {{span}}": "{{date}}, {{span}}",
  "{{line}} at {{site}}": "{{line}} in {{site}}",
  "the site": "de site",
  "{{now}} (was {{was}})": "{{now}} (was {{was}})",
  "Hello {{name}},": "Hallo {{name}},",
  "New shifts:": "Nieuwe shifts:",
  "Changed shifts:": "Gewijzigde shifts:",
  "Taken off your roster:": "Van je rooster gehaald:",
  "{{product}}: your roster changed": "{{product}}: je rooster is gewijzigd",
  "Your days off were approved: {{days}}.": "Je verlof is goedgekeurd: {{days}}.",
  "Your request for days off was not approved: {{days}}.": "Je aanvraag voor verlof is niet goedgekeurd: {{days}}.",
  "Your manager wrote: {{answer}}": "Je manager schreef: {{answer}}",
  "{{product}}: days off approved": "{{product}}: verlof goedgekeurd",
  "{{product}}: days off not approved": "{{product}}: verlof niet goedgekeurd",
  "Your manager did not approve the shift swap. Nothing changed on the roster.":
    "Je manager keurde de shiftruil niet goed. Er is niets veranderd op het rooster.",
  "{{product}}: shift swap not approved": "{{product}}: shiftruil niet goedgekeurd",
  "You get this mail because your manager planned you in Shifty. Open the app to see your shifts and to stop these mails.":
    "Je krijgt deze mail omdat je manager je ingepland heeft in Shifty. Open de app om je shifts te zien en om deze mails te stoppen.",
  // Invitation mail (apps/server/src/invitation-mail.ts)
  "{{product}}: {{inviter}} invited you to {{company}}": "{{product}}: {{inviter}} heeft je uitgenodigd voor {{company}}",
  "{{inviter}} invited you to join {{company}} on {{product}}.":
    "{{inviter}} heeft je uitgenodigd om bij {{company}} te komen werken in {{product}}.",
  "Open this link to set up your account:": "Open deze link om je account aan te maken:",
  "If you did not expect this, you can ignore this mail.": "Verwachtte je dit niet? Dan kun je deze mail negeren.",
};
