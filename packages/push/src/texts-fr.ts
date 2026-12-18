/*
 * The notifications in French (ADR 0015): the English text with its {{values}} is the name, informal "tu", the words of the
 * glossary (a shift is "service", the roster "planning"). A text left out is sent in English. A day written `{{date}}` is
 * written in the language by `dayIn`.
 */
export const FR: Record<string, string> = {
  "Your roster changed": "Ton planning a changé",
  "1 new shift": "1 nouveau service",
  "{{count}} new shifts": "{{count}} nouveaux services",
  "1 changed shift": "1 service modifié",
  "{{count}} changed shifts": "{{count}} services modifiés",
  "1 shift taken off": "1 service retiré",
  "{{count}} shifts taken off": "{{count}} services retirés",
  "{{parts}}. {{when}}.": "{{parts}}. {{when}}.",
  "{{date1}}": "{{date1}}",
  "{{date1}} to {{date2}}": "{{date1}} au {{date2}}",
  "{{days}}.": "{{days}}.",
  "Days off approved": "Congé approuvé",
  "Days off not approved": "Congé non approuvé",
  "Shift swap": "Échange de service",
  "{{name}} offers you a shift on {{date}}.": "{{name}} te propose un service le {{date}}.",
  "{{name}} said yes to your shift of {{date}}. Your manager still has to answer.":
    "{{name}} a dit oui pour ton service du {{date}}. Ton manager doit encore répondre.",
  "{{name}} said no to your shift of {{date}}.": "{{name}} a dit non pour ton service du {{date}}.",
  "Your manager did not approve the swap of {{date}}. Nothing changed on the roster.":
    "Ton manager n'a pas approuvé l'échange du {{date}}. Rien n'a changé dans le planning.",
  "Days off asked": "Congé demandé",
  "{{name}} asks for days off. {{days}}.": "{{name}} demande un congé. {{days}}.",
  "Open shift asked": "Service ouvert demandé",
  "{{name}} asks for the open shift of {{date}}.": "{{name}} demande le service ouvert du {{date}}.",
  "Shift swap to answer": "Échange de service à traiter",
  "{{taker}} takes the shift of {{from}} on {{date}}. It waits for your answer.":
    "{{taker}} reprend le service de {{from}} le {{date}}. Il attend ta réponse.",
  "Not clocked in": "Pas pointé(e)",
  "{{name}} has not clocked in. {{date}}.": "{{name}} n'a pas pointé. {{date}}.",
  "Open shift": "Service ouvert",
  "You did not get the open shift of {{date}}.": "Tu n'as pas eu le service ouvert du {{date}}.",
  "New task": "Nouvelle tâche",
  "You have a task for {{date}}.": "Tu as une tâche pour le {{date}}.",
  "Task not started": "Tâche non commencée",
  "Start your task now": "Commence ta tâche maintenant",
  "A task of {{date}} has not been started.": "Une tâche du {{date}} n'a pas été commencée.",
  "A task of {{date}} has to be started now to be finished before your shift ends.":
    "Une tâche du {{date}} doit être commencée maintenant pour être terminée avant la fin de ton service.",
  "{{name}} has a task of {{date}} that has not been started.": "{{name}} a une tâche du {{date}} qui n'a pas été commencée.",
  "{{name}} has a task of {{date}} that has to be started now to be finished before the shift ends.":
    "{{name}} a une tâche du {{date}} qui doit être commencée maintenant pour être terminée avant la fin du service.",
  "Backup failed": "Sauvegarde échouée",
  "Backup copy failed": "Copie de sauvegarde échouée",
  "The nightly backup could not be made. Open the back office, Backups, to see why.":
    "La sauvegarde de la nuit n'a pas pu être faite. Ouvre le back office, Sauvegardes, pour voir pourquoi.",
  "The nightly backup was made, but not every copy reached its place. Open the back office, Backups.":
    "La sauvegarde de la nuit a été faite, mais toutes les copies ne sont pas arrivées à leur place. Ouvre le back office, Sauvegardes.",
  "An order is due": "Une commande est à passer",
  "An order for the delivery of {{date}} has to go out today.": "Une commande pour la livraison du {{date}} doit partir aujourd'hui.",
  "Allergens to check": "Allergènes à vérifier",
  "1 ingredient needs a second look at its allergens.": "1 ingrédient demande un second regard sur ses allergènes.",
  "{{count}} ingredients need a second look at their allergens.": "{{count}} ingrédients demandent un second regard sur leurs allergènes.",
  // Mail (packages/shifts/src/mailbox.ts)
  "from {{start}}": "à partir de {{start}}",
  "{{date}}, {{span}}": "{{date}}, {{span}}",
  "{{line}} at {{site}}": "{{line}} à {{site}}",
  "the site": "le site",
  "{{now}} (was {{was}})": "{{now}} (avant : {{was}})",
  "Hello {{name}},": "Bonjour {{name}},",
  "New shifts:": "Nouveaux services :",
  "Changed shifts:": "Services modifiés :",
  "Taken off your roster:": "Retirés de ton planning :",
  "{{product}}: your roster changed": "{{product}} : ton planning a changé",
  "Your days off were approved: {{days}}.": "Ton congé a été approuvé : {{days}}.",
  "Your request for days off was not approved: {{days}}.": "Ta demande de congé n'a pas été approuvée : {{days}}.",
  "Your manager wrote: {{answer}}": "Ton manager a écrit : {{answer}}",
  "{{product}}: days off approved": "{{product}} : congé approuvé",
  "{{product}}: days off not approved": "{{product}} : congé non approuvé",
  "Your manager did not approve the shift swap. Nothing changed on the roster.":
    "Ton manager n'a pas approuvé l'échange de service. Rien n'a changé dans le planning.",
  "{{product}}: shift swap not approved": "{{product}} : échange de service non approuvé",
  "You get this mail because your manager planned you in Shifty. Open the app to see your shifts and to stop these mails.":
    "Tu reçois ce mail parce que ton manager t'a planifié(e) dans Shifty. Ouvre l'appli pour voir tes services et arrêter ces mails.",
  // Invitation mail (apps/server/src/invitation-mail.ts)
  "{{product}}: {{inviter}} invited you to {{company}}": "{{product}} : {{inviter}} t'invite à rejoindre {{company}}",
  "{{inviter}} invited you to join {{company}} on {{product}}.": "{{inviter}} t'invite à rejoindre {{company}} sur {{product}}.",
  "Open this link to set up your account:": "Ouvre ce lien pour créer ton compte :",
  "If you did not expect this, you can ignore this mail.": "Tu ne t'attendais pas à ce message ? Tu peux simplement l'ignorer.",
};
