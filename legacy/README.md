# foodcost (Docker)

Recipes, price list, vendors and menu items with costing, scaling, unit conversion,
VAT and target food cost. One container serves the app and stores data in SQLite.

## Run

    docker compose up -d
    # open http://localhost:8080

This pulls the ready-made image `ghcr.io/jtmwi/foodcost:latest` (set `FOODCOST_IMAGE` in `.env` to pin a tag,
for example `ghcr.io/jtmwi/foodcost:1.0.0`, or another registry). To build it from this folder instead:

    docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build

Or without compose: `docker run -d -p 8080:3000 -v foodcost_data:/data -e SQLITE_PATH=/data/app.db ghcr.io/jtmwi/foodcost:latest`.

### Publishing the image (maintainers)

CI pushes the image to `ghcr.io/<owner>/foodcost` after all tests pass, for linux/amd64 and linux/arm64, on pushes to
a branch (tag = branch name, `latest` for `main` and `foodcost-app`, and a `sha-…` tag) and on version tags
(`git tag v1.0.0 && git push --tags` gives `1.0.0` and `1.0`). The first publish makes the package private:
on GitHub open the repository's **Packages → foodcost → Package settings → Change visibility → Public**,
otherwise `docker pull` needs `docker login ghcr.io` with a token that has `read:packages`.

Data is kept in the `foodcost_data` Docker volume (`/data/app.db`). Back it up while the app is stopped
(`docker compose stop`, copy the file, `docker compose start`); copying a running SQLite database can miss recent changes.

## External database (PostgreSQL)

Set `DATABASE_URL` and the app uses it instead of SQLite. It creates one table (`docs`)
on first start.

    docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d

Or point at an existing server: `DATABASE_URL=postgres://user:pass@host:5432/dbname`
(add `DATABASE_SSL=true` if the server requires TLS). Change the passwords in
`docker-compose.postgres.yml` before real use.

## Accounts and roles

Everyone signs in with a username and password. On the first start an admin account is
created from the `.env` file (`ADMIN_USER`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `ADMIN_EMAIL`). If the
password is empty a random one is printed once in the logs (`docker compose logs app`). The `.env` file is only
read while there are no users; keep it private, and don't commit it. You can sign in with the username or the email. Sign in, then add people on
the **Users** tab (admins) and change your own password on the same tab.

| Role | Can do |
|---|---|
| Admin | Everything, plus add, edit, deactivate and delete users and reset their passwords |
| Manager | View and edit recipes, price list, vendors and menu items, including costs |
| Cook | View, create and edit recipes. Cannot delete recipes. Never receives prices, costs, vendors or menu items |
| Viewer | Read-only access to everything, including costs |

Roles are enforced by the server, not just hidden in the page: a cook's browser is never sent
prices, and a cook's saved recipes get their prices from the server's price list.

Safety rules: you can't change your own role, deactivate or delete yourself, or remove the last
active admin. Deactivating a user, deleting one or setting a new password signs them out
everywhere. Passwords are stored as scrypt hashes, sessions expire after 12 hours of inactivity,
and repeated failed sign-ins are slowed down.

Locked out? Reset any account from the command line:

    docker compose exec app node server.js reset-password <username>

## Two-factor sign-in and login throttling

Every account can turn on two-factor sign-in under Account → Security: enter your password, scan or type the key into an authenticator app (any TOTP app: 6 digits, 30 seconds), confirm with a code, and keep the ten one-time recovery codes that are shown once. From then on the login page asks for a code after the password; a recovery code works once instead. A code can be used only once. Turning it on signs out your other sessions. The secret is stored sealed (`SECRET_KEY` or `<data dir>/.secret`, see "Keys and secrets"); History records that 2FA was turned on, off or reset, never a secret.

Locked out? An admin can reset a user's 2FA in Account → Users, or run `node server.js reset-2fa <username>` on the server.

Failed sign-ins are counted in the database (table `throttle`, keys hashed): 5 per address and user name, 30 per address, in 10 minutes. Restarting the app no longer clears the counters.

## Supply chain

GitHub Actions are pinned to commit SHAs. The workflow `dependency-scan` runs weekly (and on demand) with `npm audit` and a Trivy image scan. The Dockerfile pins `node:24-alpine` to an image digest. To update Node, get the new digest with `docker buildx imagetools inspect node:24-alpine` and replace it.

## Turning sign-in off (for example behind Pangolin)

If access is controlled elsewhere, sign-in can be switched off in two ways:

