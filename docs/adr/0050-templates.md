# 0050: Templates, the arrangement a kind of screen follows

Status: accepted (31 Dec 2026, second step of the plan "Framework for making templates"; John decided the ten open points on 31 Dec and said "proceed with the next phase")

## Context

A look ([0047](0047-look-per-business.md)) says what a business's pages look like: colours, font, spacing, where the three menus stand. John wants to make **templates** too, for himself and for customers: the arrangement a kind of screen follows, which a page draws its parts in, rearranged in an editor with blocks (the plan doc "Framework for making templates", 31 Dec 2026: Proposal A, slots and blocks, with a device switch, an inserter, and later regions dragged and resized on a coarse grid). The first step was the gallery under Management, Templates (PR 450). This is the second: the template as data, and the editor's frame.

## Decision

- A **template** is settings only, like a look: for each type of page a kind of screen has, which **blocks** stand in which **slot** and in what order, plus what holds for the whole kind (today how the sidebar folds at a desk). Four kinds (`TEMPLATE_KINDS`: back office, staff screens, customer screens, till and CheckOut); a kind without pages yet (customer, till) has no template file and its gallery still opens the Look page. The slots of a page are fixed (`filters` under the action menu, the page `body`, a `sidePanel` beside the body at a desk, a `foot`), every block has the slots it may stand in (`BLOCK_SLOTS`), and the page's own `content` stands in the body exactly once. The rule is `packages/auth/src/template.ts` (`cleanTemplate`, English messages with the field) and `packages/ui/src/template.ts` (`templateProblems`, the same rules as keys for the editor's live checks; `standardTemplate` is what the pages draw today); a server test keeps the lists in step. Never pixels, style text or script in a template: the content security policy stays `'self'`, and every arrangement is one the tests can walk.
- Kept as JSON in the company settings `ui.template.<kind>` (the live one) and `ui.templates` (the library under a name, at most 20, names unique), both in the backup with the base part. Routes like the look's (`apps/server/src/template-routes.ts`): `GET /template?kind=` for every member in the app only, `PUT`/`DELETE /template` and `/templates` with `settings write` behind the back office door, logged as `template.changed`. The library changes nothing anyone sees until a template is sent to `PUT /template`.
- The **editor** is the back office page `#template/<id or standard-<kind>>/<page>` (`apps/admin/src/screens/TemplateEditor.tsx`): a sample page drawn from the data (`template-page.tsx`, `ArrangedPage`) at the width of a device (phone, tablet, desk), with a grip on every block (the Look page's grip, now shared as `Grip` in `look-move.tsx`: drag, or pick up and put down with a button in each slot it may go to), an inserter that adds a block, an outline that orders blocks and takes one off, the checks live, Undo, Save, "Use for the business" and Delete. The standard template opens read-only and is saved as a copy. The menus stay where the look puts them, the same on every page, and are moved on the Look page.
- The **foldout sidebar**: `Template.sidebar` is `open` (as today), `folded` (a rail of first letters that opens while the pointer or the focus is on it) or `auto` (the rail in a window under 1400 px). `applyTemplate` sets `data-fc-sidebar-fold` on the page's root and the rules at the end of `packages/ui/src/styles.css` draw it, inside the desk width; a phone keeps the bottom bar. The back office fetches its template after `/api/me` and applies it; the editor applies a change at once.
- Not in this step, in the order planned: the real pages drawing the blocks a template names (today only the sidebar's fold reaches them; the sample pages show the rest), per-page menu places with the menus' lock, regions dragged and resized on the coarse grid per device width, the licence code that switches the editor on in a customer's install (an amendment to [0034](0034-optional-parts.md)), the layout field in the till contract, and the checked CSS file a template may carry.

## Amendment, 31 Dec 2026: the pages follow the template (third step, first part)

- A real page follows the live template through `Arranged` (`packages/ui/src/arranged.tsx`), which takes the place of `Body`: the screen hands its pieces by the block's name (the search box, the filter row, the figures, the help line, a second row of buttons) in the order it draws them itself, and its own content as children. Without a live template of its kind the page draws its pieces in its own order in the body, as before; with one, each slot draws the blocks it names that the page has (`fc-arr__filters` under the action menu, the body, `fc-arr__panel` beside it at a desk, `fc-arr__foot`), the content is always drawn, and a piece the template does not name is left out: what the editor shows is what the page does.
- The live templates of the kinds with pages come along on `/api/me` (`activeCompany.templates`), remembered by `rememberTemplates(raw, kind)` beside `rememberLook`; the kind an app's own pages are (`backOffice` for the back office, `staff` for the phone, Stock and shift apps) also has its sidebar fold applied to the page's root there, so the back office no longer fetches its template separately. The editor's "Use for the business" and "Back to the standard template" call `rememberTemplate` for the same page.
- Converted in this part: the back office's Texts (filter row, search box and its intro as the help line), Roles, Templates and Look (their intro as the help line) and Team (declared, no pieces yet). The overview is a page of its own kind (groups of cards), not a list, form or detail page, and is not arranged. The figures block waits for a page that shows figures (the staff screens' detail pages, next part).

## Amendment, 1 Jan 2027: the staff screens follow the template (third step, second part)

- The phone app, the Stock app and Shifty call `rememberTemplates(me.activeCompany.templates, "staff")` beside `rememberLook` (at the cached start and after `/me`), so the staff template's sidebar fold reaches their pages too.
- Converted, all as list pages of the kind `staff`: the phone app's Prices (search box, filter row), Recipes (search box, the cookbook row as the filter row), Menu (search box, the over-target row as the filter row) and Allergens of ingredients (search box, filter row); the Stock app's Everything in stock (the Food/Non-food chips and the All/To order chips together as the filter row, then the search box; its "/" key finds the page's search box wherever the template put it); Shifty's People (declared, no pieces) and the Roster (the site, the view and the filters together as the filter row; the week, month and quarter are its content). The recipe page is the first detail page: the cost per serving is its figures block, so it now stands first, as the standard arrangement (`figuresStrip`, then content) says, above the photos and the scale field.
- Not arranged: Home (blocks of its own, ADR 0032), the forms (they declare no pieces yet), Nutrition lookups and Quick find (a lookup and a finder, not lists), the shift form and My shifts (a person's own page, not a list). A template that names a block a page does not hand over changes nothing on that page.

## Amendment, 1 Jan 2027: the menus per page, with the lock (third step, third part)

- John's decision of 31 Dec: the menus are locked by default, and the lock is per kind of screen. A template has `menus`: `locked` (the standard: the three menus stand where the Look page puts them, on every page of the kind) or `free` (each type of page may say where they stand). With the menus free, an arrangement may carry `menus` (`MenuPlaces`, the same lists as the look's: tab menu in the band or a row, action menu at the top or the bottom, sidebar at the left or the bottom); null = the look's places. The server checks the places against the look's lists (`packages/auth/src/template.ts`, `MENU_LOCKS` kept in step with the shared package by the same test); a template sent without the lock is locked, and a page's places are kept as sent whatever the lock, so switching the lock off and on loses nothing.
- On the real pages the page on show says which it is (`Arranged` calls `showPage(kind, page)` in the template store), and `setPageMenus` in `packages/ui/src/look.ts` lays that page's places on the page's root in place of the look's, through the same three attributes (`MENU_ATTRIBUTES`), so the style sheet and the Look page's rules do not change; `applyLook` on the root keeps them when the provider lays the look again, and every other element (a sample box) still gets the look's. When the page goes, the look's places come back. With the menus locked, or on a page that says nothing, nothing happens.
- In the editor a chip row "Menus" (The same on every page / Each type of page its own) stands under the sidebar's fold. Free, the sample page gets the menus' grips of the Look page back (`Fitted` takes `menus` and `sample`), a move is that page's own places (put back to the look's places, the page says nothing again: "As on the Look page"), the status line says what is being moved, and Escape puts it down. The editor keeps the rule of ADR 0047 that a phone always has the bottom bar: the sidebar's grip shows at desk width only.


## Amendment, 1 Jan 2027: regions on the coarse grid (fourth step, first part)

- John's wish of 31 Dec, "if not too difficult": the regions of a page dragged and resized to custom positions. The four slots are the regions. Each type of page gets a layout grid per device width (`GRID_WIDTHS`: a phone has 1 column, a tablet 8, a desk 12, `GRID_COLUMNS`; `GRID_ROWS` = 6 rows), and an arrangement may carry `places` per width: for every region the column it starts in and how many it spans, the row it starts in and how many it spans, whole cells counted from 1. The rules, checked by `cleanTemplate` on the server and shown live by `templateProblems` in the editor: a place is whole cells inside the grid of its width (`placeOutside`), no two regions overlap (`placesOverlap`), and where a width has places every region has one (a region with no blocks keeps its cell empty, so what the editor shows is what the page does). A width without places (`standardPlaces` is what that draws) is left as the pages always were, so a template nobody dragged changes nothing; `withPlaces` sets or takes off a width's places and drops the field once no width has any, so such a file compares equal to one that was put back. On a phone the grid has one column: only the order of the regions changes there.
- On a real page with places for any width, `Arranged` draws the four regions as the children of one grid (`.fc-arr`) that says the width it is drawn at (`data-width`: a desk inside a desk screen from 1100 px, a tablet from 700 px, else a phone, followed through `matchMedia`) and lays that width's places on the container and the regions as custom properties (`placeProperties`: the columns, the row tracks with the body's rows taking the room that is left, and each region's cells), set through the CSSOM like the look, never a style attribute or style text, so the content security policy stays `'self'` and no style file per business is written. The rules at the end of `packages/ui/src/styles.css` read them (`.fc-arr--placed`); for a width without places the same four regions are drawn as before (under each other, at a desk the side panel beside the body). A page whose arrangement has no places keeps the older structure untouched.
- A template with places for a tablet on any page widens the kind's pages to 820 px from 700 px (`applyTemplate` sets `data-fc-wide="tablet"` on the root), because until now every page narrower than a desk was the phone's column and the tablet's grid had nowhere to be drawn.
- Not in this part: the editor (the regions' grips, the resize handles and the keyboard, the next PR of the same step); pushing other regions aside on a drop (a drop that overlaps is refused, John's choice of 1 Jan); new kinds of region; the till and customer screens (no pages yet).

## Amendment, 1 Jan 2027: the regions in the editor (fourth step, second part)

- On the sample page every region has a grip at its top left (the shared `Grip`) and a handle at its bottom right. Dragged, the grip puts the region's top left corner on the cell under the pointer and the handle its bottom right corner (`cellAt` in `apps/admin/src/screens/region-move.ts`: the column from the point's share of the grid's width, the row from the grid's rendered rows, the point first brought back from the shrunk sample to the grid's own pixels); picked up, the arrow keys move the region by a cell, Shift with the arrows makes it a cell wider, narrower, taller or shorter, Enter or Space puts it down and Escape cancels; the handle's own arrow keys resize one cell per press. The first move of a width gives it the standard places (`standardPlaces`) with that change, so a width nobody touched keeps drawing as always; the section "Regions" on the form says which it is and "Standard places" takes a width's places off again. The editor draws its grid whether or not the width has places yet, so a grip keeps its element, and the pointer, when the first drag gives the width its places; a region with no blocks is drawn as a dashed box with its name, so it can still be moved.
- While a region is moved or resized the editor keeps a lifted copy of the width's places (`lift`), drawn at once, and commits it as one change (one Undo step) when the region is put down. A move or a resize that would leave the grid or land on another region is refused (`placeFits`, `tryPlace`): the region stays where it was and the status line says why, naming the region in the way; the regions never push each other aside (John's choice of 1 Jan). The outline names each region's cells under its heading, and the checks name a place outside the grid or an overlap per device, should a saved file hold one.
- A phone's grid has one column, so only the order of the regions changes there, and the words say so. The gallery draws a saved template's places at its own width.

