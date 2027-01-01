# Foodcost

Recipe and menu costing for a kitchen, as a TypeScript monorepo. Work happens on `next` and is merged into `main`.

## Running it with Docker

Every push to `main` or `next` that passes the checks publishes `ghcr.io/jtmwi/foodcost:main` (or `:next`),
plus `:sha-<commit>`, for 64-bit Intel/AMD and ARM. A push to `main` also moves `:latest`, the tag
[`docker-compose.yml`](docker-compose.yml) uses, so `ghcr.io/jtmwi/foodcost:latest` is always the newest `main`.
Write the image name in lower case: Docker refuses capitals.

With Dockge (or any `docker compose`):

1. Make a new stack and paste [`docker-compose.yml`](docker-compose.yml) as its compose file.
2. Start it and open its address (port 8081, such as `http://192.168.1.10:8081`). A new server shows the
   **set-up wizard**. It asks for the set-up code the server printed in its log (`docker compose logs`, the line
   "Set-up code"; also in `/data/setup-code.txt`), the address people will open, SQLite or PostgreSQL, whether the
   server is for food costing or shift planning, and the name on the screens. It makes the two secrets itself and
   shows the seal key once: keep a copy apart from the server.
3. Make the first account straight away: it sets the place up, and after that only people with an invitation can
   make one. Invite them in the back office, Team: the app makes a link to send (by message or email, the server sends no
   mail), and opening it lets them make an account and join.

**Or set it up by hand**, as before: fill in the environment from [`.env.example`](.env.example) before starting,
at least `BASE_URL` and the two secrets (`openssl rand -hex 32` for `BETTER_AUTH_SECRET`, `openssl rand -base64 32`
for `FOODCOST_SEAL_KEY`). A server that has its address and sign-in secret never shows the wizard; one that has
part of it is asked only for the rest.

The wizard writes its answers to `/data/foodcost.env`, a file in the format of an `.env`. What your own `.env` sets
wins over that file, unless you change that setting in the app. The owner of the first business sees every setting
and where it comes from in the back office, Server settings, and can change the address, the name, the app the front page
opens, the backup time, the time zone and the sign-in rules there, also when your `.env` sets them: the app can't
rewrite your `.env`, so it keeps the new value in the file, lists the setting in the file's `SET_ON_SCREEN` line and
uses the file's value from the next restart (the screen and the start log say so; one button goes back to the
`.env`'s value). The secrets, the database, the folders, the port and the proxies are only changed in `.env`: a wrong
one would sign everyone out, make sealed data unreadable or start the server empty. The file can be downloaded there.

If you keep the data in a folder of the host instead of the volume (`./data:/data`), that folder must belong to the
user the server runs as (1000 in the image): `sudo chown -R 1000:1000 ./data`. A server that can't write there stops
at start and says so in the log.

The app listens on port 8081 by default. Its data is `/data/foodcost.db` in the `data` volume and backups go
to `/data/backups`.

PostgreSQL instead of SQLite: add [`docker-compose.postgres.yml`](docker-compose.postgres.yml) and set
`POSTGRES_ADMIN_PASSWORD` and `POSTGRES_APP_PASSWORD`. The database container creates a normal user for the
app on first start, so row-level security keeps companies apart. To build the image from this folder
instead of pulling it, add [`docker-compose.build.yml`](docker-compose.build.yml).

To update: pull the image again and recreate the container (Dockge: Update). Migrations run on start.

