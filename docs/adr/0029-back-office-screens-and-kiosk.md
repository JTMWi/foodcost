# 0029 Back office, paired screens, the PIN kiosk and place rules

Date: 2026-12-13 · Status: accepted (phase 0 written; phases 1 to 6 follow, one pull request each)

## Context
John wants a desk-sized back office, company screens (kitchen display, menu display, in-store display, clock-in kiosk) and a
way to clock in that is limited to the place. The plan and his thirteen answers are in the doc "Plan: back office, PIN
clock-in, own-device clock-in, menu display, screen modes". ADR 0007 said "no GPS trail, no shared kiosk, no biometrics";
ADR 0024 already built the clock core (events, sessions, timesheets), so the kiosk is a screen on top of it.

## Decision
- **Order (D1).** Back office, then paired screens with the menu display, then the PIN kiosk, then own-device place rules,
  then menu pictures and built menus (phases 1 to 6). One pull request per phase into `next`. Stop after phase 6 (D13): no
  full template editor, no PSD or AI import.
- **The back office is its own front end (D2)**: `apps/admin`, base `/admin/`, served from `ADMIN_ROOT`, same sign-in. A new
  permission `backoffice enter` (owner, admin, manager) opens the door; every screen and route still asks its own
  permission (D4: managers see People, Sites, Screens and Clock settings; owners and admins everything). It imports no food
  costing code and its paths are named in `SHARED` in `app-routes.ts`.
- **ADR 0007 is changed in two places (D3).** A shared kiosk and a location check are allowed, with limits: no biometrics,
  no photo at clock-in, a location is read once at the moment of clock-in, never stored (only the result: which method
  passed, or outside), and the address a phone connected from is never stored. The NFC tag stays planned. Everything else
  in ADR 0007 stands (events, five years, each person sees their own record).
- **Device tokens are used (the parked item ends in phase 2).** A screen pairs with a six-character code typed in the back
  office, gets a token as a cookie the page cannot read, and may call only the routes its kind is allowed. 
  — **built differently in phase 2:** the `kind` check stays; a device gets `mode` and `config` columns instead (a kitchen display is kind `kds`, mode `kitchen`), so no table is rebuilt. The kitchen display never receives prices or totals
  (ADR 0013); the menu display has a route of its own with customer fields only.
- **PIN kiosk (D5, D6, D7).** Name first, then a PIN the person sets; offline use is allowed (queue punches and check the
  PIN on the tablet) on https only, with the design in the plan: PBKDF2 verifier, check value on the tablet, signed punches,
  lockouts, 48-hour expiry, a switch per screen.
- **Place rules (D8).** Per site, any of: public address list, circle on the map, rotating code on a screen, signed NFC tag.
  Own-device clock-in is off until a site switches it on; outside the place it blocks, or allows and flags.
- **Menu display (D9).** Follows the live menu through one function; three new fields on menu items (customer
  description, hidden, sold out).
- **Kitchen display before a till (D10).** The mode is offered; it shows today's tasks and the prep list.
- **Pictures and fonts (D11, D12).** PDFs become pictures on the server in a new `packages/media`; ADR 0014 gets an
  amendment then. Built menus use 30 to 40 bundled open-licence font families, fetched only when used.

## Consequences
- ADR 0007 points here for the two bans it no longer holds. `CLAUDE.md` takes device tokens off the reserved list when the
  first route makes one (phase 2), and `reserved.test.ts` changes in the same pull request.
- Nothing in this record changes a screen or a table by itself.

## Amendments