## Amendment, 1 January 2027: the editor behind a licence code (fifth step)

- John's decisions of 31 December: a few template choices are free, the full editor is sold at a low fee, and it is switched on by a
  licence code. Built as the part `templates` and the code `FCTP1.<payload>.<signature>`; the rules are the amendment of the same day
  to ADR 0034. Free: the Templates gallery with the standard templates drawn in the business's look, reading the live template and
  going back to the standard arrangement. Behind the part: the editor (`#template/...`), the library (`/templates`) and setting a
  live template of the business's own (`PUT /template`). With the part off the gallery says so, links to Apps, shows the standard
  templates to look at without a way into the editor, and offers "Back to the standard arrangement" while a template of the business's
  own is in use.
- The public key is a server setting (`TEMPLATES_LICENCE_PUBLIC_KEY`, changeable on the Server settings page; John's choice of
  1 January over a key compiled in), so one key can be given to an install without a new release. Without it the part is an ordinary
  switch.
- Only one standard template exists per kind today, so "a few free choices" is the standard one: more ready-made templates are data
  to add to `packages/ui/src/template.ts` later, nothing in the licence stands in the way.
- Not in this step: the till contract field (sixth step) and the checked CSS file (seventh step), each with a plan and John's go first.

## Amendment, 1 January 2027: the till's layout field in the contract (sixth step)

