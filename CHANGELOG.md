# What changed

Newest first. The version and build are shown on the last tab of the app (Admin or You), so a person can say what
they run, and which update to go back to (the `sha-` tag of the image, see README, "Updating").

## Next: A look per kind of screen

- A look per kind of screen (ADR 0047 amendment): on the Look page a saved look can be used for the back office, the staff screens, the kitchen displays or the customer screens alone, with "Use for one kind of screen"; a kind without a look of its own follows the business's look as before.

## Next: Sizes in a look

- Under Management, Look, a fieldset "Sizes": the text (normal, large, larger), the buttons and rows (normal, large) and the width of a page at a desk (normal, wide), for every page of every app. The kitchen display keeps its own text size. Standard sizes change nothing.

## Next: One desk breakpoint in the back office

- The back office now switches to its desk layout at 1100 px wide, like every other app, instead of at 860 px (lists and cards use the width, forms stay a column) and 900 px (the floor plan and the Look page put their side panel beside the page). On a window between 860 and 1100 px the pages now stay in the narrower column. A test allows only 700, 1100 and 1500 px for wider layouts.

## Next: Editor for the wait time screen

- Management, Templates, Customer screens has a new template, "Wait time screen", drawn from its data in your look, and "Open in the editor" opens it on the page `board`. In the editor each of the three columns (Received, Being prepared, Ready for pickup) has a grip and a corner handle, on a desk, tablet or phone grid, with the same refusals as the till's order screen (a column that is too small, outside the grid or on another one). "Save as a copy" keeps the places under a name. The style sheet section for this kind follows.

## Next: One chip, one link button, one table