- **Web UI:** Users tab → Settings → untick *Require sign-in*, pick the role everyone gets, save (admins only).
- **Environment:** `DISABLE_LOGIN=true` in `.env` (and `OPEN_ACCESS_ROLE=`). This overrides the web setting and locks it.

While sign-in is off, anyone who can reach the app is treated as the chosen role (default Manager:
edit everything, no user management). Accounts still exist: open `/login` (or press **Sign in**) to
use your own account, for example as admin to manage users and settings. Make sure the app's port is
not reachable except through your proxy, because the proxy is then the only protection.

## Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_USER`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `ADMIN_EMAIL` | `admin`, random | First admin account (only used while there are no users) |
| `COOKIE_SECURE` | `false` (`true` in `.env`) | `true` when served over HTTPS |
| `DISABLE_LOGIN` | `false` | `true` turns sign-in off for everyone (see above) |
| `OPEN_ACCESS_ROLE` | `manager` | Role everyone gets while sign-in is off |
| `TRUST_PROXY` | `false` | `true` behind a reverse proxy |
| `PROXY_HOPS` | `1` | with `TRUST_PROXY`, how many proxies append to `X-Forwarded-For`; the client address is taken that many entries from the right (anything the client sends itself is ignored) |
| `SESSION_HOURS` | `12` | Session length |
| `PORT` | `3000` | Port inside the container |
| `SQLITE_PATH` | `/data/app.db` | SQLite file |
| `DATABASE_URL` | unset | `postgres://...` switches to PostgreSQL |
| `DATABASE_SSL` | unset | `true` for TLS to PostgreSQL |
| `UPCITEMDB_KEY`, `GOUPC_KEY`, `BARCODELOOKUP_KEY` | unset | API keys for barcode services (or enter them in the app, see Inventory) |
| `OFF_BASE`, `OFF_SEARCH_BASE` (nutrition search), `UPCITEMDB_BASE`, `GOUPC_BASE`, `BARCODELOOKUP_BASE` | the services' own addresses | Replace a service's base address (a mirror, or a test server) |
| `USDA_API_KEY` | `DEMO_KEY` | Key for USDA FoodData Central nutrition lookups (free, https://fdc.nal.usda.gov/api-key-signup). The shared DEMO_KEY allows about 30 searches an hour. An admin can also enter it in the app. |
| `USDA_BASE` | USDA's address | Replace the USDA address (a mirror, or a test server) |
| `BACKUP_DIR` | next to the database, `backups/` | Where backup files are kept on the server (keep it on the `data` volume) |
| `BACKUP_TIME` | `02:30` | Time of the nightly backup (server time), or `off` |
| `BACKUP_KEEP` | `14` | Number of nightly backups kept |
| `SECRET_KEY` | generated file `.secret` next to the database | Key used to encrypt the keys and passwords of external backup locations. Set it in `.env` to keep it off the data volume. |
| `BARCODE_ALLOW_PRIVATE` | `false` | `true` lets barcode services and the custom API use addresses on your own network |

## Import and export

The **Data** tab (managers, admins and viewers; viewers can export only) imports and exports ingredients, recipes and menu items as `.xlsx` or `.csv`.

- Every section has a **template** to download (with example rows and an Instructions sheet), an **export** and an **import**. Exports use the same layout as the templates, so an exported file can be edited in Excel and imported again.
- Imports show a preview first (new items, items that will be replaced, lines that will be skipped and why) and change nothing until you press Import. An item with the same name is replaced.
- Import in this order: ingredients, then recipes (prices come from the price list by ingredient name), then menu items (which can use recipes).
- **Cost report** (managers, admins and viewers; never cooks): at the bottom of the Data tab, pick Recipes or Menu items and download a `.csv` (it follows the CSV format choice above) or print a sheet. Each row has cost, per-serving cost or food cost % and margin, the allergens it contains or may contain, and a ⚠ when some ingredient has no price. The same data is at `GET /api/v1/reports/costs?of=recipes|menu&format=json|csv[&sep=semi]`.
- **CSV format**: choose comma or semicolon. Excel in many European regions opens and saves CSV with semicolons and decimal commas; both are read correctly.

| Data | Columns |
|---|---|
| Ingredients | Name, Price, Pack size, Unit, Category, Vendor, SKU |
| Recipes | Recipe, Servings, Ingredient, Amount, Unit (one row per ingredient line) |
| Menu items | Menu item, Category, Net price, Gross price, VAT %, Target food cost %, Type, Component, Amount, Unit (one row per component; Type is Ingredient or Recipe) |

## Photos and method

Each recipe has a **Photos** gallery (up to 12; the first is the main photo, the star makes another one the main photo) and a numbered **Method** with optional photo per step. Tap a picture to see it full screen. On a phone, "Add photos" offers the camera or the photo library.

- Photos are shrunk in the browser (at most 1600 px on the long side, JPEG) before they are uploaded, so phone photos of several MB become a few hundred KB.
- Pictures are stored in the database (the same SQLite file or PostgreSQL database as everything else), so backups include them. Only real JPEG, PNG and WebP files are accepted.
- Cooks, managers and admins can add and change photos and steps; viewers can look at them. Photos and steps are not part of the CSV/Excel recipe files, but importing a recipe with the same name keeps its photos and steps.
- A picture that no recipe uses any more (removed photo, deleted recipe, abandoned upload) is deleted automatically after 24 hours.
- Optional environment variables: `IMAGE_MAX_MB` (largest accepted upload, default 6), `IMAGE_GRACE_MS` (how long unused pictures are kept, default 86400000).
- Printing a recipe page (Ctrl/Cmd+P) leaves out the buttons and menus, so it works as a printable recipe card.

On a phone the price list is a list of cards: the name, the price (with its pack) and two badges (priced or not, nutrition set or not). **Details** opens category, vendor, SKU, group and nutrition.

## Ingredient groups

Group the same or similar ingredients (two brands of flour, tinned and fresh tomatoes) by typing the same **Group** name on them in the Price list, or in the Group and Default columns of the ingredients file. The ★ on a row (or **Costed with** under Groups) chooses the default: the item recipes are costed with.

- A recipe or menu line that names the group (for example "Tomato") is costed with the default, so changing the default re-prices every such line. A line that names one specific ingredient keeps that ingredient. **Use in recipes and menus** switches the lines that name a member over to the group.
- Tap or click the ingredient field of a recipe or menu line and a list shows every ingredient in its group with vendor and price per kg, l or each. Green (and "cheaper x%") is cheaper than what the line is costed with now, red (and "dearer x%") is dearer. Choosing one fills the line; choosing the group row makes it follow the default again. Start typing and the normal suggestions take over.
- Cooks never see prices or vendors: they can pick the group by name, and the server prices their lines from the default.
- A group name can't also be an ingredient name. Deleting a group keeps its ingredients; deleting the default ingredient makes another member the default.

## Nutrition

Every ingredient can carry nutrition values per 100 g: energy, fat (of which saturates), carbohydrate (of which sugars), fibre, protein and salt. Recipes and menu items add them up.

- **Price list → 🥗** on an ingredient opens the editor. **Look it up** searches **USDA FoodData Central** and **Open Food Facts** (a European, open, collaborative database; mostly packaged products) and shows the values per 100 g; **Use** fills the form, you check the numbers and **Save**. You can also type them in from a package. The source is remembered with the values.
- **Grams per ml** and **grams per piece** let recipe lines in cups, spoons, litres or "each" count (an egg is 50 g, a cup of flour is about 125 g). USDA's household portions fill them in when it lists them. Without them those lines are left out and listed.
- A **recipe** shows nutrition per serving and for the whole recipe, scaled with "Scale to (servings)". A **menu item** shows nutrition per portion, including recipes used in it (per serving, times the servings used). Group lines use the group's default ingredient. Lines that can't be counted (no values, no density, no piece weight) are listed under the table, and a `*` marks a value that is too low because some counted ingredient lacks it.
- Cooks and viewers see nutrition (no prices); only managers and admins edit it and search. Admins set a personal USDA key under **Database settings** in the editor (or `USDA_API_KEY`). Searches run from the server, never the browser.
- REST API: `nutrition` on ingredients, `GET /recipes/{id}/nutrition`, `GET /menu-items/{id}/nutrition`, `GET /nutrition/search`. The values are estimates from database averages. They are not a legal nutrition label.
- Nutrition isn't part of the Excel price import or export yet.
- The databases can't be reached from this project's CI; `node ci/nutrition_test.js` checks the parsing and the maths against stand-in servers, and `python3 ci/nutrition.py <url> <admin> <password>` runs the API and browser tests on a fresh instance.

**Testing connections.** Every outside service has a test button that reports success with the time it took, or the exact error: Mealie (Import screen), USDA FoodData Central and Open Food Facts (Nutrition → Database settings, which can try an unsaved USDA key) and each barcode service (Inventory → Barcode services; settings typed in the form are tried without saving). API: `POST /api/v1/nutrition/test`, `POST /api/v1/inventory/providers/{id}/test`, `POST /api/v1/import/mealie/test`.

## Allergens and dietary tags

- **Price list → Allergens** on an ingredient opens an editor with the 14 allergens that must be declared in the EU (cereals containing gluten, crustaceans, eggs, fish, peanuts, soybeans, milk, tree nuts, celery, mustard, sesame, sulphites, lupin, molluscs). Each is *Not in it*, *Contains* or *May contain traces*. There are also *Vegetarian* and *Vegan* tags (vegan implies vegetarian). **Save as reviewed** with everything on *Not in it* records that the ingredient has none of the 14; an ingredient nobody has reviewed is **unknown**.
- **Recipes and menu items** show what they contain, what they may contain and their dietary tags, rolled up from the ingredients and sub-recipes (groups use their default ingredient). Unknown ingredients are listed by name and **never counted as free**: a dish with one is not vegan and not "free from" anything until that ingredient is reviewed.
- **Menu → Allergen sheet** lists every menu item (or every recipe) in a table with ● contains, ○ may contain, ? unknown and – none. *Free from* and *Diet* filters keep only dishes that are definitely free; dishes held back because an ingredient has no allergen data are counted. **Print** gives a plain black-on-white sheet. On a phone the table becomes cards.
- API: `allergens` on ingredients (`{contains, mayContain, dietary}`, `null` = not reviewed), `GET /allergens`, `GET /recipes/{id}/allergens`, `GET /menu-items/{id}/allergens`, `GET /allergens/sheet?of=menu|recipes&freeFrom=milk,eggs&diet=vegan`. Cooks can read a recipe's allergens. The maths is in `public/allergen-calc.js`, used by the page and the server.
- This is a helper for your own records, based on what you enter for each ingredient. Check supplier labels, and tell a customer who has an allergy what is in a dish.

## Importing recipes (Mealie and web pages)

The **Recipes** tab has three panes like a mail client: buttons on the left, the recipe list (with search, servings and cost per serving) in the middle, and the selected recipe on the right with its cost on top. Nothing is open until you select a recipe.

The **⬇ Import recipes** button above the recipe list (admins and managers) reads recipes from a Mealie server or from web pages, shows how every ingredient line was understood, and only saves once you press **Import**.

- **Mealie**: an admin enters the address and an API token under *Connection to Mealie* (token: in Mealie, your profile → API Tokens). Use the address foodcost can reach directly, for example `http://192.168.1.9:9925`. That one configured host may be on a private network; an address behind a login portal such as Pangolin would ask for a sign-in before the token is looked at. The token is stored on the server and is never shown again. Pick recipes from the list (recipes imported before are tagged); servings, steps, ingredients (Mealie's own quantity, unit and food, or its text when a line wasn't parsed), the picture and the nutrition Mealie holds are brought over.
- **Web pages**: paste recipe page addresses (one per line, up to 25). Pages must contain schema.org `Recipe` data (JSON-LD), which almost every recipe site does; pages that build the recipe in the browser or block automatic readers can't be read. Web addresses on private networks are refused unless `BARCODE_ALLOW_PRIVATE=true`.
- **Ingredient lines** are split into quantity, unit and name: fractions (`1½`, `1 1/2`), ranges (averaged), `2 x 400 g`, `1 (14 oz) can`, English and Dutch units (`el`, `tl`, `dl`, `gram`, `eetlepel` …); a pinch is about 1/16 tsp and is marked approximate. Names are matched to your price list (exact, then close: plurals and words like *fresh* or *large* are ignored). In the review you can change the quantity, unit and ingredient of every line, accept one of the close matches shown, or leave a name as it is: **new** names are added to the price list **without a price**, so give them one to get costs.
- **Pictures**: one picture is attached automatically. When a page offers several, thumbnails are shown and you choose one (or *No picture*) before importing; the others are deleted.
- **Cost and nutrition**: recipes are costed from the price list as usual. The nutrition a source states per serving is kept as a reference next to the figures worked out from your ingredients. Tick *Look up nutrition for the new ingredients* to fill them from USDA (then Open Food Facts) with the first good match; these are shown afterwards to check. Dutch names are often not found in USDA.
- Roles: admins and managers import; admins set the Mealie connection. REST: `/api/v1/import/*` (see `/api-docs`). `node ci/import_test.js` tests it against stand-in Mealie, recipe-site and USDA servers.
- Checked against Mealie's published OpenAPI description (recipe, ingredient, unit, food, nutrition and paging fields). Not tested against a live Mealie server or live recipe sites from this project's CI.

**Remembered matches.** When you confirm or correct which price-list ingredient an imported line means (for example "chopped tomatoes" → "Tomatoes"), foodcost remembers it and applies it first on later imports ("matched from an earlier import" under the line). Choosing a new ingredient for the line forgets the old match. "Forget them all" on the review screen (or `DELETE /api/v1/import/learned`) clears the memory.

## Inventory

The **Inventory** tab tracks what you have, where, and warns you when it runs low.

- **Stations** are the places where food or drinks are prepared, such as the kitchen and the bar. Each has its own **locations** (a real shelf, fridge or room), its own stock, its own minimum levels and its own shopping list, so stations that don't order together or from the same vendor stay apart. Manage them under **Stations & locations**.
- **Add ingredients** to a location (they must be in the price list). The same ingredient can be in several locations and stations; the tab shows each location and the total. Stock is counted in the ingredient's own unit (starts as its price unit; change it under **More**).
- **Filter** by station, location, category, vendor or text (name or barcode), or show only what is low. **Select** rows or **Select all**: a selected row shows **−**, the number and **+** for each location (type a number to set it; the step size is adjustable). With rows selected you can also set a **minimum** for all of them at once or **print barcodes**.
- **Minimums** are per ingredient and per station. When the stock in a station drops below its minimum the row turns red, the Inventory tab shows a badge, and a banner lists what is low. **Shopping list** shows what to order to get back to the minimum, grouped by station and then vendor; filter it by station, vendor, category or name, then copy or print what is shown.
- **Scan**: choose where the stock goes and whether a scan adds, removes or sets the count. Use a USB or Bluetooth scanner (it types the number and Enter), the phone's camera (needs https or localhost), a photo of the barcode, or type the number. A known barcode changes the stock. An unknown one is looked up in your **barcode services**; you can link it to an existing ingredient or create the ingredient (name, price, pack size filled in from the lookup when it was found).
- **Your own barcodes**: **More → Create my own barcode** makes an in-store EAN-13 (starting with 2, so it never clashes with a product code) for things that have none or aren't found anywhere. **Print barcodes** (selected rows, or **Print label** on one ingredient) draws labels with the name, in as many copies as you like.
- **Barcode services** (admins): Open Food Facts (free, no key, on by default), UPCitemdb (works without a key with a small daily limit), Go-UPC and Barcode Lookup (need a key), and a **custom** API: any JSON service, given as an address with `{code}`, an optional header, and the paths of the name, brand, size and category in its answer. They are asked in the order listed until one knows the code. Keys are stored on the server and shown masked. Lookups go out from the server, never from the browser, and addresses on private networks are refused unless `BARCODE_ALLOW_PRIVATE=true`.
- **Made a recipe?** At the bottom of a recipe, choose the station and how many servings you made, **Preview**, then **Make and update inventory**. The amounts are scaled, converted to each ingredient's stock unit (a group line uses the group's default ingredient) and taken from that station's locations. Shortages are shown first and stock never goes below zero. **Undo** puts it back. Ingredients that aren't tracked are skipped.
- Roles: cooks can count stock, scan and make recipes (without seeing vendors); managers also manage stations, locations, minimums and units; admins also set up barcode services; viewers can look.
- Everything is also in the REST API under `/api/v1/inventory` (see `/api-docs`).
- Lookups can't be tested against the real services from this project's CI; `node ci/barcode_test.js` checks each service's parsing against stand-in servers, and `python3 ci/inventory.py <url> <admin> <password>` runs the inventory tests on a fresh instance.