- The kind "Till and CheckOut" has one page, the order screen, and a template of it has no blocks: only its three regions move, the
  product grid, the ticket and the pay buttons, each with a place per width (`Arrangement.regions`: handheld 1 column, tablet 8,
  desk 12, by 6 rows) in whole cells. The rules are the fourth step's, plus a minimum size for each region (`TILL_MIN`: the ticket
  and the pay buttons must stay usable, on a handheld only the order changes) and that all three are present where a width has
  places; `templateProblems` and `cleanTemplate` refuse the rest. The three ready-made arrangements of the gallery are now such
  templates (`readyTemplate`; the first is the kind's standard template), opened in the editor by their pictures and saved as a copy.
- The till reads it through the contract (`@foodcost/till-contract` 0.15.0): `TillSettings.layout.regions`, optional, per width, the
  same cells (`TILL_REGION_MIN`, `regionFaults` for a till that wants to check before drawing). The hub's `GET /site` answers it only
  to a hub whose `x-till-contract` header reads 0.15.0, like the partner hooks, because an older hub refuses a layout field it does
  not name. It is the business's live template of the kind (one per business; a site's preset and tab order stay per site beside
  it); with no template of the business's own nothing is sent, and the till draws as it does today.
- Nothing changes in the till repository: John designs the till's look and layout format later, and the till then draws these
  regions with its own parts. The layout data stays outside the certification scope (data in the settings answer, never the journal
  or the FDM). The Till page's Display section says which arrangement is in use and links to the gallery.
