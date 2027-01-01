# 0034 Optional parts: a business uses only what it needs

Date: 2026-12-16 · Status: accepted (phases 1 and 2 built)

## Context
Foodcost grew from food costing into shift planning, tasks, store screens and the connection to our own till. John
wants a business to use only the parts it needs and to hide the rest, and whatever is on to work together with no
set-up between the parts. The assessment doc "Splitting Foodcost into optional components" and his answers of
16 December 2026 are the source.

## Decision
- **One program, one image, one database; switches per business.** No separate packages or images, no licence keys
  and no list per install: the owner of the business decides (back office, Apps). Every install runs every migration
  and holds every table whatever is on, so switching a part on later, a restore and an update all stay the same.
- **The parts** (`packages/auth/src/apps.ts`): food costing (`kitchen`), stock (`stock`, new), the inventory app
  (`inventory`), shift planning (`shifts`), tasks (`tasks`), the Dimona list (`dimona`), store screens (`screens`, new)
  and the till (`till`, new). `APP_NEEDS` says what each stands on: stock and the till need food costing, the inventory
  app needs stock, tasks need shift planning, store screens need nothing. A part whose need is off is off whatever was
  chosen for it (`withNeeds`), and its own choice is kept for when the need comes back.
- **Stock is an add-on of food costing, never the other way.** Stock counts the ingredient list, which food costing
  holds. Stock without recipes was weighed and turned down (John, C2).
- **Off closes the routes, for everyone.** `appsOfPath` (`apps/server/src/app-routes.ts`) names the parts a path needs;
  one that is off answers 403 with `appOff`, naming the switch to look at (food costing when stock is off because of
  it). The menus a screen shows need food costing and store screens both. A paired screen and an enrolled till hub get
  the same 403, never a 401: they stay paired and go on when the part is on again.
- **Off deletes nothing and stops no record.** With stock off, what is sold and what the kitchen finishes is still
  written down as it was, so the figures are there when stock is switched on again; only the stock routes and screens
  are closed.
- **The new switches start on.** A business that never chose keeps everything it had before they existed.
- **Parts work together by themselves.** A link between two parts shows when both are on and leaves no gap when one
  is off (a recipe task is a plain task without food costing; a till sale moves stock only where there is stock).
  Each link has a test with both on and with one off (`apps/server/test/optional-parts.test.ts`, "parts that work together").
- **Every screen follows the switches (phase 2).** The phone app keeps the parts it loaded (`setParts` in
  `apps/web/src/api.ts`) and its helpers ask them: with stock off `countsStock`, `setsUpStock` and `plansProduction`
  say no whatever the role allows, so "made", planned batches and "into stock" on an invoice are not offered. The Stock
  tab goes; the orders for the kitchen, which sit under it, get the tab as "Orders". Home asks the server, which answers
  nothing about stock. The back office menu leaves out Screens, Kitchen stations and Menus on screens without store
  screens and Till without the till (`groupsFor`); the Roles screen leaves out the switches of a part that is off
  (`areaShown`; a role keeps them). A paired screen says it is switched off and starts again by itself. "An order is
  due" is neither offered nor sent without stock, and an invoice puts nothing into stock (403 with `appOff`).
- **A front end treats a part it was not told about as on** (`apps.stock !== false`), so an older answer hides nothing.
- **Later parts are born optional.** Payrolling and accounting each arrive with a switch, a need and a backup part of
  their own.

## Consequences
- A new route belongs to food costing unless `appsOfPath` names it otherwise; a new part is a name in `APP_NAMES`, a
  line in `APP_NEEDS`, its paths, its words in `OFF`, the body shape of `PUT /apps`, its setting in the backup's
  `SETTING_PART` and a switch on the Apps screen.
- Four combinations are tested on every release: shift planning alone, food costing alone, food costing with stock,
  and everything on. Others work by the same rules but get less checking.

## Every combination is tested (John, 2026-12-16)

Not a short list of supported bundles: `apps/server/test/part-combinations.test.ts` saves each of the 96 settings of the
seven switches that the server accepts (128, less the 32 with food costing and shift planning both off) and asks one
route per part. What a part stands on leaves 40 different results. It checks the server, which decides; the screens and
the browser walk-through are not run once per combination.

## Amendment, 1 January 2027: one part is switched on by a licence code

John's decision of 31 December 2026 for the framework for making templates (ADR 0050): the template editor is inactive in a
customer's install until it is bought, and is switched on by a licence code. That is one exception to "no licence keys" above, and
it changes nothing else:

- **The part `templates`** (the editor, the library of templates and a live template of the business's own) is a switch like the
  others, off until chosen, standing on nothing. The gallery and the standard templates are not part of it, and a live template
  keeps being drawn while it is off: off closes only the editing, and "back to the standard arrangement" stays free, so a business
  whose licence ended keeps what it made and can always undo it.
- **Where the server has a public key** (`TEMPLATES_LICENCE_PUBLIC_KEY`, in `.env` or on the Server settings page, John's choice of
  1 January: a setting, so it is set without a new release), the part goes on only by entering a code under Apps
  (`POST /apps/licence`): one short text, `FCTP1.<payload>.<signature>`, Ed25519, checked offline (`packages/auth/src/licence.ts`);
  the payload names the customer, the business's VAT number (a code for a business is refused in another), the day it was made and,
  optionally, the last day it holds (left out = bought once). The code is kept as the company setting `templates.licence` (in the
  backup's base part: not a secret, and it can't be forged) and the security log gets a line, never the code. Once the end day has
  passed the part is off again (`getCompanyApps` reads the end day from the code), and the switch alone says to enter a new code.
  Thirty days before the end the Apps page says so.
- **Without a public key** nothing changes for anyone: the part is switched on by the owner like any other, so an install of one's own
  and this repository's tests need no code. The seller makes the pair and signs codes with `scripts/licence.mjs`; the private key never
  enters a repository.
- The exhaustive test of the switches (`part-combinations.test.ts`) does not take this part into its power set (it stands on nothing,
  nothing stands on it, and doubling that test's six minutes buys no new result); `templates-licence.test.ts` asks its routes in both
  states instead, and `optional-parts.test.ts` gives its paths their part.

