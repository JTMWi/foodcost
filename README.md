# foodcost (Docker)

Recipes, price list, vendors and menu items with costing, scaling, unit conversion,
VAT and target food cost. One container serves the app and stores data in SQLite.

## Run

    docker compose up -d --build
    # open http://localhost:8080

Data is kept in the `foodcost_data` Docker volume (`/data/app.db`). Back it up while the app is stopped
(`docker compose stop`, copy the file, `docker compose start`); copying a running SQLite database can miss recent changes.

## External database (PostgreSQL)

Set `DATABASE_URL` and the app uses it instead of SQLite. It creates one table (`docs`)
on first start.

    docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build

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
| `SESSION_HOURS` | `12` | Session length |
| `PORT` | `3000` | Port inside the container |
| `SQLITE_PATH` | `/data/app.db` | SQLite file |
| `DATABASE_URL` | unset | `postgres://...` switches to PostgreSQL |
| `DATABASE_SSL` | unset | `true` for TLS to PostgreSQL |

## Import and export

The **Data** tab (managers, admins and viewers; viewers can export only) imports and exports ingredients, recipes and menu items as `.xlsx` or `.csv`.

- Every section has a **template** to download (with example rows and an Instructions sheet), an **export** and an **import**. Exports use the same layout as the templates, so an exported file can be edited in Excel and imported again.
- Imports show a preview first (new items, items that will be replaced, lines that will be skipped and why) and change nothing until you press Import. An item with the same name is replaced.
- Import in this order: ingredients, then recipes (prices come from the price list by ingredient name), then menu items (which can use recipes).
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

## Ingredient groups

Group the same or similar ingredients (two brands of flour, tinned and fresh tomatoes) by typing the same **Group** name on them in the Price list, or in the Group and Default columns of the ingredients file. The ★ on a row (or **Costed with** under Groups) chooses the default: the item recipes are costed with.

- A recipe or menu line that names the group (for example "Tomato") is costed with the default, so changing the default re-prices every such line. A line that names one specific ingredient keeps that ingredient. **Use in recipes and menus** switches the lines that name a member over to the group.
- Tap or click the ingredient field of a recipe or menu line and a list shows every ingredient in its group with vendor and price per kg, l or each. Green (and "cheaper x%") is cheaper than what the line is costed with now, red (and "dearer x%") is dearer. Choosing one fills the line; choosing the group row makes it follow the default again. Start typing and the normal suggestions take over.
- Cooks never see prices or vendors: they can pick the group by name, and the server prices their lines from the default.
- A group name can't also be an ingredient name. Deleting a group keeps its ingredients; deleting the default ingredient makes another member the default.

## REST API

Everything the app does with ingredients, groups, vendors, recipes, menu items and costs is available as a JSON API at `/api/v1`, for scripts, spreadsheets and other apps. Open `/api-docs` in the app for the interactive documentation (with "Try it" buttons) or fetch `/api/v1/openapi.json` for the OpenAPI 3 description, for example to generate a client.

1. Sign in, open the **Account** tab and create a token under **API access**. Choose *Read only* or *Read and write* and an expiry. The token is shown once; revoke it there at any time.
2. Send it as `Authorization: Bearer fc_...`.

```
curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/ingredients?q=tomato
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"items":[{"ingredient":"Tomato","quantity":800,"unit":"g"}],"servings":4}' http://localhost:8080/api/v1/cost
```

- A token acts as the user who made it, with that user's role (a cook never sees prices, costs or vendors) and never more than its own scope. It stops working when it is revoked or expires, or when the user is deactivated or deleted. Tokens are stored hashed. Only `/api/v1` accepts tokens; user management and settings stay in the app.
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
