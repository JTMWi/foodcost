# Foodcost (rewrite, `next` branch)

This branch holds the rewrite of Foodcost as a TypeScript monorepo. The current app
still runs from `main`; on this branch its code lives in [`legacy/`](legacy/) for reference
and for the characterisation tests that guard the port.

| Folder | What it is |
| --- | --- |
| `packages/ui` | Design system: theme tokens (3 themes × light, dark, high contrast), shared components |
| `packages/db` | Database layer: Kysely on SQLite or PostgreSQL, migrations, per-company isolation, event log |
| `packages/auth` | Sign-in: Better Auth with companies, roles, invitations, two-factor; device tokens |
| `packages/costing` | Costing rules (units, yield, recipes within recipes, menu food cost), no framework, checked against the current app |
| `packages/kitchen` | Price list (ingredients, groups, vendors), recipes with photos, menu items, price history, cost reports: validation, history, costs per role |
| `packages/stock` | Stock locations, tracked ingredients with minimums, counts (kept as events) |
| `packages/importer` | Data from other servers: recipe import (web pages, Mealie) with pictures, nutrition lookups (USDA, Open Food Facts), barcode services |
| `packages/staff` | Staff and Dimona rules; so far the per-quarter choice of who files Dimona |
| `packages/till` | The contract every till connection implements (Lightspeed, Odoo, SumUp, Unipage, our own) |
| `apps/server` | HTTP server (Hono): security headers, sign-in, kitchen API, device routes; serves the phone app |
| `apps/web` | The phone app (React): sign-in, first business, prices, recipes, menu, stock counts, appearance |
| `apps/preview` | A small page to try every theme on a phone, with sample data |
| `legacy/` | The current app, unchanged |
| `docs/adr` | Architecture decision records |

## Settings (environment variables)

| Name | Needed | What it is |
| --- | --- | --- |
| `BASE_URL` | yes | Public address, e.g. `https://foodcost.example.com` (HSTS and secure cookies switch on for https) |
| `BETTER_AUTH_SECRET` | yes | At least 32 random characters (`openssl rand -hex 32`) |
| `FOODCOST_SEAL_KEY` | for staff data and saved API keys (Mealie, USDA, barcode services, invoice AI reader) | 32 random bytes, base64 (`openssl rand -base64 32`). Back it up apart from the database |
| `DATABASE_URL` | no | `postgres://...` to use PostgreSQL; connect as a normal user, not a superuser |
| `SQLITE_PATH` | no | SQLite file when `DATABASE_URL` is unset (default `data/foodcost.db`) |
| `PORT` | no | Default 3000 |
| `BREACHED_PASSWORD_CHECK` | no | `true` to refuse passwords found in known breaches (needs internet) |
| `DEFAULT_TIME_ZONE` | no | Time zone of a new company's first site (default `Europe/Brussels`) |
| `UPCITEMDB_KEY`, `GOUPC_KEY`, `BARCODELOOKUP_KEY` | no | Barcode service keys used when a company saved none |
| `USDA_API_KEY` | no | USDA FoodData Central key for nutrition lookups when a company saved none (free at api.data.gov; without one the shared demo key allows about 30 searches an hour) |
| `FOODCOST_OCR` | no | `tesseract` switches on reading invoice photos and scans on this server for every company (otherwise an admin switches it on per company) |
| `BACKUP_DIR` | no | Where backups are kept, one folder per company (default `backups` next to the SQLite file, or `data/backups` with PostgreSQL) |
| `BACKUP_TIME` | no | Time of the nightly backup of every company, server time (default `02:30`; `off` turns it off) |
| `BACKUP_KEEP` | no | Nightly backups kept on the server per company (default 14; safety copies: the last 5; manual ones stay until deleted) |
| `WEB_ROOT` | no | Folder with the built phone app (default `apps/web/dist`); without it only the API runs |

## Backups

Owners and admins make, download and restore backups under Account > Backups. A backup is one company's
data in a zip (encrypted with AES-256-GCM when the company sets a passphrase): price list, recipes with
their pictures, menu, stock, staff (sealed details stay sealed) and settings. Keys and passwords for other
services and sign-in accounts are not in it: after restoring on a new server, set those up again and invite
people back. Backups can also be copied to S3-compatible storage, WebDAV (Nextcloud, a NAS) or Azure Blob
Storage after each backup. A restore compares the backup with what is there item by item, makes a safety
copy first, and can be undone in one step on the History screen (settings stay as restored).

These are company backups. To back up the whole server (accounts included), also copy the database (the
SQLite file, or `pg_dump`) and keep `FOODCOST_SEAL_KEY` somewhere safe apart from it.

## Working on it

Needs Node 24 and pnpm (`corepack enable` picks the version from `package.json`).

```sh
pnpm install
pnpm check      # type check and tests (set FOODCOST_TEST_PG_URL to also test on PostgreSQL)
pnpm build
pnpm --filter @foodcost/preview dev
```

To work on the phone app, start the server (`pnpm --filter @foodcost/server start` with the settings above,
`BASE_URL=http://localhost:5173`) and `pnpm --filter @foodcost/web dev`; Vite forwards `/api` to port 3000.
After `pnpm build` the server hands out the app itself at `/`.

After changing `packages/ui/src/tokens.ts`, run `pnpm --filter @foodcost/ui tokens` to regenerate
`tokens.css`; a test fails if you forget.

Licensed under GPL-3.0, see [LICENSE](LICENSE).
