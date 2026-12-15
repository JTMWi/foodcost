# 0018 A set-up wizard, and a settings file second to the environment

Date: 2026-12-11 · Status: accepted

## Context
A new server needed an `.env` with an address and two secrets made on a command line before it would start. John
asked (2026-12-11) for a server that can be started with nothing and set up in the browser, without taking away
the other way: a server whose own `.env` is in place must be recognised and keep working.

## Decision
- **Two places for a server's settings, with a fixed order.** The environment (someone's own `.env`, through
  compose) always wins. For what it leaves open, the server reads a settings file in the same format from its data
  folder (`foodcost.env` next to the SQLite file; `SETTINGS_FILE` moves it). An empty value in the environment
  counts as not set, so the compose file can pass every setting through.
- **Set-up mode.** A server with no `BASE_URL` or no `BETTER_AUTH_SECRET` after reading both starts as a different,
  much smaller server (`apps/server/src/setup-mode.ts`): no database, no accounts, only the wizard and its one
  route. Everything else under `/api` answers 503. When the wizard's answers are saved it closes and the real
  server starts in the same process.
- **A one-time code proves who is setting up.** It is random, printed in the log (and written to `setup-code.txt` in
  the data folder), and gone after set-up. Ten wrong codes and the server stops listening to codes until it is
  restarted. Without it, whoever finds a fresh server on a public address first would own it.
- **The wizard asks only what is open**: the address (filled in from the browser), SQLite or a PostgreSQL address
  (tested; a superuser account is refused, because row-level security would not apply), food costing or shift
  planning (`START_APP`), and the name on the screens. It makes the sign-in secret and the seal key itself and
  shows the seal key once. The account and the business are still made on the existing first screen.
- **Server settings screen** (Admin, Server settings; `apps/server/src/server-routes.ts`): every setting with where
  it comes from. What is in the settings file can be changed there (`CHANGEABLE` in `settings-file.ts`); what the
  environment sets is shown and not changeable; secrets are shown as set or not set, never sent. The file can be
  downloaded. It is for the owner of the first business made on the server, and a change or a download needs the
  password again. **A change applies at the next restart**: most of these settings are read once at start, and a
  server that is half on old settings is harder to reason about than one restart.

## Consequences
- The seal key and sign-in secret of a wizard-made server sit in the data volume beside the database. That is
  weaker than a key kept apart: whoever copies the volume has both. The wizard says to keep a copy elsewhere, and a
  key in `.env` still wins for those who want it apart. The file is written with mode 600.
- Not in the wizard: the port and starting a PostgreSQL server (compose decides both before the app runs),
  `TRUSTED_PROXIES` (a wrong value typed in a browser could lock everyone out), and moving between SQLite and
  PostgreSQL (the database is chosen once).
- "Server owner" is a new idea with a deliberately narrow meaning (owner of the oldest business). One business per
  server is the normal case; a hosting set-up with many would want its own operator role later.
- `docker-compose.yml` no longer refuses to start without `BASE_URL` and `BETTER_AUTH_SECRET`.

## Changed 2026-12-11: a setting changed on the screen wins over the environment
John runs the server from a compose stack whose `.env` passes every setting, so the screen showed all of them as
"set in .env" and none could be changed; he asked to change them in the app. The app can't rewrite the environment
it was started with, so the order now has one exception: a setting in `CHANGEABLE` (address, name, start app, backup
time, time zone, sign-in rules) that the owner saves on the screen with another value than the environment's is
written to the settings file and named in its `SET_ON_SCREEN` line, and `mergeSettings` uses the file's value for
the names on that line. The screen shows both values and has a button back to the environment's; the start log names
what was taken from the file. Saving the environment's own value, or nothing, takes the name off the line.
Still only in the environment or by hand: the sign-in secret (a new one signs everyone out), the seal key (a new one
makes sealed data unreadable), the database and the folders (the server would start empty), the port and the
proxies. `SET_ON_SCREEN` is ignored for those, whatever the file says.

## Amendment, 2026-12-15: the proxies can be changed on the settings screen
John chose to make `TRUSTED_PROXIES` changeable on Server settings (not in the wizard). The worry above was a value
that stops the server or locks people out. The rule now checks the value with the same parser the start uses, so a
typing mistake is refused at save and can never stop a start; it takes at most 20 entries; and it refuses a range
wider than /8 (IPv4) or /16 (IPv6), because trusting every address would let any visitor write their own address into
`X-Forwarded-For` and walk around the sign-in limits. A wrong but valid value is put right on the same screen.

