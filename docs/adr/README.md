# Architecture decision records

One short file per decision that would be expensive to reverse: the context, what we chose, and what it costs.
Number them in order and never rewrite an accepted one; supersede it with a new record instead.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-company-isolation.md) | Keep companies apart in code and in the database | Accepted |
| [0002](0002-pos-ready-data-model.md) | Shape the first data model so a till and kitchen display can plug in | Accepted |
| [0003](0003-sign-in.md) | Sign-in with Better Auth, wrapped in our own package | Accepted |
| [0004](0004-staff-and-payroll-data.md) | Keep staff, contracts and Dimona records ready for scheduling and payroll | Accepted |
| [0005](0005-change-history.md) | Record every edit so it can be shown and undone | Accepted |
| [0006](0006-till-adapters.md) | Connect tills through one adapter contract | Accepted |
| [0007](0007-future-team-apps.md) | Keep the door open for tasks, clock-in and floor plans | Accepted |
| [0008](0008-api-tokens.md) | One API, reached by the app and by personal API tokens | Accepted |
| [0009](0009-inventory-app.md) | Inventory as a second front end, stocktakes as events | Accepted |
| [0010](0010-fiscal-mode-per-site.md) | Each site is fiscal one way: a registered till or our own till | Accepted |
| [0011](0011-own-till-private-repository.md) | Our till is a separate product in a private repository, joined by a public contract | Accepted |
| 0012 | Fiscal records are an append-only journal | Kept in the till's repository (ADR 0011) |
| [0013](0013-kitchen-screens-never-a-till.md) | Kitchen screens never act as a till | Accepted |
| [0014](0014-pdf-and-excel-libraries.md) | Read PDFs and Excel files with maintained libraries | Accepted |
| [0015](0015-screen-text-in-catalogues.md) | Screen text lives in catalogues, read with i18next | Accepted |
| [0016](0016-prep-stock-and-cost-on-movements.md) | Stock of what the kitchen makes; the price of the moment on stock events | Accepted |
| [0017](0017-shift-planning-app.md) | Shift planning as a third app that can run alone | Accepted |
| [0018](0018-set-up-wizard-and-settings-file.md) | A set-up wizard, and a settings file second to the environment | Accepted |
| [0019](0019-roster-and-publish.md) | The roster: shifts as rows, a publish as an event | Accepted |
| [0020](0020-checks-papers-and-the-dimona-list.md) | Checks on the roster, a person's papers and the Dimona list | Accepted |
| [0021](0021-the-shift-form-templates-and-dimona-views.md) | The shift form, day and month templates, and the Dimona list in more places | Accepted |
| [0022](0022-tasks-add-on.md) | Tasks: an add-on of shift planning, levels and the Chef role | Accepted |
| [0030](0030-pack-sizes-and-the-pack-rule.md) | Several pack sizes per ingredient and the rule that picks the packs | Accepted |
| [0031](0031-production-plans.md) | Production plans feed the suggested orders | Accepted |
| [0033](0033-web-push.md) | Web push: notifications on a person's own phone, like mail, with the server's own key pair | Accepted |
| [0034](0034-optional-parts.md) | Optional parts: a business uses only what it needs; switches per business, one program and one database | Accepted |
| [0037](0037-floor-plan-and-reservations.md) | The floor plan and reservations: tables with seats, one optional part | Accepted |
| [0035](0035-accounting.md) | Accounting: the books; double entry, locked posted entries, gapless numbers, optional part | Accepted |
| [0036](0036-managers-of-people.md) | Managers of people: one main manager, extra managers with chosen authorities | Accepted |
| [0032](0032-home.md) | Home: the first screen, tiles by permission, own hours from the clock | Accepted |
| [0029](0029-back-office-screens-and-kiosk.md) | Back office, paired screens, the PIN kiosk and place rules | Accepted |
| [0028](0028-allergen-display.md) | Allergen display: who checked, three states, and a database never says "none" | Accepted |
| [0027](0027-roles-as-data-and-chef-planning.md) | Roles as data, presets, several roles per person, and chefs who plan | Accepted |
| [0026](0026-swaps-and-calendar.md) | Shift swaps and a private calendar address | Accepted |
| [0025](0025-mail.md) | Mail: roster mail and invitations through an outbox | Accepted |
| [0024](0024-clock-and-timesheets.md) | Clock-in, timesheets and attendance, as events and two tables | Accepted |

## Parked

What ADRs 0004 (Dimona declarations), 0006, 0010 and 0011 (tills) prepared in code is parked since 10 December 2026: the
tables and packages stay, unused, and get no new code until the feature is being built. The decisions stand. See
"Reserved, not in use yet" in `CLAUDE.md`. Staff and contracts left that list on 11 December 2026 (ADR 0017).

See also [0039](0039-price-requests.md): price requests to suppliers (optional part `requests`, print and copy, nothing sent).

See also [0038](0038-quotes.md): quotes for customers (optional part `quotes`, immutable versions, no sale).

See also [0040](0040-guest-loyalty.md): guest loyalty (optional part `loyalty`, consent log, sealed details, ledger without purchases).

See also [0042](0042-online-orders.md): orders from guests (optional part `online`, secret address per site, pay at pickup, nothing paid online yet).

See also [0043](0043-invitation-makes-the-person.md): an invitation that makes the person (switch `people invite`, `invitation_people`, link by id, email as fallback).

See also [0045](0045-bar.md): bar support, step 1 (centilitre and decilitre, a cost target per menu group, "Set up a bar").

See also [0044](0044-rentout.md): RentOut, equipment rental as a product of its own (install mode `rental`, part `rental`, app at `/rent/`).

See also [0046](0046-stock-alone.md): stock alone, an install without recipes and food costing (install mode `stock`).

See also [0049](0049-partner-hooks.md): partner hooks, telling other programs what happens (signed messages, queue and log; ask hooks later).

See also [0047](0047-look-per-business.md): a look per business (setting `ui.look`, fixed lists and a contrast check, `rememberLook`, Management, Look).

See also [0048](0048-sign-in-with-a-provider.md): sign in with Google through an invitation (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `user.validateUserInfo`).

See also [0050](0050-templates.md): templates, the arrangement a kind of screen follows (settings `ui.template.<kind>` and `ui.templates`, slots and blocks, the editor, the foldout sidebar).

See also [0051](0051-food-safety.md): food safety records, starting with temperature checks (part `apps.foodsafety`, package `@foodcost/foodsafety`, migration 0122).
