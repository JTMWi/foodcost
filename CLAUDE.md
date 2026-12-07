# foodcost

Dockerized recipe and menu food-cost web app. Node 24, SQLite by default or PostgreSQL (`DATABASE_URL`). No build step, no framework.

## Layout
- `server.js`: HTTP server, DB adapter (node:sqlite or pg; `?` placeholders are converted to `$n`), accounts, sessions, roles, images, API token auth, the app's internal `/api/docs` key/value API.
- `api.js` and `openapi.js`: public REST API at `/api/v1` and its OpenAPI 3 description. Reads and writes the same documents as the UI.
- `public/index.html`: the whole UI, one file of vanilla JS (event delegation, `esc()`, `key()` = trim + lowercase, `num()` accepts comma decimals). Also `login.html`, `api-docs.html`, manifest, icons, `vendor/xlsx.full.min.js` (SheetJS 0.18.5, bundled on purpose, never load from a CDN).
- `inventory.js` (registered from `api.js` with the same helpers) and `barcode.js`: stations, locations, stock, minimums, barcodes, scan, "make" deductions, low-stock report, and the barcode-service client (Open Food Facts, UPCitemdb, Go-UPC, Barcode Lookup, custom JSON API; server-side only, private addresses refused). `public/inventory-ui.js` is the Inventory tab and the recipe "Make" panel; `vendor/JsBarcode.all.min.js` and `vendor/zxing.min.js` draw and read barcodes (bundled, loaded on demand).
- `nutrition.js` (registered from `api.js`): USDA FoodData Central and Open Food Facts lookups (server-side; OFF text search is search.openfoodfacts.org, the legacy cgi/search.pl is closed to anonymous callers; checked live), settings (`_nutrition` doc), recipe and menu nutrition endpoints. `public/nutrition-calc.js` is the one copy of the nutrition maths, loaded by the browser and `require`d by the server; `public/nutrition-ui.js` is the Price list editor and the recipe and menu panels.
- `importer.js` (registered from `api.js`): recipe import from Mealie (REST, API token, one host allowed on a private network via `getJson`'s `allowHost`) and from web pages (schema.org JSON-LD), the ingredient-line parser (English + Dutch units), the price-list matcher, `preview` (nothing saved; candidate pictures are staged in `images` and tracked in the reserved `_import` doc, purged after 24 h) and `commit`. `public/import-ui.js` is the import screen (`#im`, button `#imp`); after a commit it reloads `book`, `groups`, `recipes` from `/api/docs`.
- `brand.js` (registered in `server.js`; public routes before sign-in, admin routes next to `/api/settings`): app name, logo, icon and colours in the `settings` table (keys `brand`, `brand_logo`, `brand_icon`); serves `/theme.css` (CSS variables for light/dark, linked after the page's own `<style>`), `/brand/logo`, `/brand/icon`, `/api/brand`, a generated manifest and the icon files. `public/appearance-ui.js`: theme button, Account → Appearance sub-tab, live preview (`#apprev` style). Mode is `localStorage rc:theme` → `data-theme`.
- `ci/`: `brand_test.js` (no server needed), `appearance.py` (UI), `import_test.js` (end to end against stand-in servers; starts its own app servers, needs Node 24), `import.py` (import screen, preview stubbed in the browser), `nutrition.py` (API + UI), `nutrition_test.js` (parsing and maths against stand-in servers), `inventory.py` (inventory API + UI), `barcode_test.js` (services against stand-in servers), `smoke.py` (API + restart persistence), `ui_full.py` (Playwright click-through, about 196 checks), `groups.py` (groups, dropdown, token UI), `api.py` (REST API and tokens). `.github/workflows/docker.yml` runs them on SQLite and PostgreSQL.

## Data model
Everything is a JSON document in table `docs`: `_prices` `{book, groups}`, `_vendors`, `_menu` `{list, target, vat}`, and one document per recipe. `_import` `{mealie:{url,token}, staged}` (holds the Mealie token; never exposed) and `_inventory` `{stations, locations, items{key:{unit,mins{sid:n}}}, stock{key:{lid:qty}}, codes{code:{item,label,internal}}, log}` and `_barcode` `{providers}` are reserved docs reached only through `/api/v1/inventory` (not `/api/docs`). Other tables: users, sessions, settings, images (BLOB/BYTEA), api_tokens (hashed).
- Price item: `{n, price, pq, pu, cat, vendor, sku, gp}` keyed by lower-case name. Prices are per pack (`price` for `pq` `pu`).
- Groups: `groups={gid:{n, def}}`; items carry `gp`. A recipe or menu line that names the group is costed with the default item (`eff()` in the UI, `eff()` in `api.js`); a line naming one item keeps that item. A group name can never equal an ingredient name.
- Recipe: `{id, name, servings, items:[{n,q,u,price,pq,pu}], steps:[{t,img}], photos:[{id}]}`. Menu item: `{id,name,cat,vat,basis,gross,price,tg,items:[{t:"i"|"r",n,rid,q,u}]}`.
- Imported recipes carry `src` `{type:"mealie"|"url", ref, url, at}` and, when the source states nutrition, `ref` `{perServing:{kcal,fat,sat,carb,sugar,fiber,protein,salt}, from}` (shown in the recipe's nutrition panel, returned as `reference` by `/recipes/{id}/nutrition`). New ingredients from an import have an empty price. Mealie field names were checked against its published OpenAPI description.
- Nutrition: price item field `nu` `{kcal,fat,sat,carb,sugar,fiber,protein,salt,gml,ge,src}` per 100 g (`gml` g per ml, `ge` g per piece). Any client code that rebuilds a price item (`book[k]={...}`) must carry `nu` over. Cooks receive `nu` in `forCook`. Maths lives only in `public/nutrition-calc.js`.
- Costing formulas exist twice (browser and `api.js`). Change both together.

- Inventory: stock is per ingredient key and location, a location belongs to one station, minimums are per ingredient and station, quantities are in the item's own `unit` (converted within weight/volume/each). All writes go through `withLock` in `inventory.js` (read-modify-write of one doc). Renaming an ingredient must move its stock: `renameStock` in `api.js`, and the UI calls `/inventory/rename`. A client that writes `_prices` replaces the whole price list, so anything the Inventory UI creates server-side (a new ingredient from a barcode) must also be put into the page's `book`.

## Roles (enforced on the server, `CAN` map in `server.js`)
admin everything plus users and barcode services; manager recipes, prices, vendors, menu, stations/locations/minimums; inventory counts, scans and "make" are also open to cook; cook edits recipes only and never receives prices (`forCook`, `cookRecipe` re-prices their lines from the server's price list, resolving groups); viewer read-only. Open-access mode (`DISABLE_LOGIN` or the setting) gives visitors a fixed role.

## Security notes
CSRF: state-changing requests need `X-Requested-With: recipe-app`, except Bearer-token requests to `/api/v1`. CSP is strict (`script-src 'self' 'unsafe-inline'`, `img-src 'self' data:`), so no eval and no external hosts. Uploads are sniffed by magic bytes, no SVG. Login throttling is in memory. Never commit `.env` (it holds the admin password and is git-ignored); CI uses throwaway passwords.

## Testing
`node ci/barcode_test.js` and `node ci/nutrition_test.js` need no server. Run a server on a throwaway database, for example:
`PORT=3222 SQLITE_PATH=/tmp/t.db ADMIN_USER=admin ADMIN_PASSWORD=adminpass1 node server.js`
then `python3 ci/smoke.py|groups.py|api.py http://127.0.0.1:3222 admin adminpass1` and `python3 ci/ui_full.py http://127.0.0.1:3222 admin adminpass1 prices.xlsx` (needs `pip install playwright openpyxl`; `prices.xlsx` is generated in the workflow).
- **Every suite needs a fresh database and one run per database.** Reruns give 409s or login timeouts that are not app bugs. In CI `groups.py` and `api.py` run after a `docker compose down -v` restart.
- Playwright cannot use `wait_for_function` here (CSP blocks eval); poll from Python instead.
- Check CI against the exact commit sha (`gh run list --json headSha,status,conclusion`); the latest run may still be an older commit.
- Dockerfile copies files explicitly: a new server-side file must be added to the `COPY` line.

## Conventions
Small focused commits on branch `foodcost-app` (repo JTMWi/foodcost). Update the README when behaviour changes. Keep the UI usable on phones (breakpoints 900/820/640/380, bottom nav, card tables with `data-l`) and in dark mode (use the CSS variables `--ok`, `--bad`, `--acc`, `--line`, `--card`, `--mute`).