- **Phase 3 (clock kiosk), as built.** The mode is `clock` on `devices.mode` (the `kind` check still was not widened; kind `other`). One table, `staff_pins`;
  `devices.queue_count` and `queue_oldest` hold what a kiosk last said about punches it keeps unsent. A one-time PIN (given by a manager) is left out of
  the offline list, so it can only be changed at a kiosk that is online. A queued punch that arrives after a later punch of the same person is refused with a plain message
  and shown on the kiosk, not guessed into order. A kiosk lists today's told shifts at its site and whoever is clocked in there; a person who is on neither
  cannot clock in at the kiosk until a shift is told or a manager writes the time in (the offline list also holds everyone with a contract at the site, for the PIN check only).
  Clocking out at a kiosk does not ask about open tasks (the question belongs to the person's own phone).
- **Phase 4 (own-device place rules), as built.** One nullable column, `sites.clock_rules` (JSON: `own` anywhere / place / off, the ways, outside block or flag, address list, circle).
  **Null means "anywhere", not "off":** the plan said own-device clock-in starts off, but that would have stopped every business that already clocks in on phones, so a site with no rule behaves
  as before and a manager switches the check on. Checked only at clock **in**: a break or a clock-out works from anywhere, so nobody is stuck clocked in. The four ways: the connection's address
  (read through `TRUSTED_PROXIES`; saving the address way is refused behind a proxy nobody named; an IPv6 phone is known by its /64), a circle read once at the tap (https; the server gets the numbers,
  uses them and drops them), a rotating six-digit code a screen shows (HMAC over a 30-second step under a key made from that screen's token; this and the previous step are accepted; ten wrong codes
  in ten minutes lock one login out for a while), and a tag at the door. The tag is a **static** address (`/shifts/#tag/<site>.<token>`, token an HMAC under a per-site key in `company_settings`, so it
  never reaches a backup): anyone who learns it can copy the tag, a new address makes the old one useless, and the back office says so. A screen of any mode can show the code (config `placeCode`) with a
  square code (`qrcode-generator`, only fetched by a screen that shows it). The clock event records only `place`: `{method}` or `{method: "outside", flagged: true}`; no coordinates, no address. A phone
  that was let through from outside is marked on the day board and a person's day. `Permissions-Policy` now allows geolocation for the app's own pages (it was blocked). Managers may set the rules (`clock correct`, D4).
- **One tap on the tag (amendment, 2026-12-21).** Tapping the tag clocks the signed-in person in, or out, by itself: `takePlaceLink` also marks `go` (five minutes, this tab), and the clock card uses it once (`takeGo`): out becomes in, in becomes out (with the open-tasks question), a break does nothing, and a tap within two minutes of clocking in only says so. Server unchanged: the tag is still checked only at clock in and a clock out is allowed anywhere, so a tap proves nothing for leaving. Only a site whose rules list the tag takes part.
- **Phase 5 (menu pictures), as built.** A new screen mode `pictures` (kind `other`; `config` only has `placeCode`). One table, `display_slides` (migration 0044: picture in `images`, seconds 5 to 60,
  whole or fill, first and last day, order); it is not in the backup file because screens are paired again after a restore (the pictures are, with the other images, and are swept when nothing uses
  them). The business may keep 200 MB of slide pictures and a screen 40. Files are PNG, JPG or PDF, read from the bytes; 5 MB a picture, 20 MB a PDF. A PDF becomes one JPEG a page on the server
  (`packages/media`, ADR 0014 amendment) and is not kept. `sweepImages` counts slide pictures as in use. Picture slides fill the whole screen of a `pictures` screen; mixing them into the in-store
  display mode (opening hours, notice) is left out. Pictures reach a screen only through `GET /screen/slides` and `/screen/slides/:id/picture` (the screen's own cookie, its own pictures).
- **Phase 6 (built menus), as built.** The last phase (D13: no editor, no PSD or AI import). Two tables (migration 0045): `menus` (name, sales channel, the categories shown, and a `look` as JSON) and
  `menu_schedules` (lines of menu, weekdays and times typed like opening hours, and what shows outside every line). A menu screen's config names a menu or a schedule (`menuId`, `scheduleId`; a schedule wins);
  a screen that names neither keeps the plain list of phase 2. The look is chosen, never drawn: style List, Cards or Board, theme light, dark or high contrast, one brand colour, a heading and a text font,
  a title, three text sizes, and switches for prices, allergens and the logo. A brand colour under 4.5 to 1 against the theme's background is refused with words that say whether to go darker or lighter
  (`cleanLook` in `packages/media/src/look.ts`); a saved look that no longer passes falls back to the default, so an old row never breaks a screen. Fonts (D12): 38 families under the SIL Open Font License in
  seven moods (`packages/media/src/fonts.ts`), copied at build time from pinned `@fontsource` packages into the screen app's static folder by `scripts/copy-fonts.mjs` (Latin and Latin Extended, regular, bold
  and italic where the family has them, with each family's licence text; a package that is not OFL stops the build; nothing is committed). A page loads only the style sheets of the families its menu uses;
  the back office lists all of them with their licences. Owners cannot upload fonts. The logo is one PNG or JPG of at most 2 MB in `images`, named by the company setting `menus.logo` and kept by
  `sweepImages`. The schedule is read on the site's own wall clock (`pickMenu`: first line that holds the moment wins; a window that ends at or before its start runs into the next day). One component,
  `BuiltMenuView` (`@foodcost/ui/menu-display`), draws the answer of `builtAnswer` on the TV and in the back office preview, so the two cannot differ; the answer has customer fields only.
  **Different from the plan:** outside every line a screen shows a notice you type or nothing, not a picture slide (slides belong to a `pictures` screen); and `menus` and `menu_schedules` are not in the
  backup file (a schedule names menus by id inside JSON, which a restore into another business would have to rewrite; the nightly copy of the whole database keeps them). A business has at most 20 menus.
- **Picture menus, part 1 (after phase 6; John's decisions P1 to P7 of 14 December 2026).** D13 stands: no full editor, no PSD or AI import. What is added is narrower: the owner's own artwork with
  live boxes on it. **A picture menu is a third kind of menu (P1)**, a row of `menus` with `kind = 'picture'` (migration 0046: `kind`, `image_id`, `picture_w`, `picture_h`, `layout`), so a screen's
  `menuId`, a schedule line and "a menu in use is not removed" work unchanged; boxes on the slides of a `pictures` screen were turned down because slides live on the side shift planning may use and
  may not read the menu. The sentence above, "the look is chosen, never drawn", still holds for built menus. The artwork is a PNG, JPG or WebP, or one page of a PDF (`prepareMenuPicture`, drawn before the
  transaction), kept in `images` with its pixel size read from the bytes (`size.ts`); it shares the 200 MB total with slides, `sweepImages` keeps it, and replacing it keeps the boxes. **A box**
  (`boxes.ts`, pure) is a place and size as fractions of the picture, a text size as a fraction of the picture's height, a font from the list (P3: no font uploads), a colour, bold, left/centre/right and
  an optional patch colour; kinds in this part are price, name and sold-out mark (P2). At most 150 a menu. Every value is checked on the server; a box naming a dish that is not the business's is
  refused; a saved box that no longer passes is left out when read, so an old row never blanks a screen. **The answer** of `GET /screen/menu` gets kind `picture`: the picture's id and size, the boxes,
  and of the live menu (`menuForDisplay`) only the dishes the boxes name, each as name, price and sold out; a test lists the keys. One component, `PictureMenuView` (`@foodcost/ui/picture-menu`), fills the
  boxes on the TV and in the back office editor, measures the room it has and sets pixel sizes in script (no container units, for older TV browsers), and shrinks a text that does not fit down to 60 %.
  **Sold out (P4):** the price box says "Sold out" or, by a switch on the menu, nothing; the name is dimmed; a sold-out mark box appears. A dish that is archived, hidden from displays or removed shows
  nothing and the editor lists such boxes. **The editor** (`apps/admin`, `PictureMenu.tsx`, sums in `picture-boxes.ts`) is plain pointer events: move, size, snap to other boxes' lines, arrow keys,
  number fields, "Same again below". **Different from the plan:** the server sends the dishes and the page writes the price (in the browser's number format, as built menus do) instead of sending ready
  text; and a menu's sales channel is chosen when it is made and not changed in the editor. **Still to come:** part 3 (description, allergen and note boxes, several menus in turn on one screen, a layout file to download and load (P5)).
- **Picture menus, part 2.** No new table or column: the layout JSON gains `price` (P6: `symbol`, `plain` or `short`; a row saved before reads as `symbol`), the screen answer gains `priceFormat`, and
  `priceText` in `@foodcost/ui/picture-menu` writes the price on the TV and in the editor. The editor reads the picture's colours once from a small copy on a canvas (`picture-pixels.ts`; the picture comes
  from this server, so the canvas is readable) and, in `picture-boxes.ts` (pure, checked by hand): the column tool (`columnBelow`), the colour at a clicked spot (`pixelAt`), and the reading warning
  (`hardToRead`: WCAG contrast of the text colour against the patch, or else against the average of the picture under the box, under 3 to 1 because menu text is large). A browser that gives no canvas gets no
  picking and no warning, and everything else works. The warning never refuses a save: the owner sees the picture, the sum sees an average. `GET /menus` gains `gone` (per picture menu, how many boxes name
  a dish a screen no longer gets). The designer brief is a page of words with a copy button.
- **Picture menus, part 3.** **Box kinds** `description`, `allergens` and `note` join `BOX_KINDS`. A note carries its own `text` (one line, at most 200 characters, only ever drawn as text) and no dish, so the
  checks for "the business's own dish" and "dish is gone" skip it. A dish in the answer gains `description` and `allergens` (`known`, `contains`, `mayContain`, as `menuForDisplay` gives them): an allergens box
  says what the dish contains, or "ask our staff" while `known` is false, and stays empty for a checked dish with none; it never says "free of" (ADR 0028). **Several menus in turn:** a menu screen's config
  gains `menuIds` (two to eight, in order; a schedule wins over them, they win over `menuId`) and `turnSeconds` (5 to 600, 20 when not said). The screen asks `GET /screen/menu?n=<place>` and the answer carries
  `turn: { count, seconds }`; the screen moves to the next place itself, so no menu's data is sent before its turn and each keeps its own ETag. A menu named in a turn counts as in use. **Put back (one step):**
  `menus.layout_before` (migration 0047) holds the layout from before the last save that changed it; `POST /menus/:id/layout-back` swaps the two, so putting back can be put back. Not a history: one step, as
  asked. **Layout file (P5):** `GET /menus/:id/layout-file` gives `{ foodcostLayout: 1, name, picture size, layout, dishes: id to name }` as a download, and `POST /menus/:id/layout-file` reads one for this
  business without saving (`readLayoutFile`, pure: by id, then by a name exactly one dish on the menu has, else left out and counted; every value checked as on a save). No picture and no price is in the file.
  This is on top of the nightly copy of the whole database, which stays the backup of menus.
- **Prices per kind of sale on menus (after part 3, asked by John on 14 December 2026).** A picture menu's `channel` can now be changed in its editor (it was fixed when the menu was made). A price box may
  name its own kind of price (`channel` on the box, null = the menu's), and a new box kind `channel` is the header of such a column: the word, or with `icon` a small drawing in the text's colour (a set
  table, a bag, a scooter with a delivery box; `ChannelIcon` in `@foodcost/ui`, inline SVG, no file fetched). A header names no dish (`noDish`), like a note. The answer for a picture menu carries its
  `channel` and, per dish, `prices` for only the kinds a price box names. A built menu's look gains `priceColumns` (kinds shown side by side, always in the order dine in, takeaway, delivery; empty = one
  price, as before) and `priceHeaders` (`words` or `icons`); its answer then carries `prices` per dish for those kinds. Both live in JSON that was already there (`menus.layout`, `menus.look`), so there is
  no migration, and an older row reads back as before. Still customer fields only: a price a guest pays, never a cost. The plain menu list of a screen without a built menu is unchanged.
- **Two-step sign-in to enter (the optional setting phase 1 left out; 14 December 2026).** A business may ask for two-step sign-in from everyone who enters the back office: company setting
  `backoffice.twoStep`, off until an owner or admin switches it on (back office, Security, Two-step sign-in; password again; `GET`/`PUT /backoffice/two-step`). While it is on, someone who may enter
  but whose account has no two-step sign-in gets 403 with `twoStepNeeded` at the door and on every route only the back office uses (`behindTheDoor` in `apps/server/src/backoffice-routes.ts`: team, roles,
  screens, menus on screens, security log, server settings, clock rules, backups except the health line, and changes to options and apps), so the rule holds whatever the page shows. The phone app and
  Shifty stay open to them, and so does the way to turn two-step sign-in on (`/#account/two-step`), which the refusal page links to. Whoever switches it on must have two-step sign-in themselves, and
  switching it off is behind the same door, so the setting can't lock everyone out and can't be undone by someone it keeps out. The screen lists who it would keep out. The setting is not in the backup
  file (a restore into another business must not close its back office). What it does not do: it looks at whether the account has two-step sign-in, not at how this sign-in was made, and asks for no
  new code at the door; a personal API token is checked the same way as its owner.

## Amendment (2026-12-14): the code on a screen is taken out

John found a six-digit code that changes every 30 seconds too much for clocking in, and chose to remove the method rather than
slow it down. Place rules now know three ways: the site's public address, the tag at the door and the phone's location. Gone are the
method `code`, `codeFor`/`codeMatches`, the screen option `placeCode`, `GET /screen/place-code`, the corner box on screens (and the
`qrcode-generator` package in `apps/screen`), the `#here/<code>` link and the code field on the phone's clock card. Rules saved with
`code` are read without it; a site that had only the code lets no phone clock in (or flags it, as its rules say) until the rules
are saved again. Clock events already written with `place: {method: "code"}` stay as they are. Where the text above names the code,
it describes what was built first.

## Amendment (2026-12-15): task level per screen, and who is told what

A kitchen or prep display lists tasks up to the level in its config `taskLevel` (`staff`, `cook`, `chef`, `manager`; `cook` to start), so tasks made
from a recipe (level cook) show unless someone lowers it; John asked to keep the choice open rather than hide them. Kitchen notices: what the
kitchen changes for one order's guests (wait, quantity or add-ons changed, a dish taken off) is for the person who booked it, then the others after
`orders.noticeMinutes`; a dish out of stock, or back, touches other guests too and goes to everyone who books orders at once. Wait steps are +1, +2
and +5 minutes, each adding to the wait, with a button that clears it.

## Amendment (2026-12-15): the clock-in code is back, on the clock kiosk only

John's rule: a clock-in QR code is shown only on a clock kiosk, never on a kitchen display, prep display, menu or pictures screen,
and it is a choice per kiosk. The method `code` returns in the place rules (`codeFor`, `codeMatches`, `#here/<code>` on the phone, the
code field on the clock card). The screen option `placeCode` stays gone. A clock kiosk's config has `clockEntry`: `qr` (the default),
`both` or `pin`. With `qr` the kiosk shows one square code, big, and the PIN pad instead while it has no connection; with `both` a
button switches between the two; with `pin` there is no code and the route answers 403. One code per kiosk, made from that kiosk's
token and changing every 30 seconds: a code per person, per day or per site could be photographed and passed on, a code that lives
for half a minute is worth nothing later. The route `GET /screen/place-code` answers only a clock kiosk; `placeKeysBySite` has keys
only for such kiosks. Phones need a connection and a login, so the PIN stays for offline use and for people without a login. This
replaces the amendment of 2026-12-14 for the clock kiosk; other screens are as that amendment says.

## Amendment (2026-12-14): tasks on the kitchen display

John asked for a kitchen display that can be used for orders or for tasks. Decided with him the same day:

- A kitchen display's `config` has `shows`: `orders`, `tasks` or `both` (what a screen paired earlier gets). With `both` the
  screen draws one page at a time and has a switch; it is not the two lists under each other it was before.
- With `both`, an order that comes in while the tasks are open flashes the screen and sounds an alarm (`flash`, `sound`,
  `volume` in the same `config`, each changeable in the back office). The alarm is made in the browser (`alarm.ts`), so no
  sound file is fetched; a browser plays nothing before a first touch, and the screen says so.
- Tasks are ticked and finished on the screen with no name and no PIN, as "Sent back by a guest" works: the
  `task.completed` event carries the device id and no user. `Viewer.ticksAll` in `@foodcost/tasks` is what lets a screen
  tick a task that is given to one person; no person's sign-in ever has it.
- The screen still sees only what the lowest level sees (John chose to keep that rule), only today and only its own
  site, and every id it sends is looked up in that list. `screen-task-routes.ts` holds the routes and imports shift
  planning code only, so a shift-only install has them too.
- A screen set to `orders` is refused the task routes and one set to `tasks` the order routes, by the server.

## Amendment (2026-12-14): the recipe in a task

A task made from a recipe opens that recipe on the kitchen display.

- `prepCard` (`packages/kitchen/src/prep-card.ts`) is the one answer: names, amounts for the batch, notes, steps with their
  times, allergens, a picture. No cost, price, supplier or yield percentage; a test lists the keys, as it does for the menu
  display (ADR 0013).
- The batch is the plan's servings when the task was given by a production plan (`batchOfAssignment` in
  `packages/stock/src/production.ts`), otherwise the recipe as written. Amounts are the written ones times batch over written
  servings. A line that is a recipe carries the servings of it the batch takes (by the recipe's yield when the line is an
  amount), and the screen asks for that recipe with that number.
- A screen may open the task's own recipe and every recipe reachable from it (`recipeTree`, at most 200), and the pictures
  of those; the task itself must be on the screen today. The servings the screen sends only scale the sums.
- The routes need food costing, so they are in `screen-recipe-routes.ts`, added through `extras`. With food costing off the
  answer is `{ recipe: null }` and the task shows its own steps.
- The recipe's allergens are shown always (what it contains, what it may contain, how many ingredients were never checked),
  as a recipe's page shows them to every role; the per-line ones only while the allergen display is on (ADR 0028). Never
  "free of".

## Amendment (2026-12-14): the prep display

John asked for a screen type "prep display": the same as a kitchen display, but it never shows orders, with a quick button to
start receiving them. Decided with him the same day:

- A new mode `prep` (device kind `other`; the kind check was not widened). It uses the kitchen display's task routes
  (`need` takes a list of modes), so tasks, ticking and the recipe in a task are the same code.
- Receiving orders is a temporary help with a backlog. It is not an option of the form: `config.ordersUntil` is written only by
  `setPrepOrders` (`packages/auth/src/devices.ts`), from `POST /screen/prep/orders` (the button on the screen) and
  `POST /kitchen/screens/:id/orders` (the same button in the back office, `device write`). `cleanConfig` drops whatever a
  form sends for it, and a change of name keeps it.
- It lasts until "Stop orders" and never past the end of the site's day: the next start of its business day (`endOfDay`,
  05:00 unless the site says otherwise), so a kitchen that runs past midnight is not cut off at 00:00. After that moment the
  server refuses the order routes again by itself (`showsOf` compares with the clock); nothing has to run at that time.
- While it receives, the screen shows the orders next to the tasks, the tapped one large and the other in view beside it,
  under a bar that stays in view with "Stop orders". There is no flash or alarm: the orders are already on the page.
- Without food costing there are no orders: the config answer says `canOrders: false`, the screen shows no button and the
  server refuses the switch.
- When stations exist (the next amendment), the tap will ask which station the screen helps.

## Amendment (2026-12-14): kitchen stations

John: "some kitchens may have several cooking stations, such as a dedicated pasta station, a dedicated dessert station. Tickets
should be sent to the appropriate station." Decided with him: a station per dish, with a shortcut per category, and per site.

- The table `stations` (per site, there since the first migration) finally has a screen: back office, Kitchen stations
  (`packages/kitchen/src/stations.ts`, `apps/server/src/station-routes.ts`, `device read|write`).
- Which station makes a dish is said per dish and per site: table `menu_item_stations` (migration 0053, one row per dish and
  site, in the backup as part of the dish). The older `menu_items.station_id` could name one station for every site; nothing
  reads it and it is left as it is. `setCategoryStation` is the shortcut: every dish of a category gets the station.
- A kitchen display's `config.stations` lists the stations whose dishes it shows; none is every order (the pass). A prep
  display that helps with orders is asked which station it helps (`config.ordersStation`, written with `ordersUntil`).
  `stationsShown` (`packages/auth/src/devices.ts`) reads both.
- The rule that keeps an order from being shown nowhere: a dish without a station at the site is on every kitchen display
  there, and so is everything when none of a display's stations exists any more. Removing a station takes it off its dishes.
- This part only sorts the sold entries a display lists. Orders of several dishes, courses, the line for the other stations
  and its timer bar are the next amendment.

## Amendment (2026-12-14): orders, courses and the timer (part 1: the order)

John: the line a station sees for the other stations shows "only dishes in the same course", with a timer "counting down from the
prep times of the dishes at other stations"; "prep times start to count down when an order is accepted (by tapping on it)"; and,
before a till sends orders, front of house books several dishes as one order in the app. This part builds the order; the line
for the other stations, the timer bar, and correcting an order are the next part.

- A dish has a course and its minutes to plate: `menu_items.course` (an id from the business's list, company setting
  `menu.courses`, six ready-made ones; `packages/kitchen/src/courses.ts`) and `menu_items.plate_minutes` (the time from accepting
  the order to the plate; a recipe's step times are batch times and are not used). Both hold for every site and are set on the
  back office page Kitchen stations, with a shortcut per category for the course. A course that is taken out of the list is
  taken off its dishes.
- An order is two tables, `kitchen_orders` and `kitchen_order_lines` (migration 0055; not in the backup: work under way, like
  production asks). A line keeps the dish's name, course, station and minutes as they were when it was booked.
  `packages/stock/src/kitchen-orders.ts`: `bookOrder`, `openOrders`, `acceptOrder`, `finishLines`.
- Booking is the switch `order book` (everyone who has `order read` in the ready-made roles; preset `handle_orders`): routes
  `GET /orders/menu`, `GET /orders/open`, `POST /orders` (`kitchen-order-routes.ts`), phone app screen `#stock/orders/new`
  (`BookOrder.tsx`). No answer and no screen has a price.
- A display reads `GET /screen/tickets`: every open order it still has work on, all of its dishes, each marked `own` or not
  (own = one of the display's stations, or a dish without a station). `POST /screen/tickets/:id/accept` stamps `accepted_at` on
  the display's own dishes, once; `POST .../done` finishes one dish (`lineId`) or all of the display's.
- Booking moves no stock. Done books the dish as sold through `recordUsage`, with the line's id as the event's id: once, and
  from then on it is in the Order History, where "sent back by a guest" works as before. Done is not taken back here; a
  wrong one is corrected like any sale.
- The orders page of a display (`apps/screen/src/modes/Orders.tsx`, fetched on first use) is the open orders, with the history
  behind a button. The alert of a display that shows both counts a new order and a dish sold by hand, never a dish that was
  marked done.

## Amendment (2026-12-14): orders, courses and the timer (part 2: the line, the bar and Edit)

- On an order's card a display names, in one line, the dishes of the same course that other stations still make
  (`othersOf`, `apps/screen/src/modes/timer.ts`, pure and tested with hand-worked cases): the courses are those of the
  display's own open dishes, a dish without a course goes with the others without one, a dish that is done is left out.
- The bar under that line empties as the other stations' time counts down: from the minutes to plate of the dish that needs
  longest, counted from the moment its station accepted. Full while no other station has accepted; empty and "time is up" when
  late; no bar when none of those dishes has minutes to plate. Green above half, amber above a fifth, red below. It is a
  `<progress>` element, because the page allows no inline style. The screen counts on the server's clock (`now` in the answer).
- Two settings per kitchen display, in the back office (Screens): `othersLine` (the line and its bar) and `timerNumbers`
  (minutes written out, for the display's own dishes too). Both on unless switched off; a prep display that helps has both on.
- Edit on a card corrects the order (`correctOrder`, `POST /screen/tickets/:id/correct`): how many, a dish taken off, the
  accept taken back, sent with one save. Only the display's own dishes that are not done: a done dish was sold and is
  corrected like any sale. Taking the last open dish off closes the order. A dish taken off keeps its row (`removed_at`).
- History is the button on the orders page from part 1.

## Amendment, 2026-12-15: a picture when nothing is scheduled
- This closes the "different from the plan" point of phase 6: a schedule's "Outside every time" can be a picture (`outside.kind`
  `picture`). The picture is uploaded to the schedule (`PUT /menu-schedules/:id/picture`, `setSchedulePicture`), is a row of `images`
  named in the schedule's `outside` JSON (no new column), and counts in the business's total for pictures on screens.
- Order when no line fits the time: the schedule's own fallback menu, its own picture, the one fallback menu the business set on its
  other schedules, the notice, a blank screen. The screen's answer is still kind `outside`, now with `picture` (id and size), and the
  bytes come from `GET /screen/menu-picture/:imageId`, which serves only a menu's artwork or a schedule's picture of that business.
- A save never takes the picture from its body: it keeps the stored one while the choice is still a picture and deletes it when the
  choice changes; removing the schedule deletes it too. `sweepImages` keeps it while a schedule names it.


## Amendment, 2026-12-15: correct, wait and out of stock
- "Edit" on an order card is now "Correct", with three parts: change quantity (and take a dish off), add-ons, undo accept. Still own
  dishes that are not done only, and one save (`correctOrder`; a line entry takes `qty`, `addons` (the whole list of ids) or
  `remove`).
- An add-on is something an order of a dish can get on top. It names an ingredient and an amount (John's choice), so it is stock, not
  a note: `menu_items.addons` is a JSON list `{ id, name, ingredientId, qty, unit }` (`packages/kitchen/src/addons.ts`,
  `setDishAddons`, set from Kitchen stations through `PUT /stations/dish`). No table: a dish has a handful, nothing else reads them,
  and the unit is checked in code against the same list as every unit column. An order line keeps a copy of the add-ons chosen for it
  (`kitchen_order_lines.addons`), so a later change of the dish does not change an order under way. Done books the dish as sold with
  `extras` on `recordUsage`: each add-on's amount times the portions comes off the stock in the same `sale.recorded` event, so
  `checkLevels` agrees and a resend still does nothing. No answer for a screen or the booking page carries more than an add-on's id
  and name; never a price (what an add-on costs the guest is the till's).
- The kitchen tells front of house, from the card ("Tell front of house"): more wait on a dish (`extra_minutes`, +5/10/15, at most
  240; every timer counts minutes to plate plus the wait) or out of stock (`out_at`: the dish is not made any more, counts as
  finished for closing the order, and the dish is marked sold out on the menu through `setSoldOut` as the screen's own undoable
  change; "In stock again" reverses both while the order is open).
- Either is a notice (`kitchen_order_notices`, migration 0057, not in the backup): for the person who booked the order
  (`kitchen_orders.created_by`). `orderNotices` gives a person their own at once, and everyone else who books orders the ones not
  confirmed within the business's minutes (company setting `orders.noticeMinutes`, 2 to start with, 1 to 30, set on Kitchen
  stations). One tap by anyone who got it confirms it for all (`POST /orders/notices/:id/seen`, switch `order book`). A notice
  nobody confirmed is replaced, not stacked: more wait is one notice with the total, and "in stock again" takes back an unconfirmed
  "out of stock".
- The phone app asks for notices every 15 seconds while it is open and shows them above every screen (`KitchenNotices.tsx`, fetched
  apart from the first script). Nothing reaches a closed app: that needs web push, which is planned separately. Shifty does not show
  them yet.
- Not built: a notice for a correction (quantity, add-ons, a dish taken off), the same dish twice on one booking with different
  add-ons, and an add-on's stock coming back when a guest sends the dish back.

## Amendment, 2026-12-15: after the security audit (PIN lock, offline PINs, a site without rules)
The audit of 14 December left three questions about the clock; John chose to fix all three.
- **The PIN lock grows.** Five wrong tries locked a person for ten minutes every time, so a 4-digit PIN fell to patient
  guessing at the kiosk in about two weeks. Now the first lock lasts ten minutes, the second in a row an hour and every
  later one a day (`staff_pins.lock_count`, migration 0058, `PIN_LOCKS_MS`); a right PIN or a new PIN starts again. After
  the first two locks that is five tries a day. The price: a colleague can lock someone out for a day by typing wrong
  PINs under their name. The way out is the one that was there: the person chooses a new PIN in the app, or a manager
  clears it or gives a one-time one. The lock a tablet keeps for itself while offline stays ten minutes: it only slows
  down someone at the pad, and whoever has the tablet's storage is not held by it anyway.
- **What a stolen tablet gives away, and six digits.** A tablet with offline use on holds, per person with a shift at
  its site, a salt and a check value (a hash of the PBKDF2 verifier). The AES key that wraps them is not extractable in
  the browser, which stops a copy of the files alone but not someone who runs code in that browser profile. Whoever
  gets the check values can try every PIN against them without any lock: 600,000 rounds per try, so all 100,000
  5-digit PINs or all 1,000,000 6-digit ones are a matter of hours on one graphics card, not of years. Six digits
  (`PIN_MIN_OFFLINE`, was 5) make it ten times the work and no more; a PIN stays a PIN. What such a guess gives is
  a way to clock in or out as that person at a kiosk and to sign queued punches, nothing else: no login, no data.
  Hence the rules that stay: offline use is off unless switched on per tablet, on https only; removing the screen in
  the back office makes the tablet wipe itself and its punches refused; a person whose PIN may be known chooses a new
  one, which makes every older signature worthless. People with a 5-digit PIN keep it at an online kiosk and are asked
  to choose six digits at an offline one.
- **A site without rules is no way around another site's rules.** Rules are per site, and someone with no shift picks
  the site they clock in at. Picking a site without rules skipped the rules of the site they should be at. Now, when the
  person picked the site themselves (`chosen` on `placeCheck`: no shift of theirs said where they are), that site has
  no rules and another active site has some, the clock-in goes through and is recorded as from outside
  (`{ method: "outside", flagged: true }`), which the manager's board already shows. It is never refused: a business
  may well have one site with rules and one without, and then the mark is only a note. With a shift at the site, or
  where no site has rules, nothing changes.

## Amendment, 2026-12-15: Google fonts added by name

Asked by John on 15 December 2026, after the page "Fonts and licences" was taken out: 38 families are not always enough, and
loading a font from Google on every TV was turned down (each screen would give its address to Google, a screen without
internet would lose its font, and the content policy would have to name another site).

- **What is added.** In the back office, Menus on screens, "Extra fonts": the owner types the name of a Google font (or
  pastes the address of its page). The server fetches that family once, keeps it, and serves it itself. A screen and the
  editor ask only this server for it. D12 stands otherwise: owners still cannot upload a font file.
- **Where it comes from.** The same Fontsource packages the built-in list is copied from at build time, read over
  `cdn.jsdelivr.net` through `safeGet` at one pinned version: the package's facts, its licence text, and at most eight
  files (regular and bold, or the nearest weights the family has, with their italics, for Latin and Latin Extended).
  Fetching happens before the company transaction opens. `FONT_SOURCE_BASE` names another place (tests).
- **What is refused.** A name that is no font there; a font that is not from Google Fonts; a font whose licence is not
  the SIL Open Font License, judged by the package's facts and by the licence text itself (the same rule that stops the
  build for a built-in family); a family without upright Latin letters; a family name that could not stand between quotes
  in a style sheet; a file that is not a WOFF2 font or is over 1 MB. At most 20 added families a business.
- **Where it is kept.** Two company tables (migration 0060): `menu_fonts` (family, licence text, the style sheet that
  names the files) and `menu_font_files` (the bytes). Per business, like every other company table, so one business
  never sees or removes another's; neither is in the backup file, because a font is fetched again by typing its name and
  a restored menu that names a missing font shows the standard one. The licence text travels with the files: the
  back office links it per font and it is served next to them (`LICENSE.txt`), as for the built-in families.
- **How a menu names it.** By the family's id, as a built-in one. The pure checks (`cleanLook`, `cleanLayout`) now only
  ask whether an id is spelled like one (`fontShaped`); whether the business has the font is asked where a menu is saved
  (`refuseUnknownFonts`). `builtAnswer` leaves out a font the business no longer has, so a page asks for no file that
  is not there, and says in `ownFonts` which of the menu's fonts are the business's own.
- **How a page gets it.** Built-in families stay plain files of the screen app (`/screen/fonts/<id>/`). An added one is
  company data, so it is served behind the page's own sign-in: `GET /api/screen/fonts/<id>/<file>` for a paired menu
  screen (its cookie) and `GET /api/kitchen/menus/fonts/<id>/<file>` for the editor (`device read`). The two menu views
  take `ownFontsBase` for those. `POST /menus/fonts` and `DELETE /menus/fonts/:id` need `device write`; a font a menu
  still uses is not removed.
- **Not done.** No refresh when a family gets a new version (remove and add again does it), no other sets of letters
  than Latin and Latin Extended, no other licences (Apache 2.0 and the Ubuntu licence would need their own notices).

## Amendment of 1 January 2027: the wait time screen

John wanted a screen for guests who wait for their order, with categories such as "order received", "being prepared" and "ready for pickup".

- **Mode `board`** (kind `other`, options `readyMinutes` 1 to 120 (10), `showReceived`, `showNames`, `sound`, `volume`, `textSize`), read by `GET /screen/board` (`apps/server/src/screen-board-routes.ts`, added through `extras` because it needs the kitchen's orders). It answers per order only an id, the number, a first name (only when `showNames`), the state, since when and the minutes of extra wait: no dish, table, note, price or booking time (a test lists what leaves).
- **Which orders show is said per order**, not per screen: `kitchen_orders.board` (migration 0121) is true for a takeout order unless the booker said otherwise and for any order the booker or a cook puts on it (`PUT /orders/:id/board`, `order book`), so a place with table service and pickup lists only what is meant for guests. Online orders are put on it with the guest's first name. A till's orders are not put on it yet (the contract has no field for it: a later step).
- **Number and name.** The number is given out one by one on the site's business day (`board_number`, from 1 again the next day, 999 at most) when an order goes on the board; taking it off keeps the number. The name (`board_name`) is only the first word of what was typed.
- **States** are worked out when asked (`boardOrders`, `packages/stock/src/wait-board.ts`): received = no dish accepted or done yet; being prepared = some dish accepted or done and something still to make; ready = everything made (or taken off or out of stock, with at least one dish made). An order booked for later is not on it until its time. A ready order leaves when someone gives it to the guest (`POST /orders/:id/handed-over`, `handed_at`) or `readyMinutes` after its last dish was done. Nothing is written when the time comes.
- **Not built.** The "Handed over" button on the kitchen display and the phone's open orders (the route is there), a choice per order on the till, and a screen per channel or delivery (orders have only dine in and takeout).