## REST API

Everything the app does with ingredients, groups, vendors, recipes, menu items, costs, nutrition and the inventory is available as a JSON API at `/api/v1`, for scripts, spreadsheets and other apps. Open `/api-docs` in the app for the interactive documentation (with "Try it" buttons) or fetch `/api/v1/openapi.json` for the OpenAPI 3 description, for example to generate a client.

1. Sign in, open the **Account** tab and create a token under **API access**. Choose *Read only* or *Read and write* and an expiry. The token is shown once; revoke it there at any time.
2. Send it as `Authorization: Bearer fc_...`.

```
curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/ingredients?q=tomato
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"items":[{"ingredient":"Tomato","quantity":800,"unit":"g"}],"servings":4}' http://localhost:8080/api/v1/cost
```

- A token acts as the user who made it, with that user's role (a cook never sees prices, costs or vendors) and never more than its own scope. It stops working when it is revoked or expires, or when the user is deactivated or deleted. Tokens are stored hashed. Only `/api/v1` accepts tokens; user management and settings stay in the app.
- Recipe lines: `yieldPercent` (1-100, the usable share of what you buy; 80 means a fifth is lost in trimming or cooking, so the cost and the stock used are 25% higher) and `recipeId` (a sub-recipe line: `quantity` servings of another recipe). A recipe can't use itself or a recipe that uses it. Costs, nutrition, price-change impact and "I made this" stock deductions all follow sub-recipes.
- Resources: ingredients (with bulk upsert), groups (default ingredient, "use in recipes and menus"), vendors, recipes (steps, photos, `/cost` with scaling), menu items (`/cost` with food cost %, margin and suggested price, plus default VAT and target), a stateless `/cost` calculator, `/export` of everything, and picture upload and download.
- Lists are paged (`limit` up to 200, `offset`) and filterable. Errors are `{"error": "..."}` with a fitting HTTP status. Renaming an ingredient or group also renames it in recipes and menu items unless you pass `updateReferences=false`.
- `python3 ci/api.py <url> <admin> <password>` runs the API test suite against a fresh instance.

