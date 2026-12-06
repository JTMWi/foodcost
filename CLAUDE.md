# foodcost

Dockerized recipe and menu food-cost web app. Node 24, SQLite by default or PostgreSQL (`DATABASE_URL`). No build step, no framework.

## Layout
- `server.js`: HTTP server, DB adapter (node:sqlite or pg; `?` placeholders are converted to `$n`), accounts, sessions, roles, images, API token auth, the app's internal `/api/docs` key/value API.
- `api.js` and `openapi.js`: public REST API at `/api/v1` and its OpenAPI 3 description. Reads and writes the same documents as the UI.
- `public/index.html`: the whole UI, one file of vanilla JS (event delegation, `esc()`, `key()` = trim + lowercase, `num()` accepts comma decimals). Also `login.html`, `api-docs.html`, manifest, icons, `vendor/xlsx.full.min.js` (SheetJS 0.18.5, bundled on purpose, never load from a CDN).
- `ci/`: `smoke.py` (API + restart persistence), `ui_full.py` (Playwright click-through, about 196 checks), `groups.py` (groups, dropdown, token UI), `api.py` (REST API and tokens). `.github/workflows/docker.yml` runs them on SQLite and PostgreSQL.

## Data model
Everything is a JSON document in table `docs`: `_prices` `{book, groups}`, `_vendors`, `_menu` `{list, target, vat}`, and one document per recipe. Other tables: users, sessions, settings, images (BLOB/BYTEA), api_tokens (hashed).
- Price item: `{n, price, pq, pu, cat, vendor, sku, gp}` keyed by lower-case name. Prices are per pack (`price` for `pq` `pu`).
- Groups: `groups={gid:{n, def}}`; items carry `gp`. A recipe or menu line that names the group is costed with the default item (`eff()` in the UI, `eff()` in `api.js`); a line naming one item keeps that item. A group name can never equal an ingredient name.
- Recipe: `{id, name, servings, items:[{n,q,u,price,pq,pu}], steps:[{t,img}], photos:[{id}]}`. Menu item: `{id,name,cat,vat,basis,gross,price,tg,items:[{t:"i"|"r",n,rid,q,u}]}`.
- Costing formulas exist twice (browser and `api.js`). Change both together.

## Roles (enforced on the server, `CAN` map in `server.js`)
admin everything plus users; manager recipes, prices, vendors, menu; cook edits recipes only and never receives prices (`forCook`, `cookRecipe` re-prices their lines from the server's price list, resolving groups); viewer read-only. Open-access mode (`DISABLE_LOGIN` or the setting) gives visitors a fixed role.

## Security notes
CSRF: state-changing requests need `X-Requested-With: recipe-app`, except Bearer-token requests to `/api/v1`. CSP is strict (`script-src 'self' 'unsafe-inline'`, `img-src 'self' data:`), so no eval and no external hosts. Uploads are sniffed by magic bytes, no SVG. Login throttling is in memory. Never commit `.env` (it holds the admin password and is git-ignored); CI uses throwaway passwords.

## Testing
Run a server on a throwaway database, for example:
`PORT=3222 SQLITE_PATH=/tmp/t.db ADMIN_USER=admin ADMIN_PASSWORD=adminpass1 node server.js`
then `python3 ci/smoke.py|groups.py|api.py http://127.0.0.1:3222 admin adminpass1` and `python3 ci/ui_full.py http://127.0.0.1:3222 admin adminpass1 prices.xlsx` (needs `pip install playwright openpyxl`; `prices.xlsx` is generated in the workflow).
- **Every suite needs a fresh database and one run per database.** Reruns give 409s or login timeouts that are not app bugs. In CI `groups.py` and `api.py` run after a `docker compose down -v` restart.
- Playwright cannot use `wait_for_function` here (CSP blocks eval); poll from Python instead.
- Check CI against the exact commit sha (`gh run list --json headSha,status,conclusion`); the latest run may still be an older commit.
- Dockerfile copies files explicitly: a new server-side file must be added to the `COPY` line.

## Conventions
Small focused commits on branch `foodcost-app` (repo JTMWi/foodcost). Update the README when behaviour changes. Keep the UI usable on phones (breakpoints 900/820/640/380, bottom nav, card tables with `data-l`) and in dark mode (use the CSS variables `--ok`, `--bad`, `--acc`, `--line`, `--card`, `--mute`).