- Not in this step: templates per site, the tables, tickets and pay pages of the till, and the checked CSS file (seventh step).

## Amendment, 1 January 2027: the checked style sheet (seventh step, first part)

- John's decision 10 of 31 December, option B, and his choice of 1 January to allow hiding: a template may carry one style
  sheet, checked. It is text on the template (`Template.css`, at most `CSS_MAX` characters, left out when empty), so it lives
  in the same settings as the template, is in the backup with them, and needs the templates part to save like the rest.
  Only the kinds Back office and Staff screens take one: the customer screens have no template pages yet, and the till draws
  its own look (`cleanTemplate` refuses a sheet on the till's template).
- The rules are one package, `@foodcost/template-css`, which imports nothing, so the editor in the browser and the server
  run the same check and can't drift apart (`readCss`, `checkCss`, `printCss`, `describeCssProblem`). A rule names only
  **published class names** (`PUBLISHED_CLASSES`, with pseudo-classes from a short list); a name on that list is a promise
  kept like a route, and a test of the design package checks that each is still drawn. A declaration sets only
  **allow-listed properties** (`ALLOWED_PROPERTIES`) or our own `--fc-` custom properties; `display: none` and `visibility`
  are among them (John, 1 January). No `url(...)`, no `@import`, no at-rule but a width-based `@media`, no escapes, no
  markup, no pseudo-elements. Every problem names its line and says what to change.
- The sheet goes on the page as a constructed style sheet through the CSSOM (`packages/ui/src/template-sheet.ts`, fetched
  on first need by the template store), never as an inline style element, so the CSP stays 'self'. Like a look's colours it
  is not shown in high contrast, and a sheet that breaks a rule, however it got into the setting, is not shown at all. The
  app applies the sheet of the kind it follows (the back office: `backOffice`; the phone, Stock and shift apps: `staff`).
- Not in this part: the editor's "Style sheet" section (text, Check, the list of problems, the reference list of names and
  properties, upload and download of a .css file), which is the second part. Not in this step: a sheet for the till, and a
  contrast check of what the sheet does.