- A small choice button (a filter, a kind to add) is now the shared `Chip`, an action that reads as a link (the stock app's "Send now") is the shared `LinkButton`, and the six tables of figures use the shared `DataTable` for their spacing. Nothing looks different; a test refuses a new hand-drawn one.

## Next: One type scale and one touch size

- Font sizes in pixels and the 44 px touch target are now written once, as `--fc-text-2xs` to `--fc-text-5xl` and `--fc-touch` at the top of the shared style sheet, and every app reads them. Nothing looks different today; a business's look or a template's style sheet can now reach them. A test refuses a new hand-written size.

## Next: Food safety, temperature checks (push and clean-up)

- A reading outside its limits is told by push to whoever records temperatures (a new kind, "A temperature was outside its limits", a tick box on the notification screens): once for each issue, within half an hour, and only that there is one, never the place or the figure. Readings older than the months the business keeps them are now removed by a job every six hours (issues keep their own figure and time).
- Not in yet: the Home block, the restore of these records and thermometers that send readings by themselves.

## Next: Food safety, temperature checks (screens)

- The Stock app has a "Temperatures" screen (Stock menu, for whoever may see food safety): what is due at the site, a big box for each figure (a comma or a point), and, when a reading is outside its limit, a place to write what was done before the issue is closed. It needs signal: a reading is a record with a time, so it is not queued for later, and a try again is recorded once.
- The back office has a "Food safety" page (Stock menu, for whoever sets it up): add, change or stop checking a place (starting limits for a fridge, a freezer and hot food), choose the way of working and the months readings are kept, see the latest readings, show only those outside their limit, correct a reading (the first figure stays beside the new one) and download them as a spreadsheet. The words are in English, Dutch and French and say "check with your food safety guide".
- Not in yet: the Home block, the push for an open issue, removing old readings, the restore of these records and thermometers that send readings by themselves.

## Next: Food safety, temperature checks (first part)

- A new optional part, "Food safety" (back office, Apps; an add-on of Stock, on until switched off). Places to check (a fridge, a freezer, hot food) with limits and how often they are checked, readings typed by a person, corrections that keep the first figure, and an issue that wants a word about what was done when a reading is outside its limits. Only the server side is in: the screens come next.
- A business records "only what is wrong" (the start) or every reading, and chooses how many months readings are kept. New rights: see, record and correct, set up.
## Next: Templates for the wait time screen
- The kind "Customer screens" now has a page of its own in the template file, `board` (the wait time screen), with three regions: Received, Being prepared and Ready for pickup. They stand on the same coarse grid as the other pages (phone 1, tablet 8, desk 12 columns by 6 rows), each with a minimum size, and a page with no blocks. A screen paired for the wait time screen gets the business's customer template with its settings (`GET /screen/config` answers `template`) and draws the columns where it puts them; with none saved it draws as before. The editor for this page and the style sheet for it follow in the next changes; the gallery's two older customer entries still open the Look page.

## Next: Till orders on the wait time screen
- A till can put an order on the wait time screen: `order.sent` in the till contract (0.16.0) may carry `board` and the guest's name, and Foodcost gives it the next number of the day. Left out, an order stays off the screen as before. Older tills keep working.

## Next: A look says which details a kitchen card shows

- Under Management, Look, the fieldset "Kitchen display" has tick boxes "A card shows": the number of guests, the order's note, dine in or takeout, when it was booked and accepted, add-ons and notes on a dish, and what the other stations make for the same course. An unticked detail is left off the cards of every kitchen display; the sample TV shows the result. All ticked is the standard and changes nothing.

## Next: Handed over on the kitchen display
- A kitchen display shows "Ready for pickup" under its orders: the orders on the wait time screen that are all made, each by number or first name. A cook taps "Handed over" when the order is given to the guest, and it leaves the wait time screen (`POST /screen/tickets/:id/handed-over`; `GET /screen/tickets` answers `pickup`, with no dish, price or table).

## Next: Handed over on the phone

## Next: Tab menu on the Security page

- The back office's Security page has its tab menu again, drawn like on every other page; its "Back to the back office" link is gone, since the tab menu shows where you are.

## Next: One empty-list line in RentOut

- When a list in RentOut has nothing in it (no items, bookings, customers, damage notes), the sentence is the shared empty-list line, the same as in the other apps.

## Next: One empty-list line in the stock app

- When a list in the stock app has nothing in it (no items, no places, no counts), the sentence is the shared empty-list line, the same as in the back office and Shifty.

## Next: One empty-list line in Shifty

- When a list in Shifty has nothing in it (no people, no shifts, no days off, no tasks and so on), the sentence is the shared empty-list line, with the same spacing as in the back office.

## Next: Handed over on the phone

- On the phone app's Book an order, a list "On the wait time screen" shows the orders a guest still waits for (a number or first name and the state), each with a "Handed over" button that takes the order off the wait time screen. The route is `GET /orders/board` (`order read`).

## Next: A template can carry a style sheet

- A template (Back office, Staff screens) can carry one checked style sheet: rules on the published class names only, with allow-listed properties, no `url()` and no `@import`; it is put on the page through the browser's own style sheet objects, so the page's security rules stay as they were. Not shown in high contrast.
- The template editor has a section "Style sheet" for writing it: checked as you type, each problem named with its line under Checks, shown on the sample page, with a .css file to load or download and, under the text, the list of names and properties a sheet may use.

## Next: Wait time screen

- A new screen type, the "Wait time screen" (back office, Screens), for guests who wait for their order: three columns, order received, being prepared and ready for pickup. It shows a first name or a number and nothing else (no dish, table or price). Only orders put on it show: a takeout order is put on it by itself, any other when it is booked (phone app, Book an order, "Wait time screen"), and an online order shows under the guest's first name. An order leaves it when someone marks it handed over, or after a set time once ready. A sound can play when an order turns ready.

## Next: The till's order screen in the Templates gallery

- Under Management, Templates, the kind "Till and CheckOut" now opens in the template editor: the order screen's three regions (the product grid, the ticket and the pay buttons) can be moved and resized per width, with the ticket and the pay buttons keeping a minimum size. The three ready-made arrangements are templates to start from.
- The template a business uses reaches its own till through the till contract (0.15.0, `layout.regions`), only to a till that reads that version. The till does not draw it yet: that comes with the till's own look.
- On the Till page, under Display, a line says which arrangement is in use.

## Next: Back office entry in the back office

- The sidebar's "Back office" entry is now also there on the back office's own pages (Overview, Floors and screens, Accounting, Management and the rest), and leads to the Overview.

## Next: One empty-list line in the back office

- When a list in the back office has nothing in it (no bills, no menus, no tills, no backups yet and so on), the sentence is the shared empty-list line, with the same spacing on every page.
- The security log's way back is the shared back link.
- A test keeps the back office from writing such lines by hand again.

## Next: One checkbox everywhere

- The tick boxes on Invoices, Import, Plan to make, Backups, Price requests, Photo draft, Floor plan zones, Clock corrections, Loyalty sign-up and the notification choices (phone app and RentOut) are the shared checkbox: the same box, tap size and spacing. The boxes in the lists of recipes, dishes and bills are its box-only form.
- A test lists the few places that still draw their own box, each with its reason.

## Next: One name, one job in the style files

- The small shared styles (headings, the grey helper text, the two-column row, the folding block, the barcode camera and the page that fills the window) are written once in the shared style file, not once per app. RentOut now gets the same headings and helper text as the other apps.
- Two notes in the phone app that wanted a little space above them no longer pick up the warning badge's padding and smaller text by accident.
- A test now fails when one plain class name is written in two style files.
- Three fixed inline styles (on Price requests and the theme preview page) became classes.

## Next: Tidier buttons on the Floor plan

- On the Floor plan the shapes on the left are one height ("Straight wall" is one line now) and the buttons beside the plan are one width and height with even gaps. "Draw from photos" sits with them.

## Next: Solid title area in the Prep label look

- In the Prep label look the title area that stays at the top has the paper colour, so the page no longer shows through it while it scrolls.

## Next: Narrower Settings rows

- The rows on a menu's Settings page stop at 520 px, so the arrow sits close to its words.

## Next: Ingredients views and actions in order

- On Ingredients the view menu (All ingredients, Look-alikes, View price changes, Supplier price changes) is directly under the ribbon, and Add an ingredient, Add several and Import an invoice are under it on every view.
- The open view is the same black as the main button.
## Next: Partners

- An owner can add a partner, another program that is told, with a signed message, when an order is sent from the till, a dish is marked ready in the kitchen, a sale or refund is closed or a drawer is counted. It sits in the back office under Integrations, Partners, with its own secret (shown once, a new one can be made, the old one works for a day), a pause switch, a test message and a log of what was sent. A partner that is down is tried again for a day and never slows the till or the kitchen. Nothing about a person goes out, and a partner can change nothing here.
- A developer of a partner program can try it before any business has added it: a description in `docs/partners/` (the headers, the four events, retries, how to check the signature, with checking code for Node and Python) and two public test routes on every server, `GET /api/partner-sandbox/samples` (one signed sample message per event) and `POST /api/partner-sandbox/echo` (says whether a message's signature fits and what is in it). They touch no business and keep nothing.
- A partner can also be asked something while a sale is going on, if the owner gives it questions on the Partners page (up to five): look something up (a guest's name), propose a discount, or accept a payment (such as a company account). The till asks Foodcost, Foodcost asks the partner within three seconds, and a partner that is late, down or wrong is simply skipped. The partner can never change a registered ticket. Adding or changing questions asks for the password again. Needs till contract 0.13.0.

- A partner can now be told live while a sale is still open at the till (a sale started, a line added), best effort and with no price, name or note; a till that cannot send it just carries on. Needs till contract 0.14.0.

- An owner can give a partner a key for one site, so the partner can read that site's takeaway menu and put takeout orders in the kitchen (`/api/partner/v1`). Each key has its own limits (orders an hour, lines in an order, days ahead), is shown once, can be revoked at once, and a resent order never books twice. Making and revoking keys ask for the password again.

## Next: One way back on the phone app

- The "Back to prices", "Back to stock", "Back to counting" and "Back to recipes" buttons are gone from the pages that already have the tab menu above them (Nutrition settings, Price history, Supplier changes, Supplier comparison, Barcodes, Take off stock, Book an order, Order history and Cookbooks): the tab menu is the way back. Changes, API tokens and Notifications use the same small back link at the top as the other detail pages.

## Next: Less ribbon under the tabs

- The dark ribbon under the words of the tab menu is smaller: the tabs sit lower in it, so the page starts higher.

## Next: Password again without a password

- A person who signs in only with Google has no password to type, so before backups, server settings and the like the app asks them to sign in with Google again and then comes back to the same page. A sign-in from the last 5 minutes counts like a typed password, for 10 minutes. People with a password are asked for it as before.
- Owners and admins keep a password: an invitation for them can't be taken up with Google.
- A person with no password at all counts as having the back office second step, because Google is the only way in for them.
- The Team screen says how each person signs in, and the security log says when Google stood in for the password.

## Next: Meal plan

- New part "Meal plan" (Apps in the back office, off until chosen, needs food costing): a week of days and meals (Lunch and Dinner to start, your own names allowed) per site, each with a recipe or a note and its servings. Move a dish, copy a day or last week, print the week. Each day shows its allergens, and the dish, day and week show their cost to people who may read costs.
- Owners, admins and managers plan; cooks, chefs and viewers read. Preset "Plan meals" for custom roles. It is in the business backup with the menu part. Production plans and a shopping list from it come later.
- "Make production plans" (phase 2): one press turns the week's dishes into planned batches in Stock, one per recipe and day with the servings added up, for days from today on. Each dish is marked, so a second press makes nothing twice; a dish added later is made by the next press. It orders and books nothing.
- "Shopping list" (phase 3): what the shown week's dishes with a recipe need from the shop, from today on, less what the site holds and has on order, in whole supplier packs (grouped by supplier, ingredient group or A to Z). It is worked out again each time it is opened and stored nowhere; print it or download it for a spreadsheet. Prices only for people who may read costs. It orders nothing.
- "Saved lists" (phase 4): "Save this week as a list" keeps the shopping list with a note for the whole list and a note on each line. A shopper opens it, ticks what was bought and can raise or lower the amount actually bought; each change puts the difference into stock at once (more is a delivery, less is taken back out as a "Shopping list correction"), and the open list looks again every few seconds so a second shopper sees the ticks. Whoever may count stock ticks; whoever plans the meals makes, refreshes and deletes lists. A refresh takes in plan changes for lines nobody has bought yet and never touches a line with something bought. Lists are not in the backup.

## Next: Page buttons in the action menu

- Stock (Count), Places and items and Production planning keep their buttons in the action menu under the ribbon, as the other pages do. Places and items lost its "Back to counting" button.
- Price requests says "Stock" in the small line, like the other Stock pages.
- Floor plan on a phone: the handles of walls and tables stay under the bottom bar when the page scrolls.

## Next: Continue with Google

- When the server has a Google client (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`), the invitation page offers "Continue with Google" next to a password. It works only for the address the invitation was sent to, and only when Google has checked that address. Nothing changes where the two settings are empty.

## Next: Screens ready before they are clicked

- Once a page is drawn and the browser is idle, the app fetches the scripts of its other screens one at a time, on every kind of connection, so a tap opens the screen without a wait. Only the scripts are fetched: nothing is run and no company data is asked.

## Next: One look for the black ribbon, tabs and action menu

- The tab menu sits in the black ribbon as real tabs: the open tab is drawn like a tab joined to the page. The action menu (the page's main buttons) is a bar below the ribbon, on the page colour. The ribbon is the same height on every page, in the back office too.
- Floor and screens: the panel sits beside the plan on a wide screen and the spacing is tighter.
- Stock: only the next useful step is black (Add a location, then Keep track of an ingredient, then Take stock). No button is black without a reason.
- The buttons that only took you back (Production planning, Supplier order, Places and items, Numbers, and Back to prices on Suppliers) are gone: the tab menu does that.

## Next: Production planning

- The page title under Stock, Production is now "Production planning" (it said "Plans to make").

## Next: Ingredients looks like Recipes

- Adding an ingredient, adding several and importing an invoice are buttons in the black band of the ingredient list, as on Recipes. The second row now only holds views of the list (All ingredients, Look-alikes, price changes), drawn like the sidebar's items with the open one filled. The tab menu (Ingredients, Recipes, Menu, Settings) now sits in the black band under the page title, above the buttons, and stays with the band while the page scrolls. The rows are a little tighter.

## Next: the menus have the names John uses

- Nothing changes on screen. In the code the sidebar (main menu), tab menu, action menu and a list's view menu are called by those names (`Sidebar`, `TabMenu`, `actionMenu`, `fc-view-menu`).

## Next: the Overview search is a dropdown

- The search box on Overview opens a list of every screen when you click or tab into it, and narrows it as you type. The list floats over the page and scrolls inside itself, so the page below no longer moves. Esc, a click elsewhere or picking a result closes it.

## Next: the same band height on every page

- The black band on Recipes and Menu is as tall as on every other page (it was 20 px shorter where the page has buttons under it). Shifty's Timesheets, Attendance and Email pages now show the menu they belong to (Staff, under Clock and Settings) instead of Overview. The stock app's way back to Foodcost is the shared back link.

## Next: RentOut phase 5, push

- RentOut can send a phone notification each morning (from 08:00) to staff who may write rentals: how many returns are due today and how many are late, and nothing else. Switch it on under Notifications on RentOut's home page; each person can switch it off.
- RentOut now has a service worker and a web app manifest, so it can be added to the Home Screen.

## Next: RentOut phase 5, Home

- RentOut's Home also says how many bookings are out past their end and how many requests wait for an answer, when there are any.

## Next: RentOut phase 5, rental in backups

- Rental is a part of a backup, "Rental": items and rates, blocks, customers, bookings with their lines, hand-over checks, damage notes and photos. It is in every full backup and can be chosen alone. A restore only works in the business the file came from and only brings back what is gone: a row that is here is left as it is, a booking whose number is taken here stays out, a customer's sealed email, phone, address or note this server cannot open comes back empty, and a photo is checked again from its bytes.

## Next: menus that stay in view

- The black band, the page's buttons, the tabs of the menu and the second row of tabs now stay at the top while a page scrolls, one under the other. After a little scrolling they shrink: the title becomes one small line, the small line above it goes (on a phone), and buttons and tabs get shorter. They grow back at the top of the page. On a monitor the shrinking is slight.

## Next: RentOut phase 5, reports

- A Reports page in RentOut: for any period of up to a year, each item's rentals, days out, how much of the time it was used and days idle; with booking money rights also revenue and damage cost per item, deposits held now and open damage notes. Only rentals that went out count, and a rental that runs past the period counts for the part inside it. The page can be downloaded as a spreadsheet file.

## Next: a plainer sidebar foot

- The sidebar no longer has a line, the heading "Other apps" and the links "Foodcost" and "Shift planning" at its foot. "Overview" and the menus lead into those apps. "Back office" (and RentOut where it stands alone) stay as plain items after the menus.

## Next: RentOut phase 4, invoice from a booking

- A confirmed (or later) booking can be invoiced from its page with one button, once. The invoice is an ordinary one of Accounting (numbered, posted, on the receivables list) with a line for each item and one for the delivery, at the VAT rate you pick (0, 6, 12 or 21 percent). Prices on a booking are taken as amounts without VAT. A business customer needs its Belgian VAT number, so the invoice can go out as a Peppol file from Accounting. The deposit is held, not invoiced. Needs Accounting switched on.

## Next: shared page parts

- One checkbox for every app (same size, the page's ink instead of the browser's blue), a shared back link and empty-state block for screens to move onto, and a long address or path now wraps instead of making Online orders and Server settings scroll sideways on a phone.

## Next: RentOut phase 3, deposit, hand-over and damage

- A booking can carry a deposit: the amount agreed, when it was taken, and what was kept (with a reason) when it is settled. RentOut only records it; no money moves in the app.
- Items are handed over and taken back with a checklist per kind of item, a note per line, pictures, and the customer's typed name as their signature. A booking is closed once its deposit is settled.
- Damage can be noted on a booking, with what it will cost, and the item can be held back from bookings until it is marked fixed. Home shows what waits to be closed or fixed.

## Next: Settings pages as a list

- The Settings page of a menu (Kitchen, Stock, Staff) lists its screens as plain rows with an arrow, not as full-width buttons.

## Next: RentOut phase 2, bookings and customers

- RentOut can now take a booking: pick a customer, the place, the period and the items with how many. The price of each line is worked out from the item's rates for the length of the rental (the cheapest mix of hours, days, a weekend and weeks; a started hour or day is charged whole, and each rate's shortest rental is kept). Someone who may set prices can type the price of a line or a delivery fee instead.
- A booking that is a request or confirmed holds its items: a new booking, or a change, is refused in plain words when too few are free, counting the minutes the item is kept back after a rental. Cancelling frees the items; reopening checks again. "Is it free?" and the item calendar count bookings too.
- Customers (a person or a business) are kept by name; email, phone, address and note are stored sealed and shown only to people who take bookings. A customer can be archived. Removing the personal details of a customer who has bookings is in the server (password again) but has no button yet.
- Home counts the bookings still to come and what is to be handed out or taken back today. Hand-over, deposits and invoices come in the next phases. Dutch and French words are not written yet.

## Next: stock on its own, first step

- A new kind of install, `START_APP=stock` (`docker-compose.stock.yml`), keeps stock, places, counts, orders and supplier prices and leaves out recipes, the menu and costing. Items made from a recipe, "made" and dish sales are refused there. The front door and the Stock app's own screens still show recipe parts; they come in the next step. Other installs are unchanged.

## Next: a first step for bars

- Recipes, stock and prices can now be measured in centilitres (cl) and decilitres (dl), so a cocktail can say 4 cl gin. Nothing you saved changes.
- Each menu group can have its own food cost target (back office, Till, Menu groups). A dish is held to its own target first, then its menu group's, then the target of the whole menu. A bar's drinks can now aim lower than the kitchen's dishes.
- Back office, Stations, "Set up a bar": adds the Bar station if it is missing, menu groups for cocktails, spirits, wine, beer and soft drinks with a starting target each, and the reasons Spilled, Comped and Wrong drink made for throwing a drink away. It never changes what you already have; every target can be edited afterwards.
- Stocktake: an open bottle or keg can be counted by how full it looks (eighths and quarters of one bottle), and such a count is marked as a guess until it is counted exactly. Stock items can say how big one glass is and how much is lost to foam and dregs, and then the stock list and item page say how many drinks are left. Weighing bottles, a bar screen and wine by the glass come in the next steps.

## Next: RentOut phase 1, items and the availability check

- RentOut (the rental install) can now keep a list of items to rent out: one item with its own serial number, or several of the same, each kept at a place, with a category, a note, minutes to leave between two rentals, and, for people who may see prices, what it was bought for, what it costs to replace and a price per hour, day, weekend and week.
- "Is it free?" shows, for any period, how many of each item can go out. An item can be taken out of use for a period (service, repair, held back); the item's page shows the next 14 days with how many are free. Archive an item to hide it, delete it only while nothing is held against it.
- Bookings, hand-over and invoices come in the next phases. Dutch and French words for these screens are not written yet.

## Next: special offers by mail

- Loyalty, back office: a new section "Special offers by mail" lets whoever may change the loyalty program write a subject and a message and send it to the guests who confirmed special offers by email. It asks for your password, says how many guests will get it, and lists what you sent before.
- Every mail has its own link to stop special offers, and a guest who presses it gets no more. A guest who never confirmed, or whose card is closed, never gets one.
- The mail asking a guest to confirm special offers now comes in the language of the page they used (English, Dutch or French).

## Next: send mail through a Google account (Gmail)

- Under Server settings, Mail, the new dropdown "How should mail be sent?" now also offers "A Google account (Gmail)". As with Microsoft you give the client ID and secret of a free app of your own (Google Cloud, OAuth client of type Web application) and your address, sign in at Google, and the server keeps the sign-in. Mail goes out through the Gmail API with the send-only permission, so the server can't read your mail. Used from the next restart; the test buttons try it first. Disconnect takes it away.

## Next: the guest's card page in Dutch and French

- The guest's own pages (join, card, special offers, closing the card) now start in the language the phone asks for: English, Dutch or French, in the informal form. Small links at the bottom switch language; the choice travels in the page address (`?lang=`), so nothing is stored about the guest and no cookie is set. With no match the page stays English.
- Not translated yet: the mail that confirms special offers, and the few refusals that come from the loyalty package itself (for example "agree to collect points"); these stay English.

## Next: find a screen is a search bar

- On Home, "Find a screen, setting or recipe" is now a search bar: type and the matches show right under it, with no popup. Ctrl K / ⌘ K still opens the box.
- Screens no longer have the word "Screen" beside their name in find and go; recipes and ingredients still say "(recipe)" or "(ingredient)".

## Next: every menu in the sidebar, screens as tabs

- On a wide screen (from 1100 px) the sidebar of the phone app, Shifty and the back office now holds every menu you can open: Home, Kitchen, Stock, Sales, Staff, Floor and screens, Accounting, Management and your own tab. Before, some were behind More. Phones keep four menus and More.
- On a phone, a menu behind More now lights up More. Before, Shifty and the stock app lit up Home.
- In the back office the screens of a menu are a row of tabs along the top of the page, like in the other apps, and no longer fold out in the sidebar.

## Next: find and go on Home, new names, fewer buttons

- Home now has a button "Find a screen, setting or recipe" that opens find and go (the same box as Ctrl K). It now finds every screen and setting of the menus you can use, not only the old tabs.
- Three screens have new names: "Kitchen order", "Supplier order" and "Till: products". Notifications keeps its name.
- Two buttons are gone because the row of screens under the header now does the same: "Vendors" on Ingredients (Suppliers is under Stock, or under Kitchen when Stock is off) and "Change places and items" on Stock (Places and items).

## Next: special offers need a second yes by mail

- Ticking "special offers" on the loyalty join page or on a card no longer agrees to anything by itself. A mail with a link goes to the address on the card, and the guest says yes by opening the link and pressing the button; until then no offers are meant for them. The link works once and for seven days, and the card page lets the guest ask again (not within ten minutes) or stop at any time. The box is shown only when the business asks for an email address and this install can send mail; a card with no address cannot get offers. A yes written before this change counts as no until it is confirmed. Nothing sends special offers yet.

## Next: orders only where they are signed, and quote deposits as an amount

- At a site connected to a registered till of ours, Book order in the phone app, the online order page and "turn a quote into work" no longer take orders, because nothing there would be signed: the phone app hides Book order (and says so where it would have been), the others answer with a plain sentence. Sites without such a till, and the till's own orders, are unchanged.
- A quote's deposit can be a percentage or a fixed amount, and the quote carries the day each invoice must be paid before. Both are set on the quote, and again when an accepted quote becomes a job (before its invoices are made); the invoices take those days by default (migration 0102).

## Next: loyalty in Dutch and French

- The loyalty screens of the back office and the phone app now have Dutch and French words. The guest's own page follows in the next entry.

## Next: main menus in the back office

- The back office sidebar now lists the same main menus as the other apps (Staff, Floor and screens, Management and so on) instead of one long list of screens. The menu you are in opens to show its screens, such as Team, Roles, Business, Apps, Notifications, Texts, Two-step sign-in, Security, Backups and Server under Management. The overview is still the start page, and its cards are unchanged. Screens that live in another app open that app.

## Next: main menus in Shifty and the stock app

- Shifty and the stock app now show the same main menus as the phone app: a bar at the bottom with the menus of the business (Home, Staff, Management and so on) and, under the header, a row of the screens of the menu you are in (in Staff: My shifts, Roster, Tasks, People, Requests, Clock, Dimona, Settings). In the stock app they appear on the list screens (Home, Orders, Plans, Numbers, Items), not in the middle of a count or a delivery. A screen that lives in another app opens that app. Nothing was taken away.

## Next: main menus in the phone app

- The bottom bar of the phone app now holds the main menus of the business (Home, Kitchen, Stock, Sales, Staff, Floor and screens, Management), only the ones that are switched on and that your role may open, with four of them and "More" when there are more. Under the header, a row of links shows the screens of the menu you are in (in Kitchen: Ingredients, Recipes, Menu). "More" holds the other menus and your own account (You, or Admin). Each menu with set-up screens has a Settings page listing them. Nothing was taken away: every screen is still where it was.

## Next: the Till page is shorter, and departments are menu groups

- What a till called a department is now a menu group, everywhere (the department of a task, such as front of house, keeps its name). Your menu groups, the dishes in them and your older backups carry over as they were. The till contract is now 0.11.0: the menu a till receives names `menuGroups` and `menuGroupId`, so a till has to take that version too.
- Back office, Till: the page is in three parts (Tills, Menu groups and dishes, Publish) instead of one long scroll. Menu groups fold to one line once they are set up, and a new business can start with Food, Drinks and Other in one tap. Dishes are one row each, those without a menu group first, and one choice puts all of them in a group.
- A dish no longer needs a product code typed in. It gets the next free number when you publish the menu, and "Change" on the dish lets you type another. The button "Give the dishes without a code a number" is gone. Publishing now says in one sentence what it does.

## Next: RentOut, a way in for equipment rental

- A new install mode for equipment rental, called RentOut (`START_APP=rental`). It opens its own small app at `/rent/` and shows nothing about food costing, stock or shifts. For now it is only the way in: a home screen and the rights (`rental read|write|handover|price`, for owners, admins and managers); items, bookings and the calendar come next (ADR 0044). Foodcost and Shifty are unchanged.
- In a RentOut install the Roles and Team screens no longer offer the food roles (chef, cook, kitchen help, front of house) or the food presets, and they offer a new ready-made role, Rental staff (sees what is rented, hands items out and takes them back, never sees prices). Manager stays: it runs rentals, prices included. A role someone already holds stays in the list. Foodcost installs show what they showed, plus nothing: Rental staff is offered only where rental is on.
- RentOut now has an image of its own, `ghcr.io/jtmwi/rentout`, built by CI from the same commit and with the same tags as the Foodcost image (`:latest`, `:next`, `sha-...`), so one update reaches both. Start it with `COMPOSE_FILE=docker-compose.yml:docker-compose.rentout.yml docker compose up -d`.

## Next: send mail through a Microsoft account (Hotmail, Outlook.com)

- Hotmail and Outlook.com no longer accept a plain password from a server (error 535 5.7.139). Under Server settings, Mail, there is now a "Connect Microsoft" button: you give the ID of a free app of your own at Microsoft and your address, a window opens at Microsoft, you sign in, and the server keeps the sign-in (a refresh token, in the settings file, never shown or logged). Mail then goes out through that account over SMTP with a short-lived access token, renewed by itself. Like every mail setting it is used from the next restart; the test buttons try it before that. "Disconnect" takes it away. Connecting and disconnecting ask for your password again and are written to the security log without any detail. Gmail follows separately.

## Next: the guest confirms big rewards

- Under Loyalty you can now set a reward size from which the guest must confirm (0 means never). When staff give such a reward, nothing is taken at first: the guest sees "Please confirm" on their own card page and taps Yes, and only then can staff give it. The request lasts ten minutes, a No or a withdrawn request takes nothing, and a confirmation can be used once. Smaller rewards work as before.

## Next: odd activity list for loyalty

- Under Loyalty, owners and admins now see "Odd activity": the last 30 days of the loyalty log, with a line when one staff member gave many credits to one card, a very large credit, many rewards or many hand corrections within a week. It only shows a list: nothing is blocked and nobody is told, and it never names a guest.

## Next: birthday points on the loyalty card

- Under Loyalty you can now set birthday points (0 means none). A guest who told their birth date gets the offer at the till once a year, within a week of their birthday: scanning their card shows "It is around this guest's birthday" and a button to give the points. The birth date is never shown to staff, only the points on offer. The birth date must be asked for before a birthday reward can be set.

## Next: a till that is not a registered cash register

- A till hub can now say, when it asks for its code, that it is not a registered cash register (till contract 0.10.0). Typing its code in the back office, under Till, then leaves the site's fiscal mode as it is (a site that was set up for a registered till refuses it), the hub's settings say `registered: false`, and it is never sent staff members' national numbers, whatever the switch says. The Till page names such a hub. Nothing changes for a hub that says nothing.

## Next: add a member as a person

- On the back office Team screen, a member who has a login but no person record (they joined before invitations carried a person, or while shift planning was off) now has a button "Add as a person". It joins a person typed in by hand with the same email address if there is one, otherwise makes a new one from the login's name and email. Nothing is made while shift planning is off. Resending an invitation's mail already existed (ADR 0043, phase 4).

## Next: the About you page

- A new page "About you" (You, About you, or the link on Home) where a person types their own national number, home address and bank account. Everything is optional and "Later" is always there. Home shows a short reminder while something is missing. In Shifty, People says "Details: done / 2 of 3 / not yet" next to each person and, on a person's page, which of the three they have given, never the values. Owners and admins can switch on "Ask everyone for their details" (People list): the page then has no "Later", and nothing else is blocked. In English, Dutch and French (ADR 0043).

## Next: your own details

- A signed-in person can now save and see their own national number, bank account and home address through the app's routes (`/my/details`), whatever their role and without typing the password again. They are kept sealed, checked like the ones a manager with `hr` types, and every look or save is only noted in the security log by field name. The page people open for this comes next (ADR 0043).

## Next: an invitation makes the person

- Inviting someone now makes their person record with the invitation, so nobody links a login by hand. In the back office, Team, type their email and, if you like, their name, phone, positions and manager (you, unless you pick someone else), or pick someone who is already in the people list; Shifty's person page has an "Invite this person to sign in" button. When they join, they are joined to exactly that person. New switch "Invite people to join" (owners, admins and managers have it; a manager gets an "Invite someone" page in the back office). Private details such as a national number are not asked yet (ADR 0043).

## Next: logins link to people by email

- A login is now linked to the person who has the same email address, with no choosing by hand: when someone joins by invitation and opens the app, and when a person is saved with the email of a login that is already in the business. It happens only when it is clear (the login has no person yet and exactly one person without a login has that address). The dropdown on the person page still works for the rest.

## Next: one tap on the door tag

- Shifty: a tap of the NFC tag at the door now clocks the person in, or out, by itself. Before, it only got My shifts ready and the person still pressed Clock in. Clocking out still asks about tasks left open that day. A second tap within two minutes of clocking in does nothing but say so, and a tap on a break does nothing. The tag counts only at a site whose rules list the tag, and the person must be signed in on that phone (the tap waits five minutes for a sign-in). Clocking out is still allowed from anywhere.

## Next: orders from guests

- New optional part "Orders from guests (online)" (back office, Apps; needs food costing and stock). Each site gets an address a guest can use to see the takeaway menu, order for a pickup time and pay when they collect. The order reaches the kitchen like any takeout order, parked until shortly before pickup. Sold-out dishes are refused. Back office, Online orders: switch a site's page on, set the least notice, copy the address, make a new one if it ends up where it should not, and see the latest orders. There is no page for guests to open yet and nothing is paid online (ADR 0042).

## Next: Peppol file for company invoices

- Back office, Books, Sales: an invoice page has "Download Peppol file" (also for credit notes). It writes the invoice as a Peppol BIS Billing 3.0 file (UBL 2.1) for you to hand to your Peppol access point; Foodcost sends nothing. The file is refused, with what to fix, when the seller or the customer lacks a Belgian VAT number or an address (street on the first line, postcode and town on the last), when a line has no VAT, or when the VAT per rate differs by a cent from the invoice. Company quotes can now be invoiced (deposit and rest) once the contact has a Belgian VAT number. The file was not yet checked with the official Peppol validation rules or an access point: try one invoice with yours before you rely on it (ADR 0035).

## Next: loyalty card in Google Wallet

- A guest can add their loyalty card to Google Wallet from their card page. The business sets it up under Loyalty (issuer ID, service account, logo, key); the key is stored sealed and never shown again. The card holds only the card code, never a name or points.

## Next: loyalty guests in the backup

- Backups can now hold the loyalty guests as a part of their own (Backups, parts: "Loyalty guests"), and so does a backup of everything. A restore brings back only guests that are gone here, with their points as they were; a guest who was erased here stays erased. A backup file made before an erase still holds that guest until you delete the file.

## Next: loyalty cards at the till and for guests

- A guest can join through a page the business prints as a QR, and keeps a card (a QR of a code) on their phone. Points are the only thing it is used for.
- Phone app, Account, Loyalty cards: scan or type a card, credit what the guest paid, give a reward, or sign a guest up with their yes.
- Back office, Loyalty: the program, the rewards and the join link. Guest data is still not in the backup file; the nightly copy of the whole database holds it.

## Next: labels from a label scale

- Back office, Stock, Barcode services: "Label scale" switches on reading the codes a label scale prints (an EAN-13 starting with 2 that holds the product and its weight in grams) and says how many digits the weight takes. Save the digits before the weight as a barcode on the product; scanning a label in the stock app's Movement then adds the weight on it, in the item's unit, and a lookup says how many grams. Only labels with the weight are read, not labels with the price; a scale connected live is not built (ADR 0041).

## Next: use the quoted prices

- Back office, Price requests: "Use these prices" puts the pack and price each supplier quoted (the cheapest mix, as in the comparison) on your price list. It first shows how many ingredients, recipes and dishes it would change and changes nothing until you press Use; you can undo it under Changes. A second press is refused unless you confirm. "Make draft orders" has the same guard, so two sets of orders are not made by accident. Migration 0096.

## Next: read a supplier's quote file

- Back office, Price requests: on a supplier's answer form, "Read a quote file" takes the supplier's quote (PDF, photo, CSV or Excel), fills in the pack and price of each line it can match to your list by name, and fills the delivery cost from a transport line. You check every line before you save; nothing is saved by reading, and no price on your price list changes. The file is kept under the supplier's papers. Lines the file does not have, and lines in the file you did not ask for, are listed. Only made-up files were tried so far: check what it reads from a real quote (ADR 0039).

## Next: answers and comparison for price requests

- Back office, Price requests: once a request is sent, type in what each supplier answered: its delivery cost, minimum order, the amount from which delivery is free, days to pay and how long its prices hold, and for each ingredient whether it is available, the pack size, the price of one pack, days to deliver and any alternative. The answers are set side by side with a price per kg, l or piece (only amounts of the same kind are compared), how far each is from your price list today, a total per supplier in whole packs with its delivery cost, the cheapest single supplier for everything and the cheapest mix. "Make draft orders" turns the cheapest mix into one draft order per supplier at the quoted pack and price, with the day the prices hold until in its note (needs Stock on and the right to set up stock); nothing is sent. No price on your price list changes. Migration 0095; the answers are in the backup. Not yet: links to the supplier statistics (price rise, reliability) and reading a supplier's file (ADR 0039).

## Next: price requests to suppliers

- Back office, Price requests (off until you switch it on under Apps; needs food costing): write one list of ingredients, tick the suppliers to ask (the ingredients' own suppliers are ticked for you) and get a clean page for each supplier in Dutch, French or English. Print it, copy its words or open a mail to the supplier's order address; each of the three marks that supplier as asked. Then note who answered, declined or did not answer, and close the request. A page names only its own supplier and shows none of your prices. Nothing is sent by the app, no order is made and no price changes. Migration 0093; the three tables are in the backup (inventory part). Not yet: typing in and comparing the answers, reading a supplier's file, "use these prices" (ADR 0039).
## Next: guest loyalty, the core

- A new optional part, Loyalty (Apps in the back office; on until switched off). So far only the core and one read route: a programme with points per euro, item or purchase or a stamp card, rewards, a consent log, guests with sealed details, a ledger without purchase content, an adjustment with a note, export and erase of one guest, and a scheduled look that closes cards idle for the months chosen (24 to start). Rights `loyalty read|write|redeem|adjust`. Migration 0094. Not yet: the guest's page, the screen to set it up, scanning at the till, wallets, the till link, promotions, the backup (ADR 0040).

## Next: invoices from an accepted quote

- Back office, Quotes: on a quote the customer accepted (private customers only for now), "Invoices" makes the deposit invoice, when a deposit was asked, and then the invoice for the rest, or one invoice for the whole price. Each is an ordinary invoice of the books (numbered, posted, on the list of what customers owe) with a line for each VAT rate of the quote. Needs Accounting on and the rights to write quotes and books. The books work VAT out from the net amount of each line, so the invoices can differ from the quote by a few cents; the screen says so. An invoice to a company has to be a Peppol file, which is not built yet. Migration 0092 (`quotes.deposit_sale_id`). Not yet: the Peppol file, asking suppliers for prices (ADR 0038).

## Next: turn an accepted quote into work

- Back office, Quotes: on a quote the customer accepted, "Turn into work" makes drafts for the kitchen by one press: a planned batch for each recipe its dishes use (on the day of the event), a parked kitchen order that waits for the event, and draft supplier orders for what the batches need, one per supplier. Nothing is sent or recorded as made or sold, and a second press makes nothing. Needs Stock on, and the rights to plan, order and write quotes. Migration 0091 (`quotes.work`). Not yet: invoices, asking suppliers for prices (ADR 0038).

## Next: a barcode knows its pack

- A product can have several barcodes, and each can now say which pack size it is on (the first pack or one of the other sizes) and which supplier's label it is. Open an ingredient to set them. Codes with nothing said behave as before.
- In the stock app, when you put a delivery in stock, each scan of a code that knows its pack adds one such pack (a 25 kg sack scanned twice is 50 kg). A code with no pack only picks the item, as before.
- New in the database: two optional columns on barcodes (migration 0090). They are in the backup file. Dishes get no barcodes.

## Next: quotes in the backup, on Home, and a push

- Quotes (contacts, quotes, lines, the versions that were sent and the answers) are now in the business backup, with the menu part. A restore brings back only what is gone, only into its own business; sent versions come back whole. The customer's address is not backed up: make a new one. On Home, a block "Quotes" says how many wait for an answer and how many accepted ones are not finished (counts only; arrangeable like the others). Whoever may send quotes gets a push when a customer answers from the page ("A customer accepted a quote."): nothing about the customer or money; a tick box under Notifications. Not yet: turning an accepted quote into work, invoices (ADR 0038).

## Next: the customer's page for a quote

- Back office, Quotes: your business details (name, address, VAT number, a line under the quote) are typed once and a copy goes into each version when it is sent. For a sent quote you can make the customer's address (a long private link, shown once, a new one ends the old, or remove it): the customer reads the sent version in Dutch, French or English, and says yes or no with a plain form (no script, no sign-in; at most 30 asks a minute from one address). It never shows a cost. A yes or no from the page is recorded like one typed by staff. Migration 0087 (`quote_links`, only a hash of the secret). Not yet: backup of quotes, Home block, push (ADR 0038).

## Next: quotes for customers

- Back office, Quotes (an optional part, off until switched on under Apps; needs food costing): make an offer for a group, event or catering from the menu's dishes and free lines, with the total worked out per VAT rate (private customers with VAT, businesses without), an optional deposit, a version kept each time it is sent, and the customer's answer recorded by hand. Food cost and margin show only with the cost right. A quote moves no stock and books nothing. New switches "quote read/write/send" (owner, admin, manager). Migration 0086 (`quotes`, `quote_lines`, `quote_versions`, `quote_answers`, `quote_contacts`). Not yet: the customer's own page, backup of quotes, invoices (ADR 0038).

## Next: merge duplicate ingredients

- Phone app, Prices, Look-alikes: next to each look-alike there is "Merge into ...". A look shows what would move (recipe lines, dish parts and add-ons, stock count places with their counts, barcodes, remembered invoice wordings, extra pack sizes, order lines); after a confirmation all of it names the kept ingredient and the other one is archived (its price history stays). It is one save, so it can be undone from the Undo bar or under Changes. Refused when both are counted at the same site, for supplies against food, and for made-recipe stock rows. Needs `price write` and `recipe write`. `POST /api/kitchen/ingredients/merge`; no migration, nothing new in the backup file (it holds the same tables).

## Next: a shelf order for each stock place

- Stock, counting: the items of a place can be put in the order you walk past them ("Set the shelf order of ..." on a stocktake), and counting follows that order from then on. Saved per place (migration 0084, `stock_levels.shelf_pos`); items not placed come after, as before. Anyone who counts stock may set it. It is a layout choice: no stock moves and it is not in the change history.

## Next: look-alike ingredient names

- Phone app, Prices, Look-alikes: lists ingredients whose names use the same words (case, accents, plurals, order and small words ignored), so a name written twice can be found and one archived. Ingredients already grouped together and supplies are left out. Nothing is merged or changed from there.

## Next: narrower pages on a desktop

- **Rows you can follow:** on a wide screen, lists and detail pages in the phone app (recipe lines, Prices, and so on) stop at 840 px instead of 1280 px, so a name and its price are not a screen apart. Phones are unchanged.

## Next: a recipe says which lines have no price

- **Missing prices are named:** a recipe marked "Price missing" now says how many lines lack a price in the list, and its page names each line and why (no price, units that don't match, no quantity), instead of only saying that some lines are marked in a closed list.

## Next: an ingredient has its own yield

- **Yield on the ingredient:** an ingredient can say how much of what you buy is left to use after peeling or trimming ("Usual yield, %", for example 80 for carrots). A recipe line that has no yield of its own now takes it, so the trim loss is typed once and not in every recipe; a line's own yield still wins. The same rule is used for the cost of a recipe and for what is taken from stock. The recipe page says "(from the ingredient)" beside such a line, and the recipe editor says so under an empty yield. Nothing changes for an ingredient without a yield. New migration 0082.

## Next: where an ingredient is used

- **Used in:** the ingredient's page now lists every route from it to what you sell, one whole route per line, for example `Cilantro → Chipotle dip → Snacks - nachos`. Each name opens that recipe or dish. A recipe no dish uses yet is a row of its own. Five rows show at first, the rest sit behind "N more". Cooks see the recipes; dishes show for whoever may read the menu. No prices anywhere in it.

## Next: buttons in a row sit level

- **Cancel no longer sits lower than the button beside it** (Import an invoice, recipe and ingredient forms, Admin, Stock). This was fixed on 18 December (PR 272 and 273); a test now reads every style sheet and fails if a button gets a margin because of the one before it, and a browser test checks the real pages at desk width.

## Next: the timesheets authority is enforced

- **Approving hours stays in your team:** when someone has people reporting to them, they can approve the worked hours only of those they hold the "timesheets" authority over (a main manager holds it; an extra manager only when it is ticked), at any level below them. Anyone else's week is refused with a plain sentence and goes to someone with wider rights: an owner or admin, or a person with nobody reporting to them, is not narrowed. Reading timesheets and every other action are unchanged.

## Next: mail an order to the supplier

- **Email the order:** a supplier can have an email address for orders (the rep or the order desk, on the supplier's page). A draft order for that supplier then has a button "Email to <address>" on the stock app's order screen, where the server has a mail host. The order goes to that saved address only, never to one typed with the order, with the lines, the supplier's article numbers, your note and no prices; it is marked as sent by email and cannot be sent twice. Sharing, printing and downloading work as before. New migration 0081.

## Next: a stock list built for a desk

- **Everything in stock, at a glance:** the stock app's list opens with a line saying how many items there are, what they are worth (for whoever sees prices) and how many are to order, with two choices to show all or only what is to order. Each item also says how much to keep and what to order up to. At a desk, "/" goes to the search box, J and K move down and up the list and Enter opens an item; nothing changes while you are typing.

## Next: tasks that come back by themselves

- Shift planning, Tasks, Repeating tasks: opening, closing and cleaning lists can repeat every day, on chosen weekdays or on one day of the month, from and until the days you give. A timer makes the day's task (today and tomorrow, for the site's own day) and never twice; a day that has passed is never made late, and an archived task makes nothing. Rules are not part of the backup file.

## Next: make up to par

- Stock, Plans to make: a recipe kept ready-made that has an "order up to" amount and is below its minimum (or below par when no minimum is set) is listed under "Below par", with the whole servings that bring it back. One tap makes those plans for today. What open plans will already make counts as on the shelf, so a second tap makes none. Nothing moves stock.

## Next: find and go

- Phone app: Ctrl K (⌘ K on a Mac) opens a box that finds a recipe, an ingredient or a tab by a few letters, with or without accents, and opens it. The lists are asked for when the box first opens.

## Next: announcements and reports by team

- **Announcements to a team:** whoever writes the roster and has people reporting to them can tell their own team (everyone under them, at any level) instead of everyone. Only that team reads it on My shifts and gets the phone notification, and it says "For a team". Someone who plans for everyone chooses between the two; anyone else may only tell their team and take away their own. Announcements stay one way: nobody answers, and nobody is counted as having read one. Older announcements are still for everyone. New migration 0078.
- **Reports by team:** the attendance figures and the hours file can be cut to your team ("Only my team"), and the Labour card on the roster adds a line for your team's planned week. The team line never shows the site's limits or sales share, and a total over too few paid people still shows no money without the right to read wages.

## Next: timesheets by team

- **Timesheets, My team first:** a manager with people reporting to them sees those people's weeks at the top of the Timesheets list, and a button "Only my team" leaves the others out. Nothing else changes: whoever may approve hours still sees everyone.

## Next: how the till screen looks

- **Till, back office:** under Till, "How the till screen looks" sets, per site, whether Training mode shows as a red band around the screen or a light red background, which of three layouts the till uses, and the order of its working tabs (Order, Tables, Tickets). Managers change it; the till reads it when it syncs. The till contract is 0.6.0: settings carry `trainingDisplay` and `layout`, and each person on the staff list says whether they are a manager (whoever may change devices), so the till can keep its Training switch, Kas and Reports for them. Nothing here changes what the till registers.

## Next: invitation emails

- **Did the email go out?** The Team screen now says, for each invitation, whether its email was sent, failed (with the reason) or could not be tried because the server has no mail host. A failed email can be sent again with one tap; the link works either way.
- **Dutch and French invitation emails:** when you invite someone you can pick the language of the email (English, Dutch or French); it starts as your own language.

## Next: managers set their own team, and plan for it

- **Roles:** a new right, "Set who reports to whom in their own team" (owners, admins and managers have it; also a small role "Can arrange their team"). Someone who has it can name the managers of people in their own team, not of themselves or of others.
- **Plans at:** a role can plan for "My team", the people who report to its holder (through every level, by the manager links that carry planning), whatever their positions.

## Next: furniture, equipment and tables from photos

- **Draft from photos:** the draft also lists the furniture and equipment it sees (on the kitchen plan: fridges, ovens, worktops and so on) and the tables with their seats (on the front-of-house plan). A tick box, on to start, adds them to the plan; nothing already there is moved, renamed or removed. New tables are named T1, T2 and so on, for you to rename.

## Next: asks go to the manager first

- **Managers:** when someone asks for days off, an open shift or a swap, the phone notice goes to their manager first (the main manager, or an extra manager who has that authority). If none of their managers may answer, everyone who may answer is told, as before. Anyone with reach can still answer.

## Earlier: draw a room from photos

- **Draft from photos:** on the kitchen plan and on the front-of-house plan, "Draw from photos" takes 3 to 12 photos of the room and draws its walls, doors and windows as a draft, in any shape (L-shapes, angled walls). Measure one wall and type its length to set the size, then keep the draft or throw it away; nothing is on the plan before you keep it, and Undo takes it back. The photos are sent to Anthropic with your business's own key from the invoice reader settings, and are not kept.
- **Kitchen plan:** walls can be added, pulled by their corner points, and removed; windows are a new kind of furniture; a door or window put down near a wall settles on it and lies along it.

## Next: managers of people, seen in Shifty

- **Managers:** on a person's page (owners and admins) you choose their main manager and any other managers, each with what they decide: shifts, time off, swaps and shift asks, or timesheets. People shows a "Who reports to whom" chart, My shifts shows your own managers and team, and the roster can be filtered to "My team". Nothing yet changes who is asked or who may answer; that comes next.

## Next: managers of people (base)

- **Managers:** the data and rules for a manager of a person are in: one main manager, extra managers who decide only what they are given (shifts, time off, swaps, timesheets), no loops, and the people of an archived manager move up to that manager's own manager. No screen yet; it comes next.

## Next: fixes from the browser test

- **Kitchen stations:** one tap adds the usual stations (Hot kitchen, Grill, Cold kitchen, Pastry, Bar) to a site, in your language; names it already has are skipped, and each can be renamed or removed.
- **Brand colour:** six digits work without the `#` now, and the hint says so.
- **Shifty:** the tab bar stays at the bottom of a short page (People with an empty list).
- **Buttons and links in a row of actions** are spaced by the row itself, so a link and a button always sit level, on a phone and at a desk.
- **Clock-in kiosk:** a PIN that is too easy to guess is refused when it is typed the first time, not after typing it twice.
- **Person page (Shifty):** "No PIN yet" gives way at once when a one-time PIN is given or a PIN is cleared.
- **Picture menus:** a new box lands in free space (a price to the right of its dish's name, other boxes under the lowest one) instead of on top of the others.

## Next: floor plan furniture and zone outlines

- **Furniture (back office, Floor plan):** benches, bars, counters, sofas, plants, doors, stairs and cupboards from a fixed list. A piece is dragged or moved with the arrow keys, resized in percent of its normal size (the proportions stay, it is never reshaped) and turned in degrees. Furniture only shows on the plan and is never bookable.
- **Zone outlines and picking tables:** a zone can have an outline with corners you drag, add and remove; it shades the zone on the plan. Which tables belong to a zone is set by ticking them in a list ("Outline and tables"), and "Tick the tables inside the outline" ticks those whose middle lies inside it. A zone with no outline works as before. New migration 0073 (`floor_zones.area`, table `floor_items`); both are in every backup file.

## Next: floor plan shapes

- **Reshape tables and draw walls (back office, Floor plan):** a square or rectangular table can be reshaped by its corners: "Reshape by its corners" shows a handle on each corner to drag (or select and use the arrow keys), "Add a corner" puts a new one halfway after the selected one, and "Back to a plain shape" undoes it. A round table is resized by width and height, so it can become an oval (the three size names are gone). Moving or resizing a reshaped table takes its corners along. Walls and divisions are lines through two or more points with a thickness; they only show on the plan and are never bookable. New migration 0072 (`floor_tables.points`, table `floor_walls`); walls and corners are in every backup file.

## Next: edit the words in the app

- **Back office, Texts:** every text of every app in one list, in English beside Dutch or French, with filters for missing and changed texts and a search. A change shows in the apps for everyone in the business the next time they open. "Download as JSON" or CSV exports the changes, and `scripts/apply-texts.mjs` writes them into the locale files.

## Next: floor plan

- **Floor plan (back office, Floor plan):** zones (a terrace, a bar, the main room) and tables with their seats, per site, drawn on a plan. Drag a table to move it, or select it and use the arrow keys (10 at a time, 50 with Shift); a form changes the name, seats, smallest party, zone, shape, size and whether the table may be joined to others. It is the foundation under reservations, which come next, and under table service on the till later. A new switch under Apps ("Floor plan and reservations", on until you switch it off) hides it and closes its routes; what was written stays. New rights `floor read` (front of house, kitchen staff, viewers, managers, owners, admins) and `floor write` (owners, admins, managers), and a small preset "edit_floor_plan". Zones and tables are in every backup file and come back by site and name.

## Next: parked orders for any day

- **Parked orders:** an order can be saved for any day within a year, not only the next 24 hours. The phone form has a "Wanted on" date next to the time, and the saved list says the day when it is not today. Kitchen and prep displays list only parked orders wanted within the next day, so a booking for next week does not crowd "Coming up".

## Next: Dutch review, and words for quantity, stock and site

- **Quantity and amount (all languages):** a text about a quantity says "quantity" ("hoeveelheid", "quantité"); "amount" is only for money. 20 screen texts and 7 server sentences changed, and the CSV of the stock waste and stock numbers reports has a "Quantity" column where it said "Amount".
- **Dutch:** "stock" instead of "voorraad" and "site" instead of "vestiging" everywhere (screens, server messages, mail and push, built-in names, compounds such as "stocktelling" and "sitenummer").
- **Dutch review:** the corrections from the first review round (barcodes, API tokens, asks, account and others) are in, with the English texts that were reworded in the same round.

## Next: less extra wait

- **Kitchen display:** when telling front of house about a dish with extra wait, the cook can now take 1, 2 or 5 minutes off (as far as is left), besides clearing it all. Dutch and French texts included.

## Next: Dutch wording fix

- **Dutch:** three texts said "bedrag" (money) where a quantity is meant (the amount of a made, wasted or received item, an add-on, and a part of a dish); they say "hoeveelheid" now.

## Next: built-in names in Dutch and French

- **Dutch and French:** the 14 allergens, the waste reasons and the two starting departments of tasks are shown in the person's language. What is stored and sent stays English, and a name a business typed or changed is shown as it is. The English allergen wording still waits for review before the allergen display is switched on; nothing is switched on here.

## Next: language of a screen, and language choice in Shifty and the back office

- **Screens:** each TV, kitchen display or kiosk can be given its language in the back office (Screens); it opens again once in that language. Left on "the language of the screen's own browser", nothing changes.
- **Language choice:** Shifty (My shifts) and the back office (overview) now offer the language choice that the phone app has under You.

## Next: French messages from the server, and French mail and notifications

- **French:** the sentences the server sends to a screen (919) and the roster mail and notifications now have French texts, sent in the language each person chose. Drafted for review by native speakers.

## Next: French for Shifty and the back office

- **French:** Shifty (roster, clock, people, checks) and the back office (team, roles, backups, screens, books, till) have French texts, drafted for review by native speakers.

## Next: French for the Stock app

- **French:** the Stock app (counting, orders, plans, numbers) has French texts, drafted for review by native speakers.

## Next: French for the phone app

- **French:** the phone app (recipes, prices, menu, stock, account, sign-in and the rest) has French texts, drafted for review by native speakers.

## Next: French begins

- **French:** the shared words, the arranging of Home and the store screens (TVs and kiosks) have French texts, drafted for review by native speakers. The other apps follow.

## Next: Dutch for the back office

- **Dutch:** the back office (team, roles, backups, books, screens, menus, server settings and the rest) has Dutch texts, drafted for review by native speakers. The server messages, Shifty, the phone app and the other apps already have theirs.

## Next: Dutch for Shifty

- **Dutch:** Shifty (roster, My shifts, clock, checks, tasks, papers) has Dutch texts, drafted for review by native speakers.

## Next: Dutch screens for the phone app, Stock and the store screens

- **Dutch:** the phone app, the Stock app, the store screens (TVs and kiosks) and the shared words now have Dutch texts, drafted for review by native speakers. Pick Dutch under You, Language. Shifty and the back office follow.

## Next: a greeting on the Stock app's Home

- **Stock app:** Home opens with a small greeting by first name and the time of day, as the phone app's Home does.

## Next: roster checks in Dutch

- **Shifty:** the sentences of the roster checks (rest, breaks, students, extras, minors, Dimona) now come with their values, so a screen in Dutch shows them in Dutch. English wording is unchanged.
- **Dutch:** every server message that was still English is now translated (books, roster checks).

## Next: roster mail in your own language

- **Mail:** roster mails (new, changed or removed shifts, days off, swaps) are written in the language the person chose under You, Language, as the push notifications already are. A person who chose nothing gets English.

## Next: mail settings, self-signed certificate and test before saving

- **Self-signed certificate:** a new choice under Server settings, Mail ("Accept a self-signed mail certificate", `SMTP_SELF_SIGNED`), off to start. On, a mail host with a certificate it signed itself, or from an authority this server does not know, is accepted; the connection stays encrypted but the host is no longer proven to be the one meant, and the screen says so. A refused certificate now points to this choice.
- **Test before saving:** the connection test and the test mail on Server settings now try what is typed on the screen, saved or not, and save nothing. They still ask for your password first.

## Next: two safety gaps closed

- **Updates:** when the sign-in library has its own tables to change (new table or column) and accounts exist, a copy of the SQLite database is kept first, as the app's own update steps already did (`foodcost-before-upgrade-*.db`); a copy that can't be written stops the start unless `UPGRADE_WITHOUT_COPY=1`.
- **Restore:** "Replace everything" no longer removes a recipe that has a production plan here (the plan would have gone with it, outside the change history). The recipe stays and the result says so.

## Next: plans to make in the Stock app

- **Stock app:** a new screen, Plans to make (from Stock home), lists the open batches planned for the chosen site. Plan a batch (recipe, servings, day), change its servings or day, book it as made or only close it, or drop it. Giving a plan to a person, sharing it with other sites and sending it on stay in the phone app.

## Next: the invoice as a document

- **Sales:** each sales invoice or credit note can be shown as a page (Books, Sales, Show invoice): your business details, the customer, the lines, VAT per rate, the total, what is received and what is still open, and where to pay. Print it or save it as a PDF from the print window.
- **Your details:** name, address, VAT number, bank account, email, phone and a bottom line are typed once on that page and kept for every invoice. They are in the books part of the business backup.
- **Not yet:** quantity and unit price per line, a structured payment message, and sending the invoice by mail.

## Next: the books in the business backup

- **Backups:** the books are now a part of the business backup (Books, beside Inventory, Stock, Recipes, Menu, Production, Shifts and Tasks). A backup of everything holds them, and one can be made of the books alone.
- **Restore:** the books come back only into the business they came from and only while its books are still empty (the starting chart is replaced). Posted entries come back posted, with their numbers. When the books already hold entries, the restore leaves them alone and says so; the nightly copy of the server keeps earlier states.
- **Not in the file:** suppliers' VAT numbers, addresses and bank accounts (Books, Suppliers). They stay in the nightly copy of the server.

## Next: the Stock app counts, moves and orders for the site you choose

- A business with more than one site now sees a Site choice on the Stock app's Home, Items and Movement screens, next to the one Orders already had. The choice is kept on the phone and shared by all of them.
- Home shows that site's stock and low items and starts a stocktake for it. Items and the Received, Moved and Thrown away screens work on its places. A stocktake of a second site opens with that site's places and items, also without signal.
- A business with one site sees no change.

## Next: wages against sales, on the roster

- **Shifty, roster:** an owner or admin can type what a site sold in the week. The line above the week then says what planned wages are as a share of sales, and, once the timesheets of the week are approved, the same for the hours really worked. Nothing is shown for worked wages until a timesheet is approved, and no amount appears where it would give away one person's wage.
- **Sales from our own till** are used when nothing was typed for the week (refunds taken off, VAT included).
- **Back office overview:** a card "Wages and sales" says what share of last week's sales went on wages.
- **CSV:** twelve weeks, site by site, from the roster's labour block.
- No database change; the sales figure is a business setting and travels in the backup with shift planning. Sales from our own till will replace the typed figure later.

## Next: Accounting, figures across the parts (phase 8)

- **Back office, Books, Figures:** per month from the books: income, food and drink bought (with the change in stock) and staff costs, each as a share of income, and the result. With the till on, a second list sets what the till closed against the takings you booked, per month, and names the days with till sales and no takings entry yet.
- Reads only; nothing is booked. Food cost here is what the books say was bought, not the recipe cost (that stays under food costing). Staff cost is what is booked on 62x, so it follows the wage journal you import, not the roster estimate. No database change.

## Next: Accounting, year end (phase 7)

- **Back office, Books, Year end:** a check before you close a financial year: drafts still standing and earlier years still open stop it; bank lines not booked, bills and invoices not fully paid and VAT booked in months with no recorded filing are shown for a look. The income, the costs and the result of the year are listed.
- **Close this year** (owners; the password is asked again): posts one opening entry in the next year (made if it is not there) with the balances of the balance sheet accounts and the result on 140 (profit) or 141 (loss), then closes the year. Nothing is deleted or zeroed in the closed year, and a closed year cannot be reopened.
- Limits: how the result is shared out, the annual accounts for the National Bank and the corporate tax stay with your accountant. No depreciation or accrual entries are made for you. No database change.

## Next: Accounting, wages (phase 6)

- **Back office, Books, Wages:** read the accounting file (wage journal) of your social secretariat. Foodcost works out no wages: it saves the file as one draft entry in Miscellaneous (wages, employer's social security, withholding tax, social security and net wages payable, as the file says), which you look at under Entries and post. The same file is refused a second time; a file that does not balance or names an account the books lack is refused with the reason.
- Limits: no real secretariat file was available, so the column names (Account, Debit, Credit or one signed Amount, optional Date) are a guess and a file in another layout is refused. Six-digit account numbers such as 620000 are matched to the three-digit account only when the rest is zeros. Payment of the net wages is booked from the bank lines as usual.
- No database change.

## Next: Accounting, VAT return (phase 5)

- **Back office, Books, VAT:** pick a quarter or a month and see the VAT return worked out from the posted entries: sales by rate (grids 00 to 03), VAT due (54), VAT you may deduct (59), credit notes (49, 63, 64, 85), purchases (81 to 83) and the result (71 to pay, 72 to get back). A check compares the VAT on sales with what the rates give.
- Download a file for Intervat and upload it yourself; Foodcost never talks to Intervat. Then record that you filed it: one entry on the last day of the period settles the VAT accounts, and the period is closed to a second filing.
- Limits: the file layout was built from vendor descriptions, not the official schema, and has not been tried at Intervat; grids 44 to 48, 55 to 57, 61, 62, 86 to 88 and 91 are not worked out, so type those by hand in Intervat. Sales under code X are in no grid.
- Database change: migration 0069 (one new table). Not in the backup file yet.

## Next: weekly limits on the roster

- **Shifty, roster:** an owner or admin can set limits for a site's week: hours for the site, an amount, hours per position and hours per kind of contract (fixed, student, flexi-job, extra), all together. The line above the week shows what is planned against each limit and marks the ones that are over. Limits only warn: nothing is blocked and no publish is held back. Each position and contract limit counts the shifts at the site shown.
- No database change; the limits are a business setting and travel in the backup with shift planning.

## Next: Accounting, bank and cash (phase 4)

- **Back office, Books, Bank:** read the statement file from your bank (CODA, CAMT.053 or a CSV export). Each line waits until you book it. Foodcost suggests the bill or invoice a line belongs to, or an account for bank charges and card payouts, and never books by itself. A line you read twice is not added twice.
- **Back office, Books, Cash:** the cash with a running balance, moves to and from the bank and small expenses, and a count that books a shortage or surplus.
- Database change: migration 0068 (two new tables). Not in the backup file yet. Bank files were checked against hand-made samples only.

## Next: a stored Open Food Facts copy, off until an owner switches it on

- New server setting on Server settings in the back office: "Open Food Facts on this server". When it is on, the server downloads the Open Food Facts product file about two minutes after a restart and keeps a copy of the Belgian and French products (some hundreds of MB on disk; the download itself is about 8 GB). It is built again once a month; a failed try leaves the old copy in use and shows why on the same screen.
- Barcode lookups, nutrition guesses by barcode and allergen suggestions read the copy first, so they work without internet. A code that is not in the copy is still asked from the live service. Allergen lists from it stay suggestions: nothing is saved as "contains none".
- Off by default, used from the next restart. The copy is shared by all businesses on the server and is not part of any backup. Product data: Open Food Facts contributors, Open Database Licence.

## Next: the till gets the establishment unit number from the site

- The Sites screen's "Establishment unit number" now also goes to the own till as ten digits (till contract 0.4.0), however it was typed. A number that is not ten digits is left out and the till asks for it to be filled in.

## Next: Accounting, sales and customers (phase 3), and two screens of phase 2

- **Back office, Books, Takings:** type a day's takings by VAT rate and by how they were paid (cash, card, vouchers); both must add up to the same amount. With the till on, one button fills the figures in from what the till closed that day, for you to check and book. A day is booked once; take its entry back to book it again.
- **Back office, Books, Sales:** keep customers, issue numbered invoices and credit notes to them (numbers run without gaps per year, as `2027/0001`), mark them received, and see what customers owe by how late it is. Nothing is sent to the customer yet: send the invoice yourself.
- **Back office, Books, Suppliers and Bills:** the screens for a supplier's VAT number, address and bank account, and for the payment file (tick open invoices, type your own account, download the file for your bank; asks your password again).
- Database change: migration 0067 (three new tables). Not in the backup file yet.

## Next: what a week costs in wages, on the roster

- Owners and admins see, above the week on the roster, the hours planned and about what they cost in wages: the gross hourly wage of each contract times the paid hours, plus a mark-up per kind of contract that the business types itself (empty to start; the app suggests none). It is an estimate, never called payroll.
- A new switch, "See what a week of shifts costs in wages", lets an owner give this to a manager or another role. Open shifts count in hours only, people with no wage written are counted and named as a reason the amount is low, and someone without access to contracts gets no amount for a total over fewer than three paid people.
- The mark-ups are saved with the business's settings and are in backups of the shifts part. No wage is ever sent to a browser, only totals.

## Next: Accounting, purchases and payables (phase 2)

- **Back office, Books, Bills:** type in a supplier's invoice or credit note and it is booked at once (costs, VAT to recover, what is owed to the supplier), see what is owed per supplier, and mark a bill paid, which writes the bank entry. The same supplier and number is refused a second time. A bill is due after the supplier's payment days (30 days when none is set).
- **Supplier details and a payment file:** a supplier's VAT number, address and bank account can be saved (the bank account is kept sealed and checked), and a SEPA payment file can be made for open bills (asks for your password again). The file pays nothing by itself: you upload it to your bank. These are in the server for now; their screens come later.
- **With food costing on**, a bill can start from an imported invoice (supplier, number, date and amount are filled in); with it off, you type the bill.
- Database change: migration 0066 (three new tables). Not in the backup file yet.

## Next: Accounting, the books (phase 1)

- **Back office, Apps:** a new switch "Accounting (the books)", off until an owner or admin switches it on. Off hides the Books section and closes its routes; what was written stays.
- **Back office, Books:** set up the books (a starting chart of accounts for a restaurant, five journals and the first financial year), write entries as drafts, post them, take a posted entry back with a reversal, add accounts, read the trial balance and download the year as CSV for the accountant. A posted entry is never changed, and numbers have no gaps. The account numbers are a starting point: have the accountant confirm them.
- **Rights:** `books.read`, `books.write` and `books.close` (owners and admins; the small preset `keep_books` gives read and write). Closing a year asks for the password again.
- **Not yet:** the books are not in the business backup file (the nightly copy of the whole database holds them), and nothing links purchases, sales or the bank to them yet.
- Database change: migration 0065 (five new tables).

## Next: the hourly wage is kept out of backups and the change history

- Backup files no longer hold the hourly wage of a contract, and a restore never writes one: a contract that comes back after a restore has no wage until someone types it again, and the wage of a contract that is still here is left as it is.
- The change history keeps no wage either. Changing only the wage leaves no line, and Undo of a contract change or removal never brings a wage back.
- Change lines about contracts that were written before this and still held a wage are removed on the next hourly clean-up. Older backup files that hold wages are still read; the wages in them are ignored.

## Next: Stock, Store screens and the Till can be switched off

- **Back office, Apps:** three new switches. "Stock" (an add-on of food costing), "Till" (an add-on of food costing) and "Store screens". All three start on, so nothing changes until an owner or admin switches one off.
- **Off closes the part for everyone.** Its screens' routes answer "switched off" whoever asks. Nothing is deleted: stock, counts, paired screens and an enrolled till stay, and come back when the part is switched on again. A paired screen and a till stay paired while off.
- With Stock off, recipes, prices, the menu and the kitchen's orders go on as before, and what is sold is still written down. The Stock app at /inventory/ is part of Stock and goes off with it.
- Menus on screens need both food costing and Store screens.
- **Every screen follows the switches.** With Stock off the Stock tab is gone and "Orders" takes its place for whoever books or reads the kitchen's orders; recipes no longer offer "made" or a planned batch, an invoice no longer offers "into stock", Home shows nothing about stock, and nobody gets "an order is due". With Store screens off the back office leaves out Screens, Kitchen stations and Menus on screens, and each paired screen says it is switched off and starts again by itself. With the Till off the Till page is gone.
- Back office, Roles: the switches of a part that is off are not shown. A role keeps them, and they show again when the part is on.
- Database change: none.

## Next: announcements to staff

- Shift planning: someone who plans for everyone can tell all staff something (Roster, Announcements): a new house rule, a staff meal, a closed day. It shows at the top of My shifts until its last day (7 days when none is chosen) or until it is taken away. People with notifications on get one on their phone that says there is an announcement, never its words, and can switch that kind off. It is one way: nobody can answer, and nobody is counted as having read it. The words can't be changed afterwards; take it away and write a new one.
- Announcements are not in the backup file: they are news of the day.

## Next: the back office overview says how things stand

- Back office, Overview: each card now says how its part stands: how many people and open invitations, how many screens and whether one is not paired or has not been seen for an hour, whether the backups need looking at, whether two-step sign-in is asked at the door, whether notifications are on, and which apps the business uses. What needs a look (a failed or overdue backup, a screen that is not paired or silent) is listed first. Each line comes from that screen's own route, so nobody sees more than the screen would show them.

## Next: the whole window on a monitor

- Owners, admins and managers (whoever may open the back office): on a screen of 1100 px or wider the food costing app and shift planning take the whole window. The tabs stand at the left, lists use the width, forms stay a column that reads well, and buttons are as wide as their words. The week roster uses every pixel. Phones, tablets and staff see no change.
- Back office: the page is no longer capped at 1120 px; lists and cards use the window, forms keep a readable width.

## Next: one main button per screen

- Every app: a screen has one filled button, its main action. On the lists of recipes, dishes, suppliers, people, sites and tasks that button (Add a recipe, Add a dish, Give a task and so on) is now in the bar under the title, which stays at the top while the list scrolls; it was under the list before.
- Recipes: × 0.5, × 2 and × 3 are small chips under "Servings I need", and the one in use is marked. On a recipe's page "Prepped" is the main button for someone who counts stock, "Edit recipe" for someone who does not.
- Shift planning, clock corrections and Roles: the buttons that are not the screen's main action are outlined.

## Next: a colour per position on the roster

- Shift planning: every position has a colour, one of ten that read in every look. Positions get one by themselves; an owner or manager can choose another on the position's form. On the roster a shift has an edge in its position's colour, and the position's name is still written.
- Shift planning, roster: a shift staff have not been told about has a dashed edge. The words "Not published" are no longer on every such shift (a screen reader still gets them); the line above the roster and the Publish button say what waits.

## Next: small fixes from the design review

- Store screens (kitchen display, prep display, clock kiosk, pictures): text is now in the same font as the other apps. It was shown in the browser's serif by mistake.
- Shift planning, roster: Earlier, This week, Later, Publish and the result of the checks are in a bar that stays at the top while the roster scrolls. A shift that a check stops from being published says "Stopped by a check" on the roster itself.
- Shift planning: the first tab is called "Home" (an install that only plans shifts keeps its own name there).
- Words: "two-step sign-in" everywhere, no longer "2FA" in some places. The stock list says "keep 3 kg" as the stock app does.
- The links to an ingredient in "Ingredients with gaps" and to "Lookup settings" are as tall as the other things to tap.

## Next: serving instructions on a dish, a folded ingredient list and shorter prep buttons

- Menu: a dish can say how it is served, in words and in up to 12 pictures (the dish form, "How it is served"). They are for the people who plate it and are shown on the dish's page to everyone who may read dishes; guests never see them, and menu screens are unchanged. They are in the business backup.
- Kitchen display: on an order, a dish that says how it is served can be tapped to see the words and pictures under the order, and tapped again (or "Close") to put them away. They are never on the order by themselves, and the display fetches them only at the tap.
- Recipes and dishes: the list of ingredients (or of a dish's parts) is now folded until it is tapped. Folded, it is highlighted and says "Information is missing" while an ingredient has unchecked allergens or lacks nutrition information; opened, each such line carries one mark for allergens and one for nutrition. Someone who chose not to see nutrition gets no nutrition mark. The worded list "Ingredients with gaps" is folded too.
- Recipes and dishes: while none of the ingredients has been checked for allergens, the page says so in one line with a button "Check them now", which opens the list of ingredients to check. Once some are checked, the list "Ingredients with gaps" is there as before.
- Recipes: the button "Record as prepped" is now "Prepped", "Plan to make this" is "Plan prep" and "Delete this recipe" is "Delete recipe".

## Next: kept supplier papers are in the business backup

- Backups: the papers kept for a supplier (delivery notes, contracts, price lists, credit notes) are now in the business backup file, as part of Inventory, and come back with a restore when they are gone. A restore reads each file's type from its bytes again and keeps the limits of 12 MB per paper and 500 per supplier.
- Papers only come back into the business they came from and for a supplier that is still there. A restore that replaces everything keeps a supplier that holds papers.
- Backup files grow with the papers: a backup of everything, which the nightly one always is, holds them all.

## Next: a food cost bar on each dish in the Menu list

- Menu: each dish now shows its food cost as a small bar under the figure, with the target marked by a line, green within the target and red past it. While a part of the dish has no cost yet the bar stays plain, because the percentage is then too low to call good.
- Cooks and others who may not see costs get no bar and no figure, as before.

## Next: a restore when the saved backup passphrase can't be opened

- Back office, Backups: when the saved passphrase can't be opened on this server (the seal key was lost or changed), a restore no longer stops at the safety copy. The restore screen asks for a passphrase, encrypts the safety copy with it and restores. The passphrase is not saved, so keep it: the safety copy opens only with it.
- Nightly backups stay stopped in that state until the passphrase is set again under Encryption, as before. A backup is still never written unencrypted for a business that chose encryption.

## Next: wording of "Messages from the kitchen"

- Back office, Kitchen stations, "Messages from the kitchen": the explanation now ends "If they don't confirm in this many minutes, everyone who books orders gets it." (the word "confirm" was missing), and points at the minutes field right under it.
- Database change: none.

## Next: notifications for the food costing side (web push, phase 4)

- **The phone app can show notifications too.** Last tab, "Notifications": switch them on for this phone, send a test, and tick what you want to hear about. It has a service worker of its own that only shows notifications (no files kept, so it can never serve an old app). On an iPhone the app must be on the Home Screen first. A phone with notifications on in both apps gets each message once per app that registered it, so one app per phone is enough.
- **A nightly backup failed.** Owners and admins are told after the last try has failed ("Backup failed"), and when the backup was made but a copy did not reach its place ("Backup copy failed"). The words never name the place or the reason: the back office, Backups, says that.
- **An order has to go out today.** Whoever sets stock up is told, for each supplier whose order deadline is today and for whom a draft order waits or something runs low: two hours before the deadline, or from eight in the morning when the deadline is the end of the day. It names the delivery day, never the supplier or what is in the order.
- **Allergens to check.** After the scheduled look at the food databases marks ingredients for a second look at their allergens, whoever may confirm allergens is told how many (only while the allergen display is on).
- Three more tick boxes ("A nightly backup that failed", "An order that has to go out today", "Ingredients whose allergens need a second look"), shown only to people who get that kind. All start on, phone only.
- Database change: none.

## Next: reminders that follow the clock (web push, phase 3)

- **A reminder before your shift.** Shift planning app, My shifts, under "Notifications on this phone": "Remind me before a shift starts", with no reminder (the standard), 30 minutes, 1 hour or 2 hours before. The notification says how long until the shift starts, not the hour or the place.
- **Someone has not clocked in.** Whoever may correct the clock gets a notification once a person is later than the late limit of the day board (5 minutes unless the business changed it): the first name and the day. Someone whose role only covers some sites hears about those sites only. Nothing for a person marked absent, nothing about yourself, and nothing at all in a business where nobody has clocked in for two weeks.
- **A late task.** A task nobody began (no step ticked) gives a notification in two cases: its planned start has passed ("not started"), or it has to be started now to be finished before the person's shift ends: the time the task takes plus a margin no longer fits before the end of the shift. The margin is 15 minutes, and a business changes it in the back office, Notifications, "Late tasks" (0 to 240). The person and whoever plans them are told, once each. A task without a shift that day only has the first case.
- **The answer to a request for an open shift.** A person who asked for an open shift and did not get it is told. Getting it is a change to the roster, so that comes with the publish, as before.
- Two more tick boxes on My shifts: "A task that was not started in time" (while the business uses tasks) and "Someone who has not clocked in" (only for someone who may correct the clock). Both start on.
- The server looks once a minute. A notification is only sent while it is still news (half an hour): after the server was down, yesterday's reminders are not sent.
- There are no quiet hours, as decided: a reminder for a 06:00 shift comes at the time the person picked.
- Database change: none.

## Next: the proxies in front of the server can be set in the app

- Back office, Server settings: "Reverse proxies in front" can now be changed there (password again, used from the next restart), so setting up a proxy no longer needs the `.env` file. Type IP addresses or ranges with commas between, such as 172.18.0.0/16.
- A value that is not an address or range is refused, and so is a range that covers nearly every address, because then anyone could pretend to come from any address.

## Next: the server starts without mail settings

- A mail host without a sender address (or any other mail setting that is wrong) no longer stops the server from starting. Mail stays off, the log says why in one line, and the back office, Server settings, shows the same reason under "Mail status".
- Mail can be set up there: fill in the mail host, the sender address and, when the host asks for one, the user name and password, save and restart. Nothing about mail needs to be in `.env`.

## Next: wages, bank account and home address on people

- A contract can now carry a gross hourly wage, and a person a bank account (IBAN) and a home address, for the pay slip. Only owners and admins see them. The IBAN and address are kept encrypted and need the server's seal key; every time they are shown is written to the security log.
- Nothing is paid or exported with them: no list, notice or file carries a wage, IBAN or address.

## Next: order deadlines you are reminded of, and what switching supplier would save

- Prices, Vendors, a supplier: the order deadline is now two numbers, how many days before delivery the order must be in (0 is the delivery day itself) and until what time. A deadline typed in words before stays visible until the numbers are filled in.
- With those numbers the app works out the next deadline from the supplier's delivery days. Home says "Order from Metro before 14:00 today" from a day before the deadline, while a draft order for that supplier waits or something of theirs runs low. A draft order says by when to send it and for which delivery day.
- Prices, Compare suppliers: each product now says what buying all of it at the cheapest supplier would save in a year, going by what you bought in the last 12 months (from your imported invoices) at today's prices, with a total above the list. The download has the two figures too. A product no invoice names gets no figure.

## Next: more fonts for menus on screens (Google fonts by name)

- Back office, Menus on screens, new part "Extra fonts": type the name of a Google font as it is written on fonts.google.com (such as Josefin Sans) and press "Add this font". It then shows in the font lists of both kinds of menu, next to the 38 that come with the server.
- The server fetches the font once and keeps it. Your screens get it from your own server and never ask Google or any other site for anything. Adding a font needs the server to reach cdn.jsdelivr.net at that moment.
- Only Google fonts under the free SIL Open Font License can be added (almost all of them). Another one is refused with the reason. The licence text of each added font is one tap away in the list.
- A font a menu still uses can't be removed; choose another font in that menu first. A business can add 20 fonts.
- Added fonts are not in the backup file: after a restore on a new server, add them again by name. Until then a menu that names one shows the standard font.
- Database change: two new tables (`menu_fonts`, `menu_font_files`).

## Next: a new standard order for Home

- Home now starts with what needs doing: clock, next shift, my tasks, then for planners the answers that wait, who is in and what is due, then the kitchen (running low, orders, sold today, supplier prices). The hours for the week, month and year, student hours and extra days come last.
- Anyone who arranged their own Home keeps their order. Nothing is hidden by default.

## Next: notifications for whoever plans the roster, and for a task given (web push, phase 2)

- Someone who plans the roster and has notifications on now gets one when a person asks for days off, asks for an open shift, or when a colleague said yes to a shift swap that now waits for an answer. A tap opens the requests in the shift planning app.
- It only goes to planners who plan that person: a chef who plans the cooks hears nothing about the servers. A swap goes only to planners who may publish, because answering it publishes the moved shifts. Nobody is told about what they asked themselves.
- A person who is given a task gets a notification with the day. A task on a shift that is not published yet says nothing: the publish tells them about the shift, and the task is on it.
- What shows on a locked screen stays short: a first name and the days for a request ("Bob asks for days off. Mon 4 Jan to Tue 5 Jan."), only the day for a task. Never the note someone wrote, a time, a site or the name of the task.
- Shift planning app, My shifts: two more tick boxes under "Notifications on this phone": "Requests that wait for my answer" (only shown to someone who plans the roster) and "A task given to me" (only while the business uses tasks). Both start on. These two are for the phone only; mail is unchanged.
- Back office, Notifications: the figures are now per kind (sent and not delivered), and when notifications could not be delivered the page says what the push service answered and how often. The figures are of the last 3 days, which is how long the server keeps the queue; the page said 7 days before, which was wrong.
- Database change: none.

## Next: restore only some parts of a backup (third step of fuller backups)

- Back office, Backups, "Compare and restore": under the notes there is "Which parts to restore?" with a tickbox for every part the file holds. This works for any backup, also a nightly one or one made before this update.
- Untick what should stay as it is here, press "Compare these parts", and the lists show only what those parts would change. A part that can't be restored without another brings it along.
- The restore takes exactly the parts that were compared. With "replace everything" only those parts are made like the backup; the other parts are not touched, and an ingredient or recipe another part still uses is kept and named in the result.
- The result and the security log say which parts were restored. The safety copy made first still holds everything.
- No database change.

## Next: notifications about your shifts (web push, phase 1)

- A phone with notifications switched on now gets one when the roster is published with a change for that person, when their days off are answered, and when something happens in a shift swap they are part of: a colleague offers them a shift by name, a colleague says yes or no to their offer, or the manager says no. A manager's yes to a swap is a roster change, so it comes as that.
- What shows on a locked screen is short on purpose: how many shifts are new, changed or taken off and which days, "Days off approved" with the days, and on a swap the colleague's first name and the day. Never a time, a site, a note or the manager's reason. A tap opens My shifts, where the rest is.
- Shift planning app, My shifts: under "Notifications on this phone" each person ticks what they want to hear about (changes to my shifts, the answer to my days off, shift swaps). Under "Email about my shifts" the same three boxes are there for mail. Everything starts on; the choice is the person's and counts on all their phones.
- An offer to "anyone who can do it" sends no notification: it waits in the app, as before.
- Nothing changes for a business that has notifications off, and mail goes out as before for everyone who changes nothing.
- Database change: none.

## Next: a backup of only some parts (second step of fuller backups)

- Back office, Backups: next to "Make a backup now" there is "Back up only some parts". Tick what the file should hold: Inventory, Stock, Recipes, Menu and screens, Planned production, Shifts and staff, Tasks. A part that can't be restored without another brings it along (Stock ticks Inventory, Menu ticks Recipes and Inventory, Tasks ticks Shifts).
- Sites, kitchen stations, roles and which apps are on are in every backup. Pictures, events and settings go with the part they belong to.
- The file is named for its parts (`foodcost-part-...`), the list says which parts it holds, and it stays until you delete it, like a backup made by hand.
- Restoring such a file leaves every other part alone, also with "replace everything": nothing of a part the file does not hold is removed or reset, and an ingredient or recipe that another part still uses is kept and named in the result.
- The nightly backup and the safety copy before a restore always hold everything.
- A server from before this update refuses a file of parts ("comes from a newer version"); backups of everything are unchanged.
- No database change.

## Next: notifications on the phone, the foundation (web push, phase 0)

- New: a person can get a notification on their own phone, also when the app is closed. This first step has everything except the messages themselves: for now a person can send a test notification to their own phone. The messages about the roster, days off and swaps follow in the next update.
- It only works when the app is opened at an https address. On plain http nothing changes and nothing about it is shown.
- Back office, new page "Notifications": an owner or admin switches notifications on for the business (off by default).
- Shift planning app, My shifts, "Notifications on this phone": switch on (the browser asks once), send a test, switch off, and take other phones off your list. On an iPhone or iPad the app must first be added to the Home Screen; the page says how. The shift planning app can now be added to the Home Screen.
- The server makes its own key pair at the first start on https and keeps it in the settings file in the data folder (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`). Nothing is registered with Google or Apple. If that file is lost, people switch notifications on again.
- The server must be able to reach `fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com` and `*.notify.windows.com` on port 443.
- Signing out on a phone, and being taken off the team, ends the notifications for that phone.
- Database change: migration 0059 adds the tables `push_subscriptions` and `push_outbox`. Neither is in business backups.

## Next: fuller business backups (first step)

- A business backup now also holds menus on screens (built and picture menus), menu schedules, the screens with their pictures, the logo and the pictures of tasks. Videos of tasks stay out; the nightly copy of the whole database keeps them.
- Restore compares menus on screens, schedules and screens like recipes: what differs, what is only in the backup. A backup from another business brings them over with new ids, and a box on a picture menu follows the dish with the same name.
- A screen that comes back with a restore is listed as "Not paired" (back office, Screens). Type the code of the screen in front of you to pair it again; it keeps its name, what it shows and its pictures. A backup never holds a pairing, and a restore makes none.
- Fixed: planned production was written into the backup file but a restore never put it back. Plans that are gone now come back, with their shares for other sites.
- Fixed: a task given out for a shift that came back in the same restore keeps that shift.
- A backup made before this update still restores; with "replace everything" it leaves the logo alone, because it says nothing about it. "Replace everything" never removes menus on screens, schedules or screens.
- No database change.

## Next: drag the blocks on Home

- Arranging Home: every block now has a grip in front of its name. Drag it with a finger or the mouse and a line shows where the block will land; it moves when you let go. Only the grip catches the finger, so the page still scrolls everywhere else, and it scrolls by itself when you drag near the top or bottom.
- With a keyboard: Space or Enter on the grip picks the block up, the arrow keys move it, Space or Enter puts it down and Escape puts it back.
- "Earlier" and "Later" stay, so nothing needs dragging.
- Database change: none.

## Next: arrange Home yourself

- Home has a new button under its blocks, "Arrange this screen", in the phone app and in shift planning. It lists your blocks by name. "Earlier" and "Later" move a block, the box next to it shows or hides it, and nothing is saved until you tap Done. "Back to the standard order" (two taps) undoes your own order.
- The order is yours alone and is the same on every phone you sign in on, and in both apps. It works for a business that uses only shift planning or only food costing.
- What you may see does not change: arranging never shows a block your role does not give you. A warning (a student close to the hour limit) shows even when its block is hidden.
- Everything works with single taps, from the keyboard and with a screen reader, which hears the new place after every move. Dragging blocks comes in the next step.
- Like the other personal choices, the order is not in the business backup file.
- Database change: none.

## Next: Home is made of blocks (first step of arranging Home yourself)

- Nothing looks different yet. Home is now a list of thirteen blocks (next shift, clock, hours, student hours, extra days, my tasks, who is in, answers, due soon, running low, orders, sold today, supplier prices), which the next steps let each person put in their own order and hide.
- Database change: none.

## Next: fixes from the security audit of 14 December

- Mail: with a user name and password and no connection security chosen, a mail host that offers no STARTTLS is now refused, so the password is never sent unencrypted. If mail stops after this update, choose the connection security on Server settings (TLS on port 465, or "No encryption" if the host really has none).
- A kitchen display can mark a dish as sent back only for an order of its own site.
- A calendar address stops working when the person's login is taken off them or they leave the business.
- A clock tablet that keeps asking too fast writes one line a minute in the security log, not one per ask.
- PDFs for screens are drawn one at a time. When two are already waiting, the next upload is asked to send it again in a moment.
- An invitation whose roles could not be saved is withdrawn again, so nobody joins with the wrong role.
- Clock-in PIN: the lock after five wrong tries grows. The first lasts ten minutes, the second in a row an hour, every later one a day, until the right PIN is typed or a new PIN is chosen. Someone locked out for a day chooses a new PIN in the app, or a manager clears it or gives a one-time PIN.
- A clock tablet that works with no connection now needs a PIN of 6 digits (was 5 or 6). People with a 5-digit PIN can still clock in there while the connection is up and are asked to choose a new one; with no connection their name is not on the tablet until they did.
- Clocking in on your own phone: someone with no shift who picks a site without place rules, while another site has rules, is clocked in and shown to the manager as "from outside the site".
- Database change: one new column (`staff_pins.lock_count`, migration 0058).

## Next: task level per screen, who is told what, and wait buttons +1, +2, +5

- Back office, Screens, a kitchen or prep display: "Tasks this screen lists" (staff, cook, chef or manager tasks and below). It starts at cook, so tasks made from a recipe show on the screen. Before this a screen listed staff tasks only.
- Kitchen notices: a dish that is out of stock (or back in stock) is shown to everyone who books orders at once. What the kitchen changes for one order (more wait, another quantity or add-ons, a dish taken off) goes to the person who booked it, and to the others if that person does not confirm in time.
- Tell front of house: the wait buttons are now +1, +2 and +5 minutes, each tap adds to the wait, and "Clear wait" takes it all off again.

## Next: clock-in QR code on the clock kiosk

- Back office, Screens, a clock kiosk: "Clock in on this kiosk with": a QR code (the default; the kiosk shows the PIN pad while it has no connection), a QR code with a button for the PIN pad, or only the PIN pad.
- The code is one per kiosk and changes every 30 seconds. People scan it with their own phone, signed in to the app. The site's Clock rules must accept "The QR code on the kiosk".
- No other screen (kitchen display, prep display, menus, pictures) shows a clock-in code.

## Next: the till's staff list, clocking in on the till, and what the kitchen tells it (fourth step of our own till)

- A connected till can read the staff list by name. National numbers, which a registered till must print on its records, are sent only after someone who may read them switches that on for that till (back office, Till; your password is asked). It is off for every new till, and each time numbers are sent is written in the security log.
- Clocking in or out on the till counts for the timesheet: it is the same clock as the phone and the tablet, shown as "On the till". While shift planning is off the till is told it is not counted.
- A till can ask what is sold out and how far the kitchen is with each order (waiting, accepted, done, out of stock), including the extra minutes the kitchen announced.
- Publishing a menu that did not change still answers the last version after an update that only changed the contract's version.
- Database change: none.

## Next: a Till page in the back office, and a till simulator (third step of our own till)

- Back office, new page "Till" (for our own till, which is still being built and can't sell yet). Four parts: connect a till with the code it shows; the list of departments; the product code and department of each dish; publish the menu for the till, with the dishes that would be left out and what each still needs.
- Product codes: two dishes never share one, and a code that was published to a till is never given to another dish, also after its dish is deleted. A dish keeps the code it was published with. "Give the dishes without a code a number" fills in the next free numbers.
- A till simulator for trying this without a till: `node packages/till-contract/bin/simulate.ts <server address>`. It shows a code to type on the Till page, then sends a few tables (an order for the kitchen, then the sale). With `--training` everything it sends is ignored, as for a real till in training mode. Use it on a test server.
- Tills can no longer be connected or removed with an API token, only in the app (as for screens).
- Database change: none.

## Next: a till can be connected and send its orders and sales (second step of our own till)

- New, for the till that is being built (no screen yet, and no till to connect yet): a till's hub is connected to a site with a six-character code, like a screen. A site has one hub, connecting one makes the site an "own till" site, and removing a hub asks for your password again.
- A connected hub can read its site's settings and published menu versions, and send orders and closed sales. An order from the till reaches the kitchen displays like an order booked on a phone, without prices. Stock moves when the kitchen marks a dish done; a dish that never went to the kitchen is booked as sold when the sale closes. A refund moves no stock.
- A sale from the till is kept as a management figure only. Foodcost still signs nothing and holds no fiscal data: that stays in the till.
- The same message sent twice is recorded once, a message made in training mode is ignored, and a message that does not fit the contract is refused with the reason.
- Fixed on the way: removing a screen can no longer remove a till's hub.
- Database change: none.

## Next: a menu can be published for a till (first step of our own till)

- New, for the till that is being built (no screen yet): the menu of a site can be published as a numbered version, the form in which a till will import it. A version holds each dish's product code, department, prices with VAT and VAT code, course, kitchen station, description and allergens, and never a cost. A published version is never changed; a changed menu is the next number, and publishing the same menu twice gives the same version.
- A dish goes into a version only when it has a product code, a department, a price and a VAT rate a Belgian till knows (21, 12, 6 or 0 %, or a code set by hand). The answer lists the dishes left out and what each still needs.
- New package `@foodcost/till-contract`, under the MIT licence unlike the rest of Foodcost: the messages Foodcost and a till send each other. Nothing in the app changes for a business without a till.
- Database change: none (the tables came with an earlier update).

## Next: correct an order, add-ons, extra wait and out of stock from the kitchen display

- Kitchen display, an order card: "Edit" is now "Correct", with three parts: "Change quantity" (also takes a dish off), "Add-ons" and "Undo accept" (the order is waiting to be accepted again).
- Add-ons: back office, Kitchen stations, a dish, "Change add-ons". An add-on has a name, an ingredient and an amount per portion (for example "Extra cheese", Cheese, 30 g). Front of house picks them when booking an order, the kitchen adds or takes them off under "Correct", and when the dish is marked done the add-on's ingredient is taken from the stock with the dish.
- Kitchen display, an order card, "Tell front of house": "+5 min", "+10 min" or "+15 min" on a dish (every timer counts it), or "Out of stock". An out-of-stock dish is not made any more and is marked sold out on the menu, so nobody books it again; "In stock again" takes both back.
- Whoever booked the order gets that as a message at the top of the app, on every screen, with "Got it". If they don't confirm within 2 minutes, everyone who books orders gets it. The minutes are set in the back office, Kitchen stations, "Messages from the kitchen". The app must be open: nothing is sent to a closed app yet.
- The database gets one new step (0057), copied first as always.

## Next: pop-up messages on the remaining screens

- An error or a "done" message now also pops up at the bottom of the screen for a while in Shifty, in the stock app, on the remaining back office screens (Roles, Screens, Menus, Schedules, Slides, Stations, Clock rules, Apps, Business options, Two-step sign-in, the security log) and on the remaining phone app screens, so it is seen on a long page. The message in the page stays where it was.
- Every pop-up message now fades out by itself: when its time is up (5 seconds, 12 for an error), or at once when you tap or click anywhere else on the screen. It no longer stays for as long as the pointer rests on it, so it can't keep covering a button. "Saving…" still stays until the saving is done.
- Not changed on purpose: messages beside one field, lists of warnings, and the short pages for signing in, joining, a new password and typing the password again.
- Database change: none.

## Next: a picture when nothing is scheduled, and a page for someone in no business

- Back office, Menus on screens, a schedule: "Outside every time" now also offers "A picture". Upload a PNG, JPG or WebP picture, or a PDF (its first page), and the screens on that schedule show it full screen whenever no line of the schedule fits the time. A menu chosen under "Menu to show when nothing is scheduled" still comes first; the picture comes before a menu borrowed from another schedule. Choosing a notice or a blank screen again deletes the picture.
- Someone who signs in and belongs to no business (taken off every team, or invited and not joined yet) now sees a page that says so and whom to ask, with Sign out. Before, they got the "Your business" form and could set up a business of their own on the server.
- Change of rights: only an owner makes a business, or the first account of a new install. Someone in no business no longer can. A second, separate business is made by an owner, who then invites the other person as its owner.

## Next: Home says when suppliers raised prices

- Home shows "N suppliers raised prices" when a supplier made at least one product dearer in the last 30 days, with their names; a tap opens Prices, Supplier price changes. Only people who read that report see it (never a cook), and it is hidden when no supplier raised anything.

## Next: what you bought from each supplier, how it was delivered, and kept papers

- Prices, Supplier price changes now also says per supplier what you bought in the period (from the invoices you imported), the delivery and other charges, and the price change weighted by what you bought, beside the plain average. A supplier whose dearer products you hardly buy weighs less.
- It also says how the supplier's orders came in: how many were received, the share of packs that came in, how many lines came short, and the days from ordering to delivery. A second download has these figures (CSV).
- Transport, deposit and other charge lines on an invoice are now kept with the invoice (they were left out with a warning). They still change no price. Invoices imported before this update have no charges recorded.
- Prices, Vendors, a supplier: "Kept papers" keeps a copy of a delivery note, contract, price list or credit note (PDF, photo, CSV or Excel, 12 MB at most). A paper stays until someone removes it, which asks for the password and is written in the security log. Imported invoices were already kept with the import.
- Amounts are the invoice lines as printed, so without VAT where the invoice lists prices without it.
- Kept papers, like invoice files, are in the nightly copy of the whole database, not in the business backup file.
- Database change: a new table for the papers and one new column on invoices (migration 0056).
## Next: the other stations' time on an order, and Edit

- On each order a kitchen display names the dishes of the same course that other stations still make, with a coloured bar that empties as their time counts down from the moment they accepted. Green, then amber, then red; "time is up" when late.
- The minutes left are written out too, also for the display's own dishes. Back office, Screens: both the line and the numbers can be switched off per kitchen display.
- "Edit" on an order corrects it on the display: how many of a dish, a dish taken off, or the accept taken back. Only dishes that are not done.
- Database change: none.

## Next: orders for the kitchen, courses and minutes to plate

- Front of house can book the dishes of one table as one order for the kitchen: Stock, "Order for the kitchen". A table or a name, the dishes with how many, a note per dish. No prices on that screen.
- A kitchen display now shows the open orders as cards, each with the dishes its station makes. A tap on "Accept" starts the time; each dish is marked "Done", or all at once. What was sold is behind the "History" button.
- Marking a dish done books it as sold and takes it from the stock, once. Booking an order takes nothing from the stock.
- Back office, Kitchen stations: each dish gets a course (your own list of courses, six to start with) and its minutes to plate, with a shortcut that gives a whole category its course.
- New switch for roles: "Book orders for the kitchen". Every ready-made role that reads orders has it.
- Database change: migration 0055 (two columns on dishes, two new tables for orders). The orders are not in the backup file.

## Next: delivery conditions and order advice

- Prices, Vendors: a supplier can have delivery conditions: minimum order, delivery cost, the amount from which delivery is free, delivery days, by when to order, and days to pay. All optional. The list of vendors shows them in one line.
- A draft order to that supplier says how far it is under the minimum order, and how much more makes delivery free. It only tells you: the order can always be sent.
- Under one of those amounts, the draft suggests what to add from the same supplier: what is running low at the site first, then what keeps longest. One tap adds one pack; nothing is added by itself.
- An ingredient can say how many days it keeps (optional). Only what keeps 30 days or more is suggested for that reason.
- This advice is shown to people who see prices, never to cooks.
- Database change: new optional columns on suppliers and one on ingredients (migration 0054). They are in the backup file.

## Next: the same product at two suppliers

- Prices, Compare suppliers now also compares from your price list: say that two ingredients are the same product ("Compare two ingredients" on that page, or "Same product as" on an ingredient) and the page shows each supplier's price per kg, litre or piece, the cheapest first, the one your recipes use, and the difference in percent. Biggest difference first.
- The page is open to everyone who reads reports and sees prices (owner, admin, manager, viewer), as before to whoever imports invoices, and never to cooks. It can be downloaded as a spreadsheet (CSV).
- What each supplier last charged on an invoice is still there, under "From your invoices".
- Ingredients priced per something else (per piece where the others are per kg), without a price or without a supplier are left out, and the page says how many.
- Database change: none.

## Next: menus on a screen that stands up

- A built menu on a standing screen now has text large enough to read: the sizes follow the narrow width. Nothing to set when the TV or its stick turns the picture itself.
- Back office, Screens, a menu screen: "A screen that stands up" turns the page a quarter to the right or the left, for a TV that stands up but can't turn its own picture. It works for built menus, menus from an image and the plain list.
- Back office, Menus on screens: the preview can be shown for a TV on its side or standing up.
- Database change: none.

## Next: a menu from an image is easier to make

- Back office, Menus on screens: "Add a picture menu" is now "Turn an image into a menu", its page is called "New menu from image", and the brief for the designer is "Advice for menu design", with shorter advice. Any screen shape works: the advice now says so.
- The design can be dropped on the file field, for a new menu and for a new picture of an existing one.
- Prices for dine in, takeaway and delivery: choose one, two or all three when making the menu, and "Add a price" puts a box for each on the picture, side by side. The choice can be changed above the "Add" buttons.
- Removing a box: "Remove this box" is now the first button under the picture once a box is chosen, and the Delete key removes the chosen box.
- Guide lines: add lines down and across over the picture, drag each one where it is needed, and a dragged box jumps onto a line that is near. They are kept in the browser, per menu, and never show on a screen.
- Database change: none.

## Next: Menus on screens is easier to read, and the Fonts and licences page is gone

- Back office, Menus on screens: every choice now has its name in sight (Prices for, Style, Colours, Text size), and each Show/Hide says what it shows or hides (prices, allergens, logo). The hint under "Categories to show" stands with the categories and no longer reads as if it belonged to List, Cards and Board.
- Icons above price columns stand in the middle of their column. The button is called "Icons".
- The back office page "Fonts and licences" is removed, with its place in the sidebar and the buttons that led to it. The licence text of each font still comes with the server, next to the font files.
- Database change: none.

## Next: supplier price changes

- Prices has a new screen, "Supplier price changes" (also linked from the back office under Data): per supplier, how much its prices went up or down on average over the last 30 days, 90 days, 12 months or this year, with last year beside it. A bar per supplier makes them comparable by eye, and each supplier opens to its products with the price before and after.
- Prices are compared per kg, litre or piece, so a new pack size at the same price per kg is no change. A product that moved to another supplier counts for neither supplier on that step, and a price typed wrong and put back ends at 0 %. Each figure says how many price changes it stands on.
- For people who read reports and see prices (owner, admin, manager, viewer, or a role you gave "reports, read"); never for cooks. The same figures download as a spreadsheet (CSV), and `GET /reports/suppliers/prices` is in the API. Everything is read from the price history that was already kept: no database change.

## Next: choose where a prepped recipe is stored

- A recipe that is kept in stock ready-made can now be put in the place you choose when you record it as prepped, like a delivery of an ingredient: "Put it in" on the recipe's "Record as prepped", on Stock, "Take stock off" (Prepped), and when a plan is recorded as prepped (the plan asks before it records). It starts at the place the recipe is already kept in, and any place of the site can be chosen.
- The question only shows when there is something to choose: the recipe is kept in stock at the site and the site has more than one place. Without a choice it goes where it went before.
- Moving it to another place later was already possible and stays the same: Move stock in the Stock app, as for an ingredient.
- No database change.

## Next: no more clock-in code on a screen

- Clock rules no longer offers "Code on a screen" as a way to show someone is at the site, and Screens no longer has "Show the clock-in code on this screen". The ways left are the site's internet address, a tag at the door and the phone's location. A site that only accepted the code lets nobody clock in from a phone until its Clock rules are saved again with another way (the clock-in kiosk and a manager's entry still work). No database change.
- The texts on Clock rules were reworded, and the question about someone who is not at the site is now shown above its two choices.

## Next: a kitchen display for orders, tasks or both

- Screens in the back office: a kitchen display now has "Orders or tasks". Orders shows the orders of today, Tasks shows today's tasks at the site, and Both shows one page at a time with a switch on the screen. A kitchen display that was already paired shows Both.
- On the tasks page a task opens with its instructions, pictures or videos and steps. A step is ticked with one tap and the task finished with one more; nobody signs in on a wall screen, so the record says which screen finished it. Finishing a task never moves stock.
- With Both, an order that comes in while the tasks are open flashes the screen and sounds an alarm. Each can be switched off, and the alarm has three levels. A browser plays no sound until someone has touched the page once, so the screen asks for one tap after it is switched on.
- The screen lists the tasks the lowest level sees, as before: a task of a higher level (one made from a recipe is "cook" unless changed) does not appear on it.
- No database change.

## Next: the recipe inside a task on a kitchen display

- A task that was made from a recipe now shows that recipe when it is opened on a kitchen display: the ingredients with their amounts, what it contains (allergens, and how many ingredients were never checked) and the recipe's picture.
- When the task comes from a production plan the amounts are for the planned batch: a recipe written for 8 servings and planned for 20 shows everything 2.5 times. A task given without a plan shows the recipe as written, and the screen says which of the two it is.
- An ingredient that is itself a recipe can be tapped. It opens for the share the batch takes, with its own ingredients, steps and times, and a way back. This goes as deep as the recipes do.
- A screen can open the recipe of a task it shows and the recipes inside it, nothing else, and never receives a cost, a price or a supplier. It needs food costing to be on; without it a task shows its own steps as before.
- No database change.

## Next: a prep display

- Back office, Screens: a screen can now be a "Prep display". It shows today's tasks like a kitchen display set to tasks (open a task, tick its steps, finish it, see its recipe) and never shows orders by itself.
- When the kitchen falls behind, tap "Start receiving orders" on the screen, or on the screen's line in the back office. The orders then stand next to the tasks. Tap either list to make it the large one; the other stays in view beside it.
- That is meant as a temporary help: a bar at the top says until when, with "Stop orders". It ends by itself at the end of the day, which is when the site's day starts again (05:00 unless the site says otherwise), so a late service is not cut off at midnight.
- A business without food costing gets the prep display with tasks only, and no orders button.
- No database change.

## Next: kitchen stations

- Back office, new page "Kitchen stations": name the stations of a kitchen (pasta, grill, desserts) per site, and say which station makes each dish there. One list per category gives every dish of that category the same station at once.
- Back office, Screens: a kitchen display can be given the stations it shows. It then lists the orders of those stations. A display with no stations chosen shows every order, as the pass does.
- A dish that has no station is shown on every kitchen display, so an order is never sent nowhere. Removing a station does the same for its dishes.
- A prep display that starts receiving orders now asks which station it helps, or all of them, on the screen and in the back office.
- The database gets one new table (which station makes a dish at a site). It is part of the backup.

## Next: a dish can take an amount of a recipe, and servings left of what is ready-made

- A part of a dish that is a recipe can be taken in servings, as before, or as a weight or a volume of what the recipe makes: "150 g of the stew". The dish form offers servings and the units like the recipe's "Makes" (a recipe that makes 2 kg offers g, kg, oz, lb). The recipe has to say how much it makes; the form says so when it doesn't.
- Cost, food cost %, allergens, nutrition, cost over time and stock use all take that share: 150 g of a stew that makes 2 kg in 8 servings is 0.6 servings. The dish's page shows the amount and how many servings it is.
- What is left of a recipe kept ready-made is shown in whole servings, rounded down, with the exact amount beside it: "6 whole servings left (1.55 kg)". In the Stock list of the app, in the inventory app's items, and on the recipe's page ("Ready-made in stock").
- Database change: none of its own (the unit rules of migration 0052 already allow a unit on a dish's part).

## Next: stock use that arrives late no longer comes off twice

- A count says what is on the shelf at that moment. Use, waste, a sale or a delivery that happened before that count but reaches the server after it (a till that sends its sales in a batch, a phone without signal) no longer changes the figure of that place: the count had already seen it. Example: 2 kg used at 10:00, 8 kg counted at 12:00, the use sent at 13:00: the figure stays 8 kg.
- The late entry is still kept, at its own time. It shows in the item's history with a line saying the figure stayed as counted, and the usage between two stocktakes counts it.
- With several places: a place not counted since gives what it has as before; what is left to take is put on the first place that was counted since, and changes nothing there.
- Nothing in the app sends use late today (it is sent right away), so nothing changes in daily use; the rule is there for till sales. A use can no longer be given a time in the future.
- No database change.

## Next: the database refuses a unit it does not know

- Units (kg, l, tbsp, each and the rest) were checked by the app only. Now the database checks them too, on every unit column: an ingredient's pack and other pack sizes, a recipe's yield and lines, a dish's parts, stock items and order lines. A typo such as "kgs" can no longer get in another way and quietly drop out of costing and stock.
- A wrong unit that is already in the database stays as it is until someone corrects it; the update changes no data.
- A backup that holds a unit the app does not know is refused before anything is changed, with the row named.
- Database change: migration 0052 (rules only, no new columns).

## Next: a check of the stock figures

- Stock, Numbers has a new tab, Check: every stock figure is worked out again from its counts, deliveries, moves and use, and compared with the figure the app shows. A figure that does not agree is listed with both amounts; counting that item there puts it right. The check changes nothing. For people who read reports (`GET /stock/reports/check`, amounts only).
- Figures can differ after a backup was put back, because a restore writes figures and no movements.

## Next: mail connection security and a mail test

- Back office, Server settings: the mail settings have a part of their own, with a choice for the connection security: STARTTLS when the host offers it (as before, the default), STARTTLS always (a host that can't is refused, nothing is sent unencrypted), TLS from the start, or none. The new setting is `SMTP_SECURITY` (`starttls`, `tls` or `none`); the older `SMTP_SECURE=true` still means TLS where nothing is chosen.
- "Test connection" tries the saved mail settings, also before the restart that would use them: it connects, protects the connection the chosen way and signs in, and says why when that fails (wrong port for the chosen security, no STARTTLS, a certificate that does not check out, a refused user name or password, nothing answering). "Send me a test mail" also sends one to your own address. Both ask for your password first.
- "Mail status" shows whether the running server sends mail and through which host, what a restart would change, how the last test went and how the last mail went.
- The mail password can be typed on that screen when the server's `.env` sets none. It is kept in the settings file, never shown again, and removed when you save another mail host (type it again then).
- The part of that screen that lists what it can't change is now called "Foodcost's master settings" and says they are configured in the `.env` file for the Docker container.
- The port shown there is the one on the machine (`FOODCOST_PORT`, 8081 unless you changed it), not the one inside the container. This needs the new `FOODCOST_PORT` line in `docker-compose.yml`; without it the screen shows "Port inside the container".
- Mail settings that would stop the next start (a mail host without a sender address) are refused when you save, with the reason under the field. No database change.

## Next: test the AI reader key

- Invoice reader settings have a "Test the key" button. It tries the key in the field (before it is saved) or the saved key, with the provider and model chosen, and says whether it works or why not: a refused key, an unknown model, no way out to the internet. With Anthropic the test is one very short question (a fraction of a cent); with OpenAI it costs nothing. Nothing is saved by a test.
- Choosing the other AI provider without typing a new key now removes the saved key, so a key is never sent to a company it was not made for. No database change.

## Next: move a shift on the roster by hand

- On the roster's day and week view every shift has a grip (six dots). Drag it with the mouse or a finger to another day, or onto a name in the bar that appears, to give the shift to that person or to nobody yet.
- Without dragging: tap or click the grip, or press Enter on it. Every other day then shows "Move here", and the bar lists the people. Escape or Cancel lets go.
- A move is the same save as on the shift form: someone who already works then, or has an approved day off, is refused with the reason, and a planner moves only what their role lets them plan. Right after a move the roster says what the checks think of the shift in its new place; publishing still stops on a block. "Undo the move" puts it back.
- A moved shift is a draft like any other change: staff are told when you publish. No database change.

## Next: a batch of small fixes

- Stock app, "A delivery came in": leaving the form with an amount or a note filled in and not yet put in stock now asks first, with "Stay and finish" and "Leave without saving". This holds for the buttons on the form, the browser's Back, and closing or reloading the page.
- Pop-up messages at the bottom of the screen, as on Recipes and Import, now also on Prices, Menu, Invoices, Vendors, Barcodes, the photo pickers, Team and Backups: an error or a "done" message is also shown there for a while, so it is seen on a long page.
- Shift planning, Dimona list: each line to mark has a field for the RSZ declaration number. It may stay empty; a number that was kept is shown on the filed line and is in the CSV file.
- Back office, Apps: a new switch "Dimona list (part of shift planning)". Off hides the list, its line on the first screen, its reminders and the check "Coming shift without a Dimona on record" for the business. Nothing is deleted, and it is on until someone turns it off.
- Menus on screens, schedules: a schedule can name a menu to show when nothing is scheduled. A screen then shows that menu; when its schedule names none and your schedules name exactly one such menu between them, it shows that one; otherwise the notice or blank screen as before.

## Next: take back a share that was sent

- Central kitchen: a share sent to another site by mistake can be taken back ("Take back from <site>" on the plan, for two days after the send). The same amount returns to the making site and the share waits to be sent again. It is refused when the other site no longer has that much.

## Next: more food tables built into the app

- Looking up nutrition now also searches four more food tables that are kept on your own server and need no internet: Ciqual 2020 (France, also found by the French name), the Swiss Food Composition Database, CoFID 2021 (UK) and USDA's older SR Legacy list. Together with USDA Foundation Foods that is about 14,500 foods, and about 0.5 MB more in the install.
- Under Prices, Lookup settings, each table is shown with the credit its publisher asks for and its licence, and each has its own switch (USDA's two tables go with the USDA switch).
- The built-in USDA Foundation list is now the release of 29 October 2026 (375 foods).
- "1 oz" in USDA's portions is no longer taken as the weight of one piece.
- No database change.

## Next: one order to a supplier for several sites

- Stock app, Orders: a business with more than one site chooses the site the lists and a new order are for ("Site").
- On a draft order: "Send together with the order for <site>" when another site has a draft for the same supplier. Each site keeps its own order and ticks off its own delivery; sharing gives one text with a part per site, "Download all sites (CSV)" one file with a "Deliver to" column, and "mark all sites as ordered" marks them together.
- "Send this site's order on its own" takes a draft out again; a cancelled order leaves by itself.

## Next: a site asks another site for a batch

- Central kitchen: on a recipe, "Ask another site to make this" (for a business with more than one site): which site needs it, which site is asked, servings, day and a note. An ask moves no stock and orders nothing.
- The site that was asked sees it on the recipe list ("Sites asking for a batch") and on the recipe, and says "Yes, plan it" or "No". A yes puts the amount into that site's plan for the day (the plan gets bigger, or a new one is made) as a share for the site that asked; from there it is sent like any share. The site that asked can take an unanswered ask back.

## Next: tasks for a department, and changing who a task is for

- A task can be given to a department (Front of house, Back of house, or one you add under Tasks, Standard tasks, Departments), instead of a person or besides one. The day's list says "For Front of house".
- A planner can change who a given task is for and when it starts, on the task itself: person, department, start time. A task with no start time stays on its day's list, after the timed ones.
- In "Plan to make", each part of the recipe can also get a department.

## Next: texts ready for translation

- About 80 texts that the screens put together from pieces (", encrypted", " and 2 more", " (optional)") are now whole sentences in the text files, so another language can use its own word order. Nothing is translated yet and the English on the screens is the same. No database change.

## Next: change a production plan

- A plan under a recipe has a Change button: the same form opens with what the plan says (servings, day, site, shares, note and its tasks), and saving changes the plan in place. Before, a plan could only be cancelled and made again.

## Next: a production plan can make several tasks

- "Plan to make" has a box "Make tasks for this plan". When it is ticked, the recipe is split where it rests (and after any step you choose); each part is a task for a person, with a day and a start time that follow the rests and that you can change by hand. The old "Give it to" field is part of this now.

## Next: two-step sign-in to enter the back office (optional)

- A new choice in the back office, under Security, Two-step sign-in: ask for two-step sign-in from everyone who enters the back office. It is off until an owner or admin switches it on, and switching it asks for the password again.
- While it is on, someone without two-step sign-in can't open the back office or use what only the back office does (team, roles, screens, backups, server settings and the like). They are told why, with a button to the place where they turn it on for themselves. The phone app and shift planning stay open to them.
- You can only switch it on once you have two-step sign-in yourself, so nobody locks themselves out. The screen lists who it would keep out.
- No database change.

## Earlier: food cost % in the recipe list

- A recipe that is sold as a dish by itself (a menu item whose only part is that recipe) shows its food cost % under the cost per serving. It uses the price with the highest VAT %, which gives the lowest margin; with several such dishes, the highest %. Cooks see no figure.

## Earlier: dine in, takeaway and delivery prices side by side on menus

- A picture menu's kind of price can be changed after it was made: three buttons in its editor (Dine in, Takeaway, Delivery).
- One price box can show its own kind of price ("Price for"), so one picture can have a column for the table, one for takeaway and one for delivery. A dish that is not sold that way shows nothing in that box.
- A new kind of box, the column header: the word (Dine in, Takeaway, Delivery) or a small icon in the text's colour (a set table, a bag, a scooter with a delivery box).
- Built menus (List, Cards, Board) can show two or three price columns: choose them under "Price columns" and whether words or icons head them. With none chosen a menu shows one price, as before.
- Nothing changes for menus already made, and no database change is needed.

## Earlier: picture menus, part 3 (more boxes, menus in turn, layout file)

- Three more kinds of box on a picture menu: a dish's description, its allergens ("Contains: …", "Might contain: …", or "Ask our staff about allergens" while an ingredient was never checked; never "free of"), and a note with your own words (up to 200 characters) that belongs to no dish.
- A menu screen can show several menus in turn (Screens, change the screen, "Several menus in turn"): choose two to eight menus in the order you want and how many seconds each stays. Built menus and picture menus can be mixed.
- "Put back the layout from before the last save" in the picture menu editor: one step back, and pressing it again undoes that. The database gets one column on `menus` (migration 0047).
- A layout can be downloaded as a file and loaded on another menu or in another business with the same dishes: boxes find their dish by id, then by name, and a box whose dish is not there is left out and counted. The file holds no picture and no prices. Loading shows the layout in the editor; nothing is saved until you press Save.

## Next: picture menus, part 2 (column tool, colours from the picture, price format, designer brief)

- A picture menu says how its prices are written: with the currency sign (€ 12,50), the number alone (12,50), or short (12 and 12,50), for a design that has its own sign or none.
- "A whole column" on a box makes the same box for each next dish of the category, straight under each other, with the space between rows you type. It says when it stopped at the last dish or at the bottom of the picture.
- A text colour, a patch colour and the colour beside the picture can be picked from the picture with one click. The editor warns when a text is hard to read on what is behind it (under 3 to 1), in the box and in the list of boxes.
- The list of menus says how many boxes of a picture menu show nothing because their dish is gone.
- "Brief for your designer" under Menus on screens: what to tell whoever makes the design (shape, size, file, empty price spots, calm background), with a button to copy it. No change to the database.

## Next: your own menu design with live prices (picture menus, part 1)

- In the back office, "Menus on screens", "Add a picture menu": upload your own design (PNG, JPG or one page of a PDF) and put boxes on it for a dish's price, its name or a sold-out mark. Drag a box to move it, drag its round corner to size it, or use the arrow keys and the number fields. Boxes snap to each other so a column is straight, and "Same again below" adds the next dish of the category one row down.
- The boxes follow the live menu: a new price or a sold-out dish shows on the screen within half a minute. A sold-out dish shows "Sold out" in place of its price (or nothing, as you choose) and its name is dimmed. A box whose dish was removed shows nothing, and the editor says which boxes those are.
- A box has a font from the 38 bundled ones, a text size, a colour, bold or not, left, centre or right, and an optional patch colour that covers what is printed underneath. Places and sizes are shares of the picture, so one layout is right on any size of TV. A new picture keeps every box.
- A picture menu is chosen on a menu screen or in a schedule like any other menu. It is not a design tool: no layers, shapes or picture editing, and no PSD or AI files. The database gets five columns on `menus` (migration 0046). Like the other menus, layouts are kept by the nightly copy of the whole database, not by the backup file.

## Next: menus built for a screen (ADR 0029, phase 6)

- In the back office, "Menus on screens": make a menu (Lunch, Dinner, Drinks) from your dishes and choose how it looks: List, Cards or Board, light, dark or high contrast, one colour of your own, a font for headings and one for text (38 to choose from, grouped by feel), your logo, a title, and whether prices and allergens show. A preview shows it as the TV will. Prices and dishes follow the live menu by themselves.
- A colour that can't be read on the background is refused, and the message says whether to go darker or lighter.
- A schedule shows one menu at lunch and another in the evening, per weekday, typed like opening hours ("11:30-14:30"). Outside those times the screen shows a notice you type, or nothing.
- On a menu screen (Screens, change the screen) you choose a menu or a schedule. A screen that has neither keeps the plain list it showed before. The database gets two tables (migration 0045). These menus are not in the backup file yet; the nightly copy of the whole database has them.

## Next: pictures on a screen (ADR 0029, phase 5)

- A screen can be set to "Pictures": it shows a menu, poster or notice you made elsewhere, full screen, several in turn. In the back office, Screens, change the screen, add a PNG, JPG or PDF (a PDF becomes a picture a page, up to 20 pages), say how long each shows and between which days, and put them in order.
- A picture does not follow price changes: upload a new one when something changes. Nothing is installed or changed for existing screens. The database gets one table (migration 0044).

## Next: clock in from your own phone only where you are (ADR 0029, phase 4)

- Owners and managers can say, site by site, where people may clock in from their own phone: anywhere (as before), only at the site, or not at all. At the site can mean the site's internet address, a six-digit code on a screen (with a square code to scan), a tag at the door, or the phone's location. Someone outside is turned away with plain words, or let through and shown to a manager. The new screen is Clock rules in the back office.
- A screen can show the clock-in code in a corner (Screens, "Show the clock-in code on this screen").
- Clocking in is checked; breaks and clocking out work from anywhere. Nothing about a phone's location or address is kept, only which way passed.

## Next: a central kitchen can send a batch to other sites

- On "Plan to make", with several sites, you can say how many of the servings are for another site. Once the batch is made, "Send to sites" moves them out of
  the making site's stock of the recipe and into the other site's, and each site's history shows it as moved. The recipe has to be kept in stock at both sites.
  The database gets one table (migration 0043).

## Next: planned production says what the order list can't

- Under What to order now, two notes about planned production: "Not counted here" (ingredients the plans take that this place doesn't keep track of) and
  "Kept ready, and short" (a recipe kept ready-made that the plans would use up: make more). A draft order made before the plans changed says so.

## Next: order-by dates for planned production

- Business options has "Plan purchases ahead" (3 to 30 days, 7 until chosen): how far ahead a planned recipe adds its ingredients to the suggested order
  list. A vendor can say how many days it needs to deliver; a line for planned production then says by which day to order, or that the day has already
  passed. The database gets one column on vendors (migration 0041).

## Next: allergen records checked on a schedule

- With the allergen display on, the server looks every six hours at the Open Food Facts records of checked ingredients that have a barcode
  and were last looked at 30 or more days ago, a few at a time. If a record now lists an allergen your list lacks, the ingredient gets the
  same "check it again" mark as before. Your lists are never changed by it. Nothing happens while the display is off.

## Next: a cook can say "contains none" for a manager to confirm

- With the allergen display on, a cook who may not confirm allergens can say, under Ingredients with gaps on a recipe or dish, that they
  checked the label and an unchecked ingredient contains none. It stays "Not checked" and guests are told nothing new until a manager or
  owner opens the ingredient and confirms it, or turns the note down. The allergen list has a "To confirm" filter and the allergen file a
  column for it. Nothing changes while the display is off. The database gets two columns on ingredients (migration 0040).

## Next: browser test for the allergen display

- A new step in the browser walk-through turns the allergen display on, opens the ingredient list and downloads the allergen file. No change for people using the app.

## Next: customer menu screen wording

- The menu screen for customers now says "Might contain: ...", like the allergen lookup.

## Next: the clock-in kiosk (ADR 0029, phase 3)

- A new screen mode, "Clock-in kiosk": a shared tablet shows today's names for its site (first name and initial). A person taps their name, chooses clock in, break or clock out, and types a PIN on a large number pad. It shows no hours and no pay.
- PINs: each person chooses their own (4 to 6 digits, under My shifts); one that is easy to guess (1111, 1234) is refused. Managers can clear a PIN and give a one-time PIN to someone with no login, who must change it at the kiosk. Nobody can read a PIN: only a salted check value is kept, and it is not in backups.
- Five wrong tries lock a person at every kiosk for 10 minutes; each kiosk is also limited per minute. Both are in the security log, without the PIN.
- Optional per screen, on https only: the tablet keeps a check value for each person at its site, saves times while the connection is down (at most 200, at most 3 days old) and sends them when it is back. Each saved time is signed with what the right PIN gives, so the server can tell it was not edited or invented. Offline use needs 5 or 6 digit PINs and stops 48 hours after the last contact. The back office shows how many times each kiosk holds unsent.

## Next: allergen wording, second review

- Two sentences changed after John's review: the barcode lookup says "Might contain: ...", and the refusal for a role that cannot confirm says "Only someone who can confirm allergens can say an ingredient contains none."

## Next: a front-of-house role

- A ready-made role "Front of house": sees the menu, recipes (for allergens), stock and today's orders, marks a dish sent back by a guest, and clocks in. Never sees prices or costs, and doesn't count stock. Pick it in Team or copy it in Roles.

## Next: "mep" is called "Prepped"

- On Reduce stock the option "mep" is now "Prepped", and the recipe page button reads "Record as prepped". It does the same as before.

## Next: choose which tab the app opens on

- On the last tab, "When the app opens" lets you choose Home (as before), Recipes, Prices, Menu or Stock. The choice is yours alone and follows you to every
  phone you use. A link to a screen, or a phone that already shows one, is never moved.

## Next: Take stock

- Stock tab: the button to the Stock app (counting) now reads "Take stock" (it said "Stocktake in the Inventory app"), and "Take stock off" is now "Reduce stock".

## Next: kitchen tiles on Home

- Home shows what runs low (with the first names), how many orders are on their way and how many are made but not sent, and how many dishes
  were written down as sold today. Names and counts only, no prices. Each tile shows only for someone who may open the screen behind it, and
  the sold tile stays away until a dish has been written down.

## Next: planner tiles on Home

- A planner's Home also shows who is in right now (and how many are late or did not come), how many answers wait for them (time off, shift swaps,
  requests for open shifts) and what is due soon (declarations, flexi-job OKs, papers running out, shifts a check blocks). Only counts and links,
  never a name, and only for the people and positions they plan for. Each part appears only for someone who may open the screen behind it.

## Next: student hours and extra days on Home

- A student's Home shows the hours used this year against the limit (650): hours clocked plus hours used with other employers, with shifts still to
  come shown lighter beside them, and a warning when those together are close to or past the limit (unless a planner accepted going past it).
  Someone on an extra contract sees the days they worked or are planned this year against the days allowed. Only your own are shown.

## Next: a Home tab

- The phone app now opens on Home, with a greeting and, where shift planning is on, your next shift, whether you are clocked in, and the
  hours you clocked this week, this month and this year (with how many are not yet approved by a manager) and any tasks still open today.
  The same numbers sit at the top of the shift planning app's Home. Nobody else's hours are shown. The student limit and, for managers,
  stock and orders follow in the next updates.

## Next: Food and Non-food

- The two kinds of stock items are called "Food" and "Non-food" (they were "Stock (food)" and "Inventory (non-food)").

## Next: allergen display, phase 4: the list of allergens

## Next: built-in list of generic foods (allergen plan, phase 5)

## Next: finish a planned batch (ADR 0031, phase 3)

- A plan on the recipe card has two buttons. "Record as prepped" books it as prepped (the ingredients come off stock, once, even if you tap twice). "Already recorded, just finish"
  closes a plan you recorded yourself. Nothing comes off stock unless you press the first one. A finished plan stops counting in the suggested orders.
- Cooks can finish a plan; only people who plan can make or cancel one.

## Earlier: give a planned batch to a person (ADR 0031, phase 2)

- On "Plan to make this" you can choose where it is made (when the business has more than one place) and, where tasks are switched on, who makes it. They get the
  recipe as a task for that day. Changing the day or amount moves the task; cancelling the plan takes it away. A finished task stays.

## Earlier: plan purchases from planned production (ADR 0031, phase 1)

- On a recipe, "Plan to make this": how many servings, on which day. What the recipe needs and you do not have is added to the suggested
  orders, together with what is low, up to seven days ahead. A plan that is past its day and not made still counts, and says so.
- In the suggested orders every line says why it is there: low stock, planned production, or both, and lists the plans under it. A filter
  shows one kind. Whole packs and several pack sizes work the same for both.
- A plan only plans. It takes nothing out of stock, and you cancel it from the recipe. A recipe with an open plan cannot be deleted.

## Next: several pack sizes (ADR 0030)

- An ingredient can be sold in more than one pack size. Under the ingredient, "Other pack sizes" lists them (flour per 1 kg, 5 kg, 10 kg),
  each with its own price if you want. The pack above stays the one that prices your recipes.
- What to order is always in whole packs, and for several sizes the app picks the packs that cover what you need with the least over,
  then the fewest packs, then the lowest price. Needing 6 kg of flour gives one 5 kg and one 1 kg, not a 10 kg bag. Making an order from the
  suggestion gives one line per size.

## Next: a front-of-house role

- A ready-made role "Front of house": sees the menu, recipes (for allergens), stock and today's orders, marks a dish sent back by a guest, and clocks in. Never sees prices or costs, and doesn't count stock. Pick it in Team or copy it in Roles.

## Earlier: paired screens (ADR 0029, phase 2)

- A TV, monitor or tablet opens `/screen/`, shows a six-character code, and is set up once in the back office under Screens: choose its site,
  a name and what it shows. It never signs in; it holds a token only the browser's own storage can send. Remove it there and it goes back to a code.
- Three things a screen can show: a kitchen display (today's tasks, "waiting for orders"; never prices or totals), an in-store display (opening
  hours, a notice, today's special, an allergen reminder, in turn) and a page for the staff room (who is working today, or a notice).
- A fourth mode, the menu display: the live menu for guests, by category, with a description, the price for dine in, takeaway or delivery, and the
  allergens that are known (a dish with an unchecked ingredient says "Ask our staff", never "free of"). Menu items get a description for guests,
  a switch to keep them off screens, and a one-tap "Mark as sold out" for managers. It follows a change within a minute and keeps the last menu
  through a short gap in the connection.
- The kitchen display has an Order history: what was sold today (dish, amount, time; never a price), and a button "Sent back by guest" that books the dish as
  thrown away with that reason, linked to the entry. The same list is in the app under Stock, Order history, for front of house too: two new switches,
  "See what was sold today" and "Mark a dish as sent back by a guest", which owners, admins, managers and kitchen staff have, and any role of your own can be given.
- Managers may now see and pair screens (`device` read and write). Owners and admins already could.

## Earlier: built-in list of generic foods (allergen plan, phase 5)

- Looking up an ingredient now also searches a list of 324 generic foods that comes with the app (USDA FoodData Central, Foundation
  Foods, published 2025-12-18, public domain). It works without internet, a key or a request limit, shows first and says it is built in,
  and gives grams per ml and per piece where USDA weighed them. When both online services are off or down, the guess made after a recipe
  import falls back on it. It holds nutrition only: no allergens, so it can never make an ingredient "contain none". Not built, on purpose:
  a monthly Open Food Facts snapshot (only if offline use or heavy use asks for it) and CIQUAL (its licence is unconfirmed).

## Earlier: the back office (ADR 0029, phase 1)

- Allergen words follow John's review: "Incomplete" and "No allergens" in the fold-out row, "Not confirmed" on an unconfirmed line, "Not sure" for the diet lines, "not been checked for allergens yet" notices, "packaging" in the pack hints.
- A new place for running the business at `/admin/`: a sidebar and wide pages on a desk, a wrapping menu on a phone. It holds Team, Roles,
  Business options, Apps, the security log, Backups and Server settings, which moved there from the last tab of the phone app; People,
  Positions and Sites open in shift planning, and API tokens, the nutrition and invoice settings and Changes open where they were.
  Old links such as `#account/team` go to the new place. What you see depends on what your role may do.
- A new switch "Open the back office" (`backoffice enter`) is on for owners, admins and managers, and can be given to a role of your own.
  A manager sees only people, sites, their own tokens and sign-in, and the changes. The server decides, not the page.
- The last tab keeps what is yours: your account, password and 2FA, the look of the app, and a button to the back office.

## Earlier: allergen display, phase 4: the list of allergens

- With the allergen display on, Recipes has an "Allergens of ingredients" button. It lists every ingredient with its status (contains,
  checked and contains none, or not checked), who checked it and when, and where the list came from. Filter by status, or by an
  allergen ("contains milk", "checked, without gluten": an ingredient nobody checked is never "without"). Managers can open an
  ingredient to fix it; whoever may read reports can download the same list as a file. Nutrition per 100 g follows the person's own choice.

## Earlier: allergen display, phase 3: suggestions from Open Food Facts

- With the allergen display on, an ingredient with a product barcode has a "Look up allergens by barcode" button. It shows what Open Food
  Facts lists for that barcode (and says where it came from); "Use this list" only fills the form, and the list is saved, with its
  source, when you save the ingredient. A product without allergen entries reads "no allergens are listed there", never "none".
  Answers are kept for 30 days and used, marked old, when Open Food Facts cannot be reached.
- When a refreshed record lists an allergen your saved list lacks, the ingredient shows "allergens to re-check" and keeps your list
  until you look.

## Next: allergen display, phase 2: each person's choice to see nutrition

- While the allergen display is on, everyone chooses for themselves whether recipes and dishes show nutrition: a Show/Hide nutrition
  button under the allergens, and a choice among the personal settings on the last tab. The choice is kept per person, so it follows them
  to every phone. Until they choose, people who see costs get nutrition and cooks and kitchen help do not. Allergens are always shown.
  With the display off nothing changes.

## Next: allergen display, phase 1 (off until you turn it on)

- New switch under Admin, Business options: Allergen display. It is off, and while it is off nothing on any screen changes. When it is
  on: each recipe line shows whether it contains allergens, only may contain traces, was checked and has none, or was not checked; the
  allergens of a recipe or dish are one folded list that opens to show which ingredient brings each one in; and an ingredient says who
  checked its allergens, when, and where the list came from.
- A new permission, "Confirm that an ingredient contains no allergens", is held by owners, admins and managers and can be given to any
  role. While the display is on, only people with it can save an ingredient as containing none; anyone who may write recipes can still
  list what an ingredient contains. A list that was saved earlier says that who and when was not recorded.
- Read the allergen wording on the recipe and dish pages before turning it on.

## Next: restoring a lost purchase order

- Restoring a backup into a business that had lost only a purchase order said "Everything in this backup is already here" and put nothing back. It now puts the order back with its lines.

## Next: ingredient lines with words like "constructor"

- An ingredient line whose name is a word such as constructor or __proto__ could stop the recipe import. It is now read as a plain name.

## Next: a lost database connection no longer stops the server

- On PostgreSQL, an idle connection that the database or the network drops used to stop the server. It is now written to the log and a new connection is opened when needed.

## Next: record mep from the recipe

- A recipe's page has a "Record as mep" button for anyone who may count stock. The servings start at what the page shows (scaled or
  not) and can be changed; recording takes the ingredients off stock exactly as Take stock off does, and says what could not come off.

## Next: the Inventory app is called Stock, Prices buttons at the top

- The Inventory app is now called Stock (its heading, the phone's home-screen name, the switch under Admin, Apps). Its
  address `/inventory/` stays the same.
- Stock tab: "Keep track of an ingredient" now reads "Start tracking an ingredient" (and "Keep track of it" on Scan, "Start tracking it").
- Prices: Add an ingredient, Import an invoice, Vendors and Price changes sit under the title, no longer at the bottom of the list.

## Next: waste reason "Expired"

- The first reason offered when stock is thrown away is now "Expired" (was "Past its date"). A business that saved its own list keeps it; old records keep their words.

## Next: Back on an item's history page

- Inventory: the page with an item's history has a Back button at the top and the bottom. It returns to the screen the person came from, such as "A delivery came in".

## Next: clearer "Take stock off"

- Take stock off: "Made" is now called "mep" and offers recipes only; "Sold" offers menu items only; "Thrown away" still offers
  ingredients, recipes or menu items. The server refuses a recipe as sold and a menu item as made. The warning about
  recording the same food twice now sits right under the choices.

## Next: shift swaps and a calendar in Shifty

- Shifty: people can offer a shift to anyone who can do it, to a named colleague, or swap it for a colleague's; a colleague says
  yes, a manager agrees (and the checks still apply). Everyone gets a private calendar address to show their shifts in their
  phone's calendar; making a new one stops the old one.

## Next: email in Shifty

- Shifty can mail people when their roster changes and when days off are answered. An owner switches it on under Email,
  and each person can turn it off on My shifts. Needs a mail host (`SMTP_HOST` and the other `SMTP_` settings); invitations
  are mailed too when one is set. Mail that can't be sent is tried again, then listed for the owner.

## Next: clock-in and timesheets in Shifty

- Shifty: people clock in, break and clock out from their phone (My shifts); managers see a day board, correct times with a
  reason, mark absences, approve each week's hours and download approved hours as CSV; attendance counts per person.

## Next: fixes from the test guide

- A damaged picture read with Tesseract is an error for that picture; it no longer stops the server.
- A CSV invoice with `1.250` in Qty and `kg` in Unit is read as one and a quarter kilos, not 1250.
- Stock thrown away needs a reason on the server too, not only on the screens.
- A file with no invoice lines says so in the preview instead of showing an empty list.
- Barcode services: Test says "Testing…" and shows the result next to its own button (and as a pop-up); Up and Down are now "Ask earlier" and "Ask later", with a line saying the services are asked from the top down.
- Saving on the barcode, nutrition, backup and server settings pages now also shows its message as a pop-up, so it is seen when Save is at the bottom.
- Keeping track of an ingredient: the step of the plus and minus buttons is under "More options".
- The name of an item in the stock list opens its form (owners and admins), and saving returns to the list. A place in Places and items opens its items, with a pen to edit the place.

## 0.2.0: hardening

- A recipe page can be scaled: type the servings you need and the amounts, cost and what it makes follow; nothing is saved.
- A counted thing is shown as "piece" ("pc.") instead of "each"; what is stored is unchanged. Unit names can be translated one by one (README, "Translating").
- Updates keep a copy of the database first, and a failed update leaves nothing half done (phase 1).
- Backups say when they failed, and a backup is never made without the encryption a business chose (phase 1).
- A cook can add an ingredient by name; forms don't open before their data is there; a stock movement that is sent
  twice is recorded once; order suggestions count whole packs (phase 2).
- Only an owner starts a second business; the sign-in library's other organization routes are closed; sending a backup
  somewhere new asks for the password again (phase 3).
- Backups carry the price history; undo works after a column was added; a count with no amount and a stock use that
  can't be converted are refused with words (phase 4).
- Counts on the phone are saved in the order they were made and under the person who made them; counts the server
  refuses for good are shown, not retried for ever (phase 5).
- An invoice that repeats an applied one needs a yes; deposits, transport and credit lines are left out; "1.250 kg" is
  1.25 kg (phase 6).
- The server says once in its log when requests come through a proxy and `TRUSTED_PROXIES` is not set; the version and
  build are shown in the app (phase 7).
- The phone app has an icon and a manifest (no more missing-file errors on load, and it can be put on a home screen);
  a count or a move can say at most 10,000,000; saving a dish writes only the prices and parts that changed; each screen
  names the page; a closed or reloaded page asks first when a price, recipe or dish form has unsaved changes (phase 8).