## Notes

- There is one shared data set, and each save replaces a whole item (a recipe, the price list, the
  vendor list or the menu). If two people edit the same thing at the same time, the later save wins,
  and changes made by others appear after a page reload.
- Use HTTPS (for example a reverse proxy) if the app is reachable beyond your own network, and set `COOKIE_SECURE=true`.
- Excel/CSV import uses SheetJS 0.18.5 (Apache-2.0), which is bundled in the image under `public/vendor/`, so imports work offline and nothing is loaded from the internet.
- Other databases: `server.js` talks to storage through four functions (`list`, `put`, `del`, `ping`),
  so adding MySQL or similar is a small change in `openStore()`.


## Appearance (light and dark, colours, logo, icon)
- **Theme button** (🌓 in the header) cycles Automatic, Light and Dark for the whole app. The choice is remembered per browser. **Account → Appearance** has the same choice as radio buttons.
- **Admins** can also set, for everyone: the app name, a logo (header and sign-in page), an icon (browser tab and home screen, square PNG of at least 192 px) and the colours for light and dark separately. Colour changes preview live on the page and are only kept when you press **Save**. You get a warning when text would be hard to read. A logo or icon can be uploaded or fetched from a web address (a picture, or a page that names one through `apple-touch-icon` or `og:image`). SVG and .ico files are not accepted. Fetching refuses private addresses unless `BARCODE_ALLOW_PRIVATE=true`.
- The look is stored in the database (`settings` table) and served from `/theme.css`, `/brand/logo`, `/brand/icon` and a generated web manifest; none of these contain private data, so the sign-in page can use them.