| Folder | What it is |
| --- | --- |
| `packages/ui` | Design system: theme tokens (3 themes × light, dark, high contrast), shared components |
| `packages/db` | Database layer: Kysely on SQLite or PostgreSQL, migrations, per-company isolation, event log |
| `packages/auth` | Sign-in: Better Auth with companies, roles, invitations, two-factor; device tokens |
| `packages/costing` | Costing rules (units, yield, recipes within recipes, menu food cost), no framework |
| `packages/kitchen` | Price list (ingredients, groups, vendors), recipes with photos, menu items, price history, cost reports: validation, history, costs per role |
| `packages/stock` | Stock locations, tracked ingredients with minimums and pack sizes, counts and stocktakes (kept as events) |
| `packages/importer` | Data from other servers: recipe import (web pages, Mealie) with pictures, nutrition lookups (USDA, Open Food Facts), barcode services |
| `packages/staff` | What shift planning stands on: people and their contracts (kind and dates, no wages), positions, sites and opening hours |
| `packages/shifts` | The roster (package `@foodcost/roster`): shifts and repeats, draft and publish, hours, public holidays, staffing needs, templates, availability, time off, requests for open shifts and notices; the checks, rule values, a person's papers, the Dimona list and reminders |
| `packages/tasks` | The Tasks add-on (ADR 0022): standard tasks with steps, shown by level (staff, cook, chef, manager, owner), given to people, days or shifts, completed with a log, pictures and videos |
| `packages/till` | The contract every till connection implements (Unipos, Odoo, Lightspeed, our own) |
| `packages/till-contract` | The messages Foodcost and our own till send each other. MIT licence, unlike the rest (see its `LICENSE`) |
| `apps/server` | HTTP server (Hono): security headers, sign-in, kitchen API, device routes; serves the phone app |
| `apps/web` | The phone app (React): sign-in, first business, prices, recipes, menu, stock counts, appearance |
| `apps/inventory` | The Stock app (called Inventory before) at `/inventory/` (React): stocktakes in packs and loose units, counting without signal, what changed and what it is worth; deliveries, moves between places, waste with a reason, each item's history; numbers (worth per place, usage between stocktakes, waste by reason, CSV); orders per supplier in whole packs, shared, printed or downloaded, ticked off on delivery |
| `apps/shifts` | The shift planning app at `/shifts/` (React): the roster by day, week, month or quarter with filters, publish, copy and templates; My shifts for everyone (published shifts, open shifts to ask for, when they can work, days off); people with their contracts and papers, positions, sites and opening hours; checks and the Dimona list |
| `apps/preview` | A small page to try every theme on a phone, with sample data |
| `docs/adr` | Architecture decision records |

## Shift planning on its own

The same image runs two ways. As it comes, it is Foodcost: food costing and inventory, with shift planning an app a
business can switch on in the back office, Apps. With `START_APP=shifts` in `.env` it is Shifty: the front page opens shift
planning at `/shifts/`, a new business gets shift planning only, and nobody sees recipes, prices or stock (the server
refuses those routes for a business that has food costing off, also for API tokens). `PRODUCT_NAME` changes the name
on the screens. Equipment rental is a third way, `START_APP=rental` (RentOut, ADR 0044): CI also publishes it as `ghcr.io/jtmwi/rentout`, built from the same commit with the same tags, and `docker-compose.rentout.yml` starts it. Either kind of business can switch the other app on later; switching one off keeps its data.

Shift planning has people (with the kind of contract and its dates; wages are not kept), positions, and sites with
their opening hours. People and positions are changed by owners and admins and read by managers (a position can be
deleted, several at once; one that people, shifts or staffing needs still name is archived instead); contracts are
seen by owners and admins only. Signing in is in the app at `/`; the team, roles, backups and the other settings are in the back office at `/admin/` (the last tab has a button to it). That last tab is
called Admin for owners and admins and You for everyone else, who find their own password and sign-in there.

**The roster** (Roster, for owners, admins and managers; a viewer reads it) is planned per site by day or week and
read by month or quarter. A shift has a day, two times, a break, and optionally a position and a person; one without
a person is an open shift. A shift can repeat (every day, every 1 to 4 weeks, every month, until a day or a number of
times). Filters for position, person, contract type and repeating combine and are remembered on the device. The week
shows planned hours against contract hours, public holidays (Belgium), and the days that have fewer people than the
site's staffing needs. A week can be copied from the week before or laid from a template, and printed.

Nothing reaches staff until you **publish**: until then changes are drafts and can be undone under Admin, Changes.
Publishing tells staff, keeps a record of what they were told and when, and can't be undone; a later change is a new
publish. The same person can't be planned twice at once or on approved days off.