## Amendment, 1 January 2027: the checked style sheet (seventh step, second part)

- The template editor (Back office and Staff screens; the till has no such section) has a section "Style sheet": a text
  area for the sheet, checked with `readCss` on every keystroke. Each problem stands in the editor's Checks list with its
  line and what to change (words per kind of problem in `templateEditor.json`), and Save and Save as a copy are refused
  while one is there, like a broken arrangement. The text goes with the template (`css`, left out when empty) through the
  same routes; the gallery's "Create new template" as a copy keeps it.
- The sample page shows the sheet while it keeps every rule: `printCss(rules, ".bo-sample")` puts the sample page's class in
  front of every selector and the text is adopted as a constructed style sheet (`apps/admin/src/screens/css-preview.ts`,
  the CSSOM again), taken off when the text is emptied, breaks a rule, or the editor is left; never in high contrast.
- Under the text: "Load a .css file" replaces the text with the file's (checked like typed text, refused over `CSS_MAX`),
  "Download the style sheet" saves it as `<template name>.css`, and two folds list the published names, each with a line
  that says what it is, the pseudo-classes, and the allowed properties, so a sheet can be written from the page alone.
- Not built: a sheet for the till, a contrast check of what the sheet does, and colour pickers or any help beyond the lists.


## Amendment, 2 January 2027: the wait time screen (eighth step, first part)

John's choice of 2 January 2027 ("Columns plus style sheet"): the template of the kind customer controls the wait time screen's
three columns and may carry the checked style sheet.

- The kind `customer` gets the page `board` in `TEMPLATE_PAGES` (`packages/ui/src/template.ts`, `packages/auth/src/template.ts`, kept in step by
  `apps/server/test/templates.test.ts`). It has no blocks and no slots: `Arrangement.columns` per grid width holds the three regions
  `BOARD_REGIONS` (received, preparing, ready) as `Place` cells, with minimum sizes `BOARD_MIN` (phone 1 x 1 each, tablet 2 x 2, desk 3 x 2),
  all three present, inside the grid and never overlapping (`templateProblems`, `cleanTemplate`). The standard places are `standardBoardPlaces`.
- `GET /screen/config` of a screen in mode `board` answers `template` (the business's live customer template or null). The screen app
  remembers it with `rememberTemplates({ customer }, "customer")` beside `rememberLook`; `Board.tsx` reads the width (desk from 1100 px,
  tablet from 700 px, else phone) and lays the columns with `layPlaces` through custom properties set by the CSSOM (CSP stays 'self').
  A column left out by the screen's own setting (`showReceived`) stays out where it stood. No template, no change: the screen's own layout.
- The published class names gain the wait time screen's (`sc-board...`), declared by the screen app's style sheet; `published-names.test.ts` reads it.
- Not in this part: the editor for the page and the style sheet section for the kind customer.

### Eighth step, second part (2 January 2027): the editor for the wait time screen

`STANDARD_TEMPLATES` gains `waitBoard` (kind customer; `menuTv` and `guestPage` still open the Look page). The gallery draws it, and the
editor opens it as `#template/standard-customer/board`, through `BoardPage` in `template-page.tsx`: the three columns on the grid of the
device chosen (desk, tablet, phone), each with the region grip and corner handle of the till's order screen, the same `tryPlace` refusals
with `BOARD_MIN`, no blocks, no menus and no sidebar. The style sheet section stays off for this kind until the next part.