## Backup and restore
Admins only: **Account → Backup**.
- A **nightly backup** runs at `BACKUP_TIME` (and at start-up if today's is missing); **Back up now** makes one by hand. Each backup is one zip file (`.zip`, older `.json.gz` files can still be restored) with all recipes, prices, vendors, menu, inventory, settings and pictures. Files stay on the server (in `BACKUP_DIR`, mode 0600) and can be **downloaded** at once. Tick *include logins* to also save password hashes; sessions and API tokens are never saved.
- **Restore** (from a server file or an uploaded one) first compares the backup with what you have now and lists every ingredient, group, vendor, menu item, recipe and setting that differs. Choose *merge* (keep what is not in the backup) or *replace*, set a default (current or backup) and pick a version per item. A **safety copy** is made before anything is changed, and the restore runs as one transaction.
- Sign-in settings, sessions and tokens are never replaced; users are only added when missing.

### External locations
Under **Other places to keep backups** an admin can add:
- **S3-compatible storage**: Amazon S3, MinIO, Backblaze B2, Wasabi, Cloudflare R2, Oracle's S3 API… Needs the address (empty for Amazon), region, bucket, an access key and a secret key. Use a key that can only reach that bucket.
- **WebDAV**: Nextcloud, ownCloud, a NAS… Folder address, user name and password (an app password is best). The folder is created when missing.
- **Azure Blob Storage**: the container address with a SAS token (create it in the portal with read, write, list and delete rights). Paste the whole address; the token is split off and stored encrypted.

**Test connection** lists the place, writes a small file, reads it back and deletes it. With *Copy every new backup here automatically* each nightly and manual backup is copied after it is made (a failing place never stops the backup; the result is shown per location), and *Nightly copies to keep* thins out old nightly files there (other files are never touched). **Browse** lists the backups stored there; you can restore from one (with the same comparison as above), download it, copy it to this server, delete it, or copy a server backup there.
Keys and passwords are encrypted on the server and are never part of a backup or shown again. Addresses on private networks (a MinIO or NAS on your own network) are refused unless you tick *This server is on my own network* for that location. Backups are not encrypted at the remote place: use the storage service's own encryption, and keep the bucket private.

### Encryption (optional)
**Account → Backup → Encryption**: set a passphrase (at least 8 characters) and every new backup is encrypted (AES-256-GCM, key derived with scrypt), on the server, in downloads and in the copies sent to other places. Backups made earlier stay as they were. The server keeps the passphrase encrypted so the nightly job can run, and uses it to open encrypted backups; on another server (or after changing it) you are asked to type the passphrase when you open a file. **There is no way to recover a backup without its passphrase.** The passphrase is never part of a backup. Turning encryption off only affects new backups.

## History and undo
**History** (admins and managers) lists every change to ingredients and prices, groups, vendors, the menu, recipes and the inventory setup (stations, locations, units, minimums, barcodes): who, when, and a readable summary such as “Butter: price 4 → 4.6”. It covers changes made in the app, through the REST API (marked *API*), by imports (*Import*) and by undo itself (*Undo*). Stock counts, scans and “make” are not listed (the inventory keeps its own log); a restore from a backup is one entry.
- Filter by person, type (ingredients and prices, recipes, menu, vendors, groups, inventory setup, deletions, imports) or name; **Export CSV** downloads what the filters show.
- Changes made in one save (a bulk delete, a rename that updates recipe lines, an import) are one entry with a count. **Undo** puts the old values back, as one step for the whole entry; the undo is logged too, so it can be undone (redo). A deleted recipe is restored with all its lines and steps (its pictures are only kept for as long as the usual picture clean-up allows, 24 hours after the recipe was deleted).
- Undo is refused when the same item has changed again since: the message names it, and you undo the later change first. After an undo the page reloads so every screen shows the restored data.
- Admins: **History settings** sets how long history is kept (default 180 days; 0 = forever) and whether cooks may open a collapsed list of their own recipe edits (Account tab). Cooks otherwise cannot see the history, and viewers never can.
- The log is written when a document is saved, not in the same database transaction; a failure to write a log row never blocks a save. Backups do not contain the history.

## Price history, price changes and alerts
Built from the change log (see History), so nothing is stored twice; managers, admins and viewers see it, cooks never do.
- **Price history**: the 📈 button next to a price in the Price list shows every price that ingredient has had (date, price, vendor, who changed it) and a small chart of the price per kg, l or piece, so a change of pack size compares fairly. A series starts at the first price the log knows (for ingredients that existed before the log, the value before the first logged change); renamed ingredients keep their history.
- **Price changes** (button above the ingredient list): ingredients whose price changed in the last 7, 30 or 90 days, biggest change first, with a filter “rose by at least X %”.
- **Alerts**: ingredients that rose by the alert level (default 10 %, admins change it in the Price changes view) or more in the last 30 days give a red badge on the Price list tab and a red ▲ on the recipes and menu items that use them (hover for the ingredients). The alert is about price rises; the existing food-cost % and target shown on menu items still tell you whether the margin is under target.
- **Cost trend**: open *Cost trend* under the cost of a saved recipe or menu item to see the cost per serving or portion over the last 180 days, re-costed with the prices that were valid then, and which ingredient moved it most. A line that names a group uses today's default ingredient of that group at every date.
- REST API: `GET /ingredients/{id}/price-history`, `GET /price-changes?days=&minPercent=`, `GET /price-alerts`, `PUT /price-alerts/threshold` (admin), `GET /recipes/{id}/cost-trend`, `GET /menu-items/{id}/cost-trend`.
- History only goes back as far as the change log (180 days by default): before the feature there is no history, and the first point of an older ingredient is the price it had before its first logged change.

## Invoices and delivery notes (price updates)
Managers and admins: **Prices → Import invoice**. Pick a PDF, photo, scan, CSV or Excel file, the supplier, and a reader:

- **Built-in** (default): CSV, Excel and PDFs that contain text. Nothing leaves the server.
- **Tesseract OCR**: photos and scanned PDFs, read on the server. It is not installed by default. An admin switches it on in the import screen's *Reader settings*, or you set `FOODCOST_OCR=tesseract`. It is then installed into the data folder (`<data>/ocr`, needs the npm registry once).
- **AI reader**: best for photos. An admin saves an Anthropic or OpenAI key in *Reader settings* (stored encrypted); the invoice is then sent to that provider. It only appears once a key is saved.

Lines are matched to the price list by article number, by an earlier import from the same supplier, or by name; check and edit them, optionally VAT-free, and use *Preview the effect first* for a dry run. Applying writes one change-log batch (source "Invoice", one undo) and shows the ingredients with new prices, the recipes (cost per serving) and menu items (cost, margin as amount and percent) affected. Lower cost and higher margin show green, higher cost and lower margin red. Original files and results are kept in the `invoices` table (not part of backups). API: `/api/v1/invoices`. `INVOICE_AI_BASE` redirects AI calls (tests only). Readers were tested against stand-in services, so try your own invoices.

**Compare suppliers** (in the same screen, `GET /api/v1/invoices/suppliers`): each applied invoice that has a supplier name records what it charged per kg, litre or piece. The comparison lists, per ingredient, the latest price from each supplier, cheapest ticked, with the gap between dearest and cheapest. Only ingredients priced by two or more suppliers appear (`?all=1` lists the rest). Invoices applied before this feature carry no prices and are not counted.

## Keys and secrets: what to back up separately
Stored secrets (backup-location keys, the invoice AI key, the backup passphrase) are encrypted with `SECRET_KEY`, or with the file `.secret` in the data folder when `SECRET_KEY` is not set. Backups leave these settings out on purpose. Keep `SECRET_KEY` (or `.secret`) somewhere safe outside the server: if it is lost, those secrets cannot be read and must be entered again. A lost backup passphrase means that encrypted backup cannot be restored.

## Security headers and compression
Pages and scripts are sent gzip-compressed when the browser accepts it. With `COOKIE_SECURE=true` (HTTPS) the app also sends `Strict-Transport-Security`.

## Developer commands
`npm run check` syntax-checks every script. `npm test` runs all Node suites (each starts its own server; `SKIP_OCR=1` is the default there so Tesseract is not downloaded). `node ci/upgrade_test.js` opens databases written by five older versions of the app (from the git history) with the current code. `npm run test:ui` runs the browser suites (`pip install playwright openpyxl`, `playwright install chromium`): each suite gets its own server and empty database, four at a time (`--jobs N`, `--only`, `--skip`); set `PG_ADMIN_URL=postgres://user:pw@host/postgres` to run them on PostgreSQL, one database per suite.

## Edit conflicts
Every document has a version (its last-saved time). The page sends the version it loaded with each save, and the server refuses the save (409) when someone else, or the REST API, an import, an invoice or an undo, saved the document since. The person sees a banner naming who saved last, with *Reload the latest version* or *Keep my version and replace theirs*. Scripts that save without a version header behave as before. Saves of one document are applied one at a time. The price list is saved differently: the page sends only the ingredients and groups it changed, each with the value it loaded, and the server refuses only the ones someone else changed meanwhile (the banner names them). Two people editing different ingredients never clash. There is no data migration: the price list is still one document.

## Audit trail for settings
History also records, by who and when, changes to users (added, role, activated or deactivated, password reset, deleted), the sign-in setting, backup locations and the backup passphrase, and the invoice readers (Tesseract on or off, AI key saved or removed). Keys and passwords are never written to it.

## Bulk edit in the price list
Tick ingredients in the Price list; the bar above the list offers *Delete* and, next to it, **Set vendor**, **Set category**, **Set group**, **Set pack unit** (the price stays as it is, so check it) and **Mark as having no price**, applied to every ticked ingredient at once. One action is one save and one History entry, so one undo reverts it.

## Checking the external services against your own setup
The automated tests use stand-in servers, so they cannot prove that your real Mealie, S3, WebDAV, Azure, USDA or barcode accounts work. `ci/live-check.js` does that against a running app, using the same "Test" calls as the buttons in the screens. It saves nothing and never prints secrets.

1. Copy `ci/live-check.example.json` to `ci/live-check.json` (git-ignored) and keep only the services you use.
2. Run `FC_URL=http://localhost:3000 FC_USER=admin FC_PASS=... node ci/live-check.js` (add `FC_CODE=123456` if two-factor is on). The account must be an admin.
3. Each service prints PASS, FAIL (with the reason) or SKIP. A FAIL about a private address means the service is on your own network: allow it in the screen's settings first.

Not covered by the script, because they need your eyes: a real restore from each backup location (Account → Backup → pick a file → Compare → Restore into a scratch copy), an invoice photo through Tesseract or the AI reader (Prices → Import invoice, check the preview), and one Mealie import with pictures.
