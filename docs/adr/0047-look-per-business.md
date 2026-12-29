# 0047: A look per business

Status: accepted (27 Dec 2026, first step; John chose "Yes, build it as described")

## Context

John wants customers' systems to look very different from each other, while every page inside one customer's system looks the same ("Our own Foodcost framework" plan, 27 Dec 2026). Until now the look (the three themes, light, dark or high contrast, roomy or compact) was a choice each person made in their own browser, kept in `localStorage`. There was no look per business, no file to hand a customer, and nothing for a later template editor to save into.

## Decision

- A business has one **look**: a small set of settings, kept as JSON in the company setting `ui.look` and in the backup file (the base part). It names a starting look (one of the three themes), roomy or compact, and may lay over it the band's colours, the main button's colours, a font and a corner shape. Nothing else: no style sheet, no script, no free value.
- The rule lives in `packages/auth/src/look.ts` (`cleanLook`, `getLook`, `setLook`): every value comes from a fixed list, a colour is `#rrggbb`, and a background and its text come as a pair whose contrast is at least 4.5 to 1 (WCAG AA), refused otherwise with the field named. What is saved has passed the check. The shared design package keeps the same lists in `packages/ui/src/look.ts`; a server test keeps them in step.
- The server answers the look on `/api/me` (`activeCompany.look`) and on a screen's `/config`, so every app gets it with the request it already makes. Routes: `GET /look` (every member, in the app only), `PUT`/`DELETE /look` (`settings write`, behind the back office door, logged as `look.changed`). Export and import of a look as a file happen in the browser (`apps/admin/src/look-file.ts`), so a look made on one server can be handed to another business.
- The apps follow it through `rememberLook` (`@foodcost/ui`), called beside `rememberAccess`: the `AppearanceProvider` draws the business's theme and spacing, lays the colours, font and corners on the page as custom properties through the CSSOM (no inline style, so the CSP stays `'self'`), and loads the font. The business's look wins over the person's own theme and spacing; **light, dark or high contrast stays each person's own**, and in high contrast the business's colours are not applied, so that mode keeps its promise. The Account screen says so instead of offering the theme chips.
- The back office page Management, Look (`apps/admin/src/screens/Look.tsx`) edits the look with a live preview made of the shared parts in a box that carries the look's values, refuses to save a faint pair, and has the file buttons. It is the seed of the maker's editor: that editor is this page with more controls.

## Amendment, 29 Dec 2026: looks under a name, and whole sample pages

- A business keeps a **library** of looks under a name, as JSON in the company setting `ui.looks` (`{ v: 1, looks: SavedLook[] }`, in the backup with the base part; at most 20, names unique in the business, capitals or not). `listSavedLooks`, `saveSavedLook` and `removeSavedLook` in `packages/auth/src/look.ts`; a saved look goes through `cleanLook` like the live one, and one that no longer passes is left out of the list. The live look stays `ui.look`: the library changes nothing anyone sees until a look is sent to `PUT /look`. Routes `GET`/`POST /looks`, `PUT`/`DELETE /looks/:id` (`settings write`, behind the back office door, in the app only). A look file carries the look's name; a file without one still reads.
- The Look page lists the library, opens one look into the form (the live one first), keeps a changed one with Save (and sends it to `/look` too when it was the live one), makes a copy, and gives a look to everyone with "Use for the business". A loaded file becomes a new look for the list, never a change to the one open.
- The preview is now three whole sample pages, a list, a form and a detail page, built from the same `fc-*` classes as every screen, at phone or desk width (`LookSamples.tsx`; drawn at natural width and shrunk to the box, `inert`). This is the middle of the editor to come: the places a later step lets the maker drag are these pages' tab menu, action menu, filters and sidebar.

## Amendment, 29 Dec 2026: the kitchen display's layout in a look

- A look may say how a **kitchen display draws its orders** (`Look.kitchen`, `KitchenLook` in both packages, lists `KITCHEN_LAYOUTS`, `KITCHEN_COLUMNS`, `KITCHEN_FIRSTS`, `KITCHEN_TEXTS`, kept in step by the same server test): one card per order or one row per order (`layout`), how many cards across or as many as fit (`columns`, 2 to 6 or null), what a card shows first (`first`: the order's name, how long it has waited, or its dishes) and the text size (`text`: normal, large, larger). The four standard choices together are kept as `kitchen: null`, so a look that chose nothing changes nothing on a display, and a business without a look is untouched.
- The display reads it from the look its `/config` already answers (`lookOf` in `apps/screen/src/modes/order-look.ts`, `kitchenLookOf` in `@foodcost/ui`) and draws it with classes on the orders' grid and on each card (`ticketsClass`, `ticketClass`; the rules are in the screen app's own style sheet). The per-screen switches of the back office (the other stations' line, the timer numbers) stay on the screen's form: they are about one screen, a look is about every display of the business. The prep display shares the orders page and so follows it too.
- The Look page gets the fieldset "Kitchen display" and a fourth sample page, a TV with four open orders, drawn in the back office's own classes with the same four choices (the display's style sheet is not loaded there).
- Not in this step: which details a card shows (notes, add-ons, timers) as choices, a look per screen, and the dish list in a row of the list layout keeping the "dishes first" choice (in a row the dishes already stand beside the rest).

## Consequences

- One customer's system can already differ from another's in colours, font, shape and spacing without a line of code per customer.
- Not in this step: every size and width as a named value, the layout choices (menu place, lists as rows or cards, button place), the templates per kind of screen, the drag-and-drop editor, and looks per screen and per person. Each is a later step of the same plan.
- A new theme is still a new entry in `tokens.ts`, and it joins `LOOK_THEMES` in both packages; a new font a business may choose is a name in `LOOK_FONTS` of both packages, a family in `LOOK_FONT_FAMILIES` and a loader in `theme.tsx`.