**My shifts** is for everyone with a login that is linked to a person (People, on the person's page): what the last
publish changed for them with an "I've seen this" button, their shifts of the next six weeks, who else works (a
switch per site, under Sites), and open shifts they can ask for. Under "When I can work and days off" they say when
they can't or would like to work, and ask for days off. Planners answer under Roster, Requests and days off, where
they also see who has seen a publish. Notices are in the app only for now: no push message or email is sent.

**Checks, papers and the Dimona list** (Belgium). The roster is checked before it is published: a student or
flexi-job without its papers on record, a student past 650 hours, someone under 18 working too late and an extra on
a third day in a row block the publish; rest, breaks, short shifts, late notice, the extras' days and overtime
warn. Roster, Checks shows what a week runs into, who was told late, and where everyone stands in the year; an
owner or admin can let a blocked shift through with a reason that is kept. "The numbers the checks use" lists every
limit with its source, and has a switch per check: an owner or admin can switch any of them off for the business,
after which it neither blocks nor warns. Under People, a person's Papers hold contracts and certificates with the days they cover
(the paper itself can be uploaded: PDF, Word, OpenDocument, JPG or PNG, 10 MB at most), a student's hours with
other employers, and the national number. These are for owners and admins only, are stored encrypted, and need
`FOODCOST_SEAL_KEY` on the server. Roster, Dimona list shows what to declare to the RSZ (per shift, per quarter or
at hire), by when, and what changed since it was filed; the app files nothing itself: file it and mark the line.
The list downloads as CSV with the Dimona's field names. Uploaded papers are not part of a business backup; the
nightly copy of the whole database holds them.

## Plain http or https

Foodcost works at a plain address on your own network, such as `http://192.168.1.10:8081`: prices, recipes,
menu, stock counts, deliveries and orders. Three things do not, because browsers only allow them on https (or on
`localhost`):

- **The camera for barcodes.** Type the code or use a hand scanner instead; the app says so.
- **Notifications on the phone.** A person can get a notification when the app is closed: roster changes, days
  off answered, swaps, tasks, reminders before a shift, a late clock-in, a failed backup, an order that has to go
  out today and allergens to check. An owner or admin switches it on in the back office, Notifications; each person then
  switches it on for their own phone, under My shifts (Shifty) or on the last tab of the phone app, Notifications. The server makes its own key pair at the first start on https
  and keeps it in the settings file (see `VAPID_PRIVATE_KEY` below), and must be able to reach the push services
  of the browser makers on port 443: `fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`
  and `*.notify.windows.com`. On an iPhone or iPad the app must be on the Home Screen first.
- **Opening the inventory app without signal.** Counts made while the app is open are still kept on the phone
  and sent when the signal is back, but the app cannot be opened fresh in a cellar with no signal.

For these, put Foodcost behind a reverse proxy with a certificate, set `BASE_URL` to the `https://` address and
set `TRUSTED_PROXIES` to the proxy's address (in `.env`, or in the back office under Server settings).

## Settings (environment variables)

| Name | Needed | What it is |
| --- | --- | --- |
| `BASE_URL` | yes, or asked by the set-up wizard | Public address, e.g. `https://foodcost.example.com` (HSTS and secure cookies switch on for https) |
| `BETTER_AUTH_SECRET` | yes, or made by the set-up wizard | At least 32 random characters (`openssl rand -hex 32`) |
| `FOODCOST_SEAL_KEY` | yes, for backups, staff data and saved API keys (Mealie, USDA, barcode services, invoice AI reader) | 32 random bytes, base64 (`openssl rand -base64 32`). Back it up apart from the database. Without it, backups are never encrypted: a passphrase can't be kept and backup locations can't store their password |
| `DATABASE_URL` | no | `postgres://...` to use PostgreSQL; connect as a normal user, not a superuser |
| `SQLITE_PATH` | no | SQLite file when `DATABASE_URL` is unset (default `data/foodcost.db`) |
| `PORT` | no | The port inside the container. Default 3000 |
| `FOODCOST_PORT` | no | The port on the machine that Docker maps to it (compose file, default 8081). The compose file also passes it to the server, only so the back office, Server settings, can show it; with an older compose file that screen shows the port inside the container instead |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | Both set: the invitation page offers "Continue with Google" next to a password (ADR 0048). Make an OAuth client in Google Cloud Console (type: web) with the redirect address `<BASE_URL>/api/auth/callback/google`; it needs an https address. The secret is never shown or backed up |
| `BREACHED_PASSWORD_CHECK` | no | `true` to refuse passwords found in known breaches (needs internet) |
| `OFF_EXTRACT` | no | `on` keeps a copy of the Belgian and French Open Food Facts products in `off-extract.db` in the data folder (about 8 GB downloaded about two minutes after the start, then monthly; some hundreds of MB kept), so barcode lookups and allergen suggestions need no internet. Empty or `off`: only the live service. Can also be set in the back office, Server settings. Data: Open Food Facts contributors, ODbL |
| `BACKUP_DIR` | no | Where backups are kept, one folder per company (default `backups` next to the SQLite file, or `data/backups` with PostgreSQL) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_FROM` | no | The mail host that sends invitations and Shifty's roster mail. Empty `SMTP_HOST`: no mail. `SMTP_SECURITY` is `starttls` (always STARTTLS, usual on port 587; a host that can't is refused), `tls` (encrypted from the start, usual on port 465), `none` (never encrypted) or empty (STARTTLS when the host offers it; with a password set, a host that offers none is refused, so the password never goes out unencrypted). Port defaults to 587 (465 with `tls`). `SMTP_FROM` is an address or `Name <address>`; a wrong value, or a host without a sender address, never stops the start: mail stays off and the log and Server settings say why. Can also be set in the back office, Server settings, which has a connection test and shows the mail status |
| `SMTP_SELF_SIGNED` | no | `true` accepts a mail host whose certificate it signed itself (or from an authority this server does not know). The connection stays encrypted, but the host is not proven to be the one meant: only for your own mail host on a closed network. Empty or `false`: the certificate must check out. Can also be set in the back office, Server settings |
| `SMTP_SECURE` | no | Older: `true` means `SMTP_SECURITY=tls` where `SMTP_SECURITY` is empty |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | no | The key pair for notifications on phones. Leave them alone: on an https address the server makes the pair at its first start and writes it to the settings file in the data folder. Keep that file with your backups of the data folder: without it every phone has to switch notifications on again. Set them in `.env` only to move a pair to another server |
| `SMTP_PASSWORD` | no | The mail host's password, never shown or backed up. Where `.env` sets none, it can be typed in the back office, Server settings: it is then kept in the settings file, and removed when the mail host is changed there |
| `MAIL_OAUTH_CLIENT_ID`, `MAIL_OAUTH_ACCOUNT`, `MAIL_OAUTH_REFRESH_TOKEN`, `MAIL_OAUTH_CLIENT_SECRET`, `MAIL_OAUTH_AUTHORITY` | no | Mail through a Microsoft account (Hotmail, Outlook.com). Normally written by the "Connect Microsoft" button in the back office, Server settings, Mail, so you rarely type them. With a refresh token set, they win over `SMTP_*`. The app is your own, made free at Microsoft Entra: "Accounts in any organizational directory and personal Microsoft accounts" (or personal only), a redirect address of type Web `<BASE_URL>/api/kitchen/server-settings/mail-oauth/callback` (https, or http on localhost). A Web address makes Microsoft require a client secret (Certificates and secrets, New client secret, copy the Value at once): type it on the Connect Microsoft screen, and the delegated permissions `SMTP.Send` and `offline_access`. `MAIL_OAUTH_AUTHORITY` is `consumers` (default), `organizations` or `common`. `MAIL_OAUTH_PROVIDER` is `microsoft` (default) or `google`: for Google the app is an OAuth client of type Web application in Google Cloud (Gmail API switched on, consent screen published In production, the same redirect address), its client ID and secret are both needed, and mail goes through the Gmail API with the `gmail.send` permission only. The secret and token are never shown or backed up |
| `BACKUP_TIME` | no | Time of the nightly backup of every company, server time (default `02:30`; `off` turns it off) |
| `SESSION_IDLE_HOURS` | no | Signed out after this many hours without using the app (default 24, 1 to 720) |
| `SESSION_MAX_DAYS` | no | How long a sign-in lasts at most: after this many days a person types their password again, however busy (default 14, 1 to 90) |
| `TEMPLATES_LICENCE_PUBLIC_KEY` | no | The public key that checks licence codes of the template editor (ADR 0050): with it set, a business switches the editor on only by entering a code under Apps; empty, the editor is a switch like the other parts. `node scripts/licence.mjs keygen <folder>` makes the pair and prints this value, `sign` makes a code. Can also be set in the back office, Server settings |
| `TRUSTED_PROXIES` | no | Reverse proxies in front of the app (IP addresses or ranges, comma-separated, e.g. `172.18.0.0/16`). Only from these is `X-Forwarded-For` believed, so sign-in throttling sees each person's real address; leave it empty when nothing sits in front. If requests arrive with proxy headers while this is empty, the log says so once |
| `WEB_ROOT` | no | Folder with the built phone app (default `apps/web/dist`); without it only the API runs |
| `INVENTORY_ROOT` | no | Folder with the built inventory app (default `apps/inventory/dist`), served at `/inventory/` |
| `SETTINGS_FILE` | no | Where the set-up wizard and the server settings screen keep their settings (default `foodcost.env` next to the SQLite file, `/data/foodcost.env` in Docker). Same format as `.env`; the environment wins over it, except for settings changed in the back office, Server settings |
| `UPGRADE_WITHOUT_COPY` | no | `1` lets an update go on when the copy of the database that is kept first can't be written (see "Updating"). Set it for one start, then take it away |
| `SHIFTS_ROOT` | no | Folder with the built shift planning app (default `apps/shifts/dist`), served at `/shifts/` |
| `SCREEN_ROOT` | no | Folder with the built screens app (default `apps/screen/dist`), served at `/screen/` |
| `ADMIN_ROOT` | no | Folder with the built back office (default `apps/admin/dist`), served at `/admin/` |
| `START_APP` | no | `kitchen` (default), `shifts`, `rental` or `stock` (stock alone, ADR 0046, `docker-compose.stock.yml`): the app the front page opens, and what a business uses until it chooses in the back office, Apps. See "Shift planning on its own" |
| `PRODUCT_NAME` | no | What the screens and the sign-in call the app (default `Foodcost`, or `Shifty` with `START_APP=shifts`; at most 40 characters) |

### Older settings

Each business now chooses these in the app, so they are no longer in `.env.example`. The server still reads them:
they are what a business gets until it has chosen for itself, so an existing `.env` keeps working unchanged.

| Setting | In the app | Still does |
| --- | --- | --- |
| `DEFAULT_TIME_ZONE` | Back office, Business options, Time zone. A new business starts in the time zone of the device it is made on | Time zone of a new business when the device doesn't say (default `Europe/Brussels`) |
| `HISTORY_KEEP_MONTHS` | Back office, Business options, Keep changes for | Months for a business that has not chosen (default `12`; `0` keeps everything). Price history and cost trends are kept for good, whatever this says |
| `BACKUP_KEEP` | Back office, Backups, Nightly backups to keep on this server | Number for a business that has not chosen, and for the copy of the whole server (default 14; safety copies: the last 5; manual ones stay until deleted) |
| `USDA_API_KEY` | Prices, Nutrition lookups | Key used when a business saved none (free at api.data.gov; without one the shared demo key allows about 30 searches an hour) |
| `UPCITEMDB_KEY`, `GOUPC_KEY`, `BARCODELOOKUP_KEY` | Stock, Barcode services | Keys used when a business saved none |
| `FOODCOST_OCR` | Prices, Import an invoice, Reader settings | `tesseract` switches on reading invoice photos and scans for every business, whatever each chose |

## Forgot a password

The server sends no email, so a new password is passed on by hand.

- **Someone in your team:** an owner or admin opens the back office, Team, picks the person and chooses "Or make a link to choose a new password"
  (or the older "Make a temporary one"). The link works once, for an hour; send it to them yourself. They open it and choose their own
  password, and are signed out everywhere. Both ask for your password again and are written to the security log.
- **An owner who is locked out:** run this on the server, in the container: `docker compose exec foodcost node apps/server/src/cli.ts reset-password you@example.com`.
  It prints the same kind of link. Having the server's own files is the proof, so keep access to the container to the people who run it.

## Updating

Pull the new image and start it (`docker compose pull && docker compose up -d`). When the new version needs to
change the database, the server does this as it starts:

1. **A copy first (SQLite).** The whole database as the earlier version left it is written to
   `BACKUP_DIR/server/foodcost-before-upgrade-<date>-<time>.db`, checked, and only then is anything changed.
   The newest three are kept, apart from the nightly copies. A new, empty database gets no copy.
2. **If the copy can't be written** (disk full, folder not writable), the server does not start and does not
   touch the database. The message says why and names the folder. Free up space and start again, or start once
   with `UPGRADE_WITHOUT_COPY=1` to update without a copy.
3. **Each step of the update applies whole or not at all.** If one fails, the server stops with a message that
   names the step and the copy; nothing of that step is kept.
4. **Going back to an older image** on a database a newer one has used is refused with a message that says so.
   Start the newer image again, or put the copy back as below.

To put a copy back: stop the container, put the copy in place of `foodcost.db`, remove any `foodcost.db-wal` and
`foodcost.db-shm` next to it, and start the image you had before, by its `sha-` tag (`ghcr.io/jtmwi/foodcost:sha-...`),
not `:latest` or `:next`. What was entered after the copy was made is not in it.

**PostgreSQL.** The app makes no copy: run `pg_dump` yourself before pulling a new image. A failed update there
leaves the database exactly as it was.

## Backups

Owners and admins make, download and restore backups under Account > Backups. A backup is one company's
data in a zip (encrypted with AES-256-GCM when the company sets a passphrase): price list, recipes with
their pictures, menu, stock, staff (sealed details stay sealed), planned production, tasks with their pictures,
menus on screens with their schedules, the screens with their pictures, and settings. A screen in a backup is its
name, its site and what it shows, never its pairing: after a restore it is listed as "Not paired" in the back
office under Screens, where the code of the screen in front of you pairs it again. Videos of tasks, invoice files
and uploaded staff papers are not in the file; the nightly copy of the whole database keeps them. Keys and passwords for other
services and sign-in accounts are not in it: after restoring on a new server, set those up again and invite
people back. Backups can also be copied to S3-compatible storage, WebDAV (Nextcloud, a NAS) or Azure Blob
Storage after each backup. A restore compares the backup with what is there item by item, makes a safety
copy first, and can be undone in one step under Admin, Changes (settings, menus on screens, schedules and screens
stay as restored; the safety copy has them as they were).

A backup made by hand can hold only some parts ("Back up only some parts"): inventory, stock, recipes, menu and
screens, planned production, shifts and staff, tasks. A part brings along what it can't be restored without, and
sites, kitchen stations, roles and which apps are on are in every file. Restoring such a file leaves the other
parts as they are. The nightly backup always holds everything. When restoring any backup, also a complete one,
you can tick which of its parts to restore; the rest of the business stays as it is.

`FOODCOST_SEAL_KEY` is part of backups in two ways, so keep a copy of it apart from the server and from the
backups themselves:

- It encrypts the backup passphrase. Restoring on another server without the same key finds no passphrase and
  asks for the one the backup was made with.
- It seals staff details (national number, IBAN, address) inside the backup. Without the same key those details
  come back empty: the restore says so, and the rest of the data restores as usual.

Without `FOODCOST_SEAL_KEY` at all, a company can't set a passphrase, so its backups stay unencrypted zips, and
backup locations that need a password can't be used.

A business that set a passphrase never gets an unencrypted backup. When the server can't open the passphrase
(`FOODCOST_SEAL_KEY` was lost or changed), it makes **no** backup for that business, says so in the log at every
start, and shows it on the Backups screen with the two ways out: put the earlier key back, or set the passphrase
again there. A restore still works in that state: the restore screen asks for a passphrase and encrypts the safety
copy with it (it is not saved, so keep it).

### When a backup fails

- Every backup file is read back from the disk and its rows are counted before it counts as a backup. A file
  that does not match is removed, and older backups are only thinned out after a new one passed.
- A nightly backup that failed is tried again after 15 minutes, three times at most, then the next night.
- Owners and admins see it without looking for it: a line at the top of their account screen, and on Backups
  the reason and what to do, when the last nightly backup failed, when there has been none for 36 hours, or when
  a copy did not reach another place. Backups also says when the copy of the whole server was last made, or that
  it failed (`BACKUP_DIR/server/status.json` holds the same).

### The whole server

Company backups leave sign-in accounts out. For the whole server, accounts and every company included:

- **SQLite (the default).** Each night, with the company backups, Foodcost writes a complete copy of the database
  to `BACKUP_DIR/server/foodcost-server-<date>-<time>.db` and keeps the newest `BACKUP_KEEP`. The copy is made
  with SQLite's own `VACUUM INTO`, so it is consistent while the app runs. Do not copy the live `foodcost.db`
  file by hand instead: the newest changes sit in `foodcost.db-wal` beside it, and a copy can catch it half-written.
  Copy the files in `BACKUP_DIR/server` somewhere off the server; they are readable only by the app's user and
  cannot be downloaded in the app, because they hold every company's data. Foodcost does not send them anywhere
  itself: a copy on the same disk is lost with the disk, so let the host (a cron job with `rclone` or `rsync`, or the
  hypervisor's snapshots) take `BACKUP_DIR/server` off the machine.
- **PostgreSQL.** Use `pg_dump` on the database; the app does not make this copy.

To bring a server back from a SQLite copy: stop the container, put the copy in place of `foodcost.db`, remove any
`foodcost.db-wal` and `foodcost.db-shm` next to it, and start the container with the same `BETTER_AUTH_SECRET`
and `FOODCOST_SEAL_KEY` as before (keep both apart from the backups). Everyone signs in with the password they had.

## API

Scripts, spreadsheets and other apps can use the same data through `/api/v1`. Make a token under **Account > API
tokens** (it asks for your password again), then send it with every request:

```sh
curl -H "Authorization: Bearer fct_…" https://foodcost.example.com/api/v1/recipes
```

A token can do what your role allows in that business, and a read token only reads. Backups, keys and security
settings stay in the app. The full list of endpoints is at `/api/v1/openapi.json`.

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

`pnpm e2e` runs the browser tests against the built app ([`e2e/`](e2e/)), each file on its own server with an
empty database: `smoke.spec.ts` on port 3100 signs up, creates a business and adds an ingredient;
`basics.spec.ts` on port 3101 walks through the team (invitation link, joining, roles, temporary password),
deleting with undo, the change history, stock places and items, changing the password and two-step sign-in, on a
phone-sized screen. Run `pnpm build` first, and once `pnpm exec playwright install chromium` for the browser
(or point `PLAYWRIGHT_CHROMIUM` at a Chromium you already have).

After changing `packages/ui/src/tokens.ts`, run `pnpm --filter @foodcost/ui tokens` to regenerate
`tokens.css`; a test fails if you forget.

Licensed under GPL-3.0, see [LICENSE](LICENSE).

## Translating

The words on the screens are in files, one per screen: `apps/web/src/locales/en/`, `apps/inventory/src/locales/en/`
and `packages/ui/src/locales/en.json`. Each line is a name and a text; `{{name}}` is a value the app fills in, and
`..._one` / `..._other` are the wording for one and for many.

To add a language, copy an `en` folder to a folder named after the language (`nl`, `fr`), keep the file names and the
names on the left, and translate the texts on the right. Build the app again. Someone whose browser is set to that
language then gets it; a text that is not translated yet is shown in English. `pnpm texts` lists how many are left
and fails for a name English doesn't have. There is no language picker yet, and the messages the server sends
(mostly what was wrong with something you typed) are still English only.

Unit names are texts too: `unit.<unit>.short` ("pc.") and `unit.<unit>.name_one` / `_other` ("piece", "pieces") in
`packages/ui/src/locales/en.json`. What is stored never changes (a piece is `each` in the database, in backups and
in the API); only what is shown does. A language lists only the units that differ: `packages/ui/src/locales/nl.json`
gives stuk / st for a piece and tl, el, kop for teaspoon, tablespoon and cup, and the other units stay as in English.
Those Dutch units are used once an app has a Dutch folder of screen texts.

## Tills

Foodcost works with registered tills (Unipos, Odoo) and with its own GKS 2.0 till. The foodcost till is a
separate add-on under its own licence and is not part of this repository; everything here works without it.
See [ADR 0010](docs/adr/0010-fiscal-mode-per-site.md) and [ADR 0011](docs/adr/0011-own-till-private-repository.md).
