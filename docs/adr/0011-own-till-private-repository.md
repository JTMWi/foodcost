# 0011 Our till is a separate product in a private repository

Date: 2026-12-10 · Status: accepted

## Context
Every installed GKS 2.0 till must match the certified version, and an update may be installed only after FPS
Finance certifies it. If the till shipped as part of this app, each recipe or stock release would be a till
change. John wants the till to be a stand-alone add-on under a closed licence that integrates seamlessly with
foodcost, while foodcost stays GPL-3.0 (decided 10 Dec 2026). Options compared in
https://claude.ai/artifact/Pa7M1nd7aHUsdbsgWxKwWk, "How the private till integrates".

## Decision
- **The till lives in its own private repository** (`JTMWi/foodcost-till`), closed licence. It holds everything
  that is certified: fiscal event building and the FDM port, the till screens, and the hub (the till's back end
  on the site's network, the only part that talks to the FDM). Its decisions are in its own `docs/adr`, starting
  with the fiscal journal (written up in the proposal as "ADR 0012", a number left unused here).
- **One public contract.** Foodcost and the till meet only through `@foodcost/till-contract`, a small package
  in this repository: JSON Schemas, types and a sample message for menu versions, till settings, till staff, and
  sale, order, clock and kitchen events. It is published under the MIT licence and the till pins an exact
  version. Foodcost serves it on `/till/v1` routes; a change that breaks an older till gets a new route version.
- **Menus go over as numbered versions.** Foodcost publishes a `menu_versions` row each time a menu is made or
  changed; a manager imports it on the till. A menu version is data, so it needs no recertification (to be
  confirmed with a certifier). A published version is never edited or deleted. The till never reads foodcost's
  database or calls its code.
- **The hub is one enrolled device.** It enrols in foodcost as a device of kind `pos` and uses that device
  token. It sends sale, order and clock events back, each with its own event id, so a resend is a no-op. Foodcost
  records them through the own-till `TillAdapter` (ADR 0010), so stock, the kitchen display and reports work
  exactly as with a bought till.
- **One sign-in and one look.** Staff sign in to the till with their foodcost account, and the till uses
  foodcost's design tokens, also published under MIT.
- **A till simulator in this repository** speaks the contract, so foodcost's tests, the kitchen display and the
  stock pipeline run without the private code.
- **Devices.** Selling and order taking on our till happen only on company handhelds and counter terminals,
  because the FDM must be given a hardware serial number or MAC address per device and a phone's browser can
  read neither. That rule lives in the till. Everywhere else, including sites with a bought till or no till and
  every foodcost app (inventory, kitchen screens, tasks), staff may use their own phones, signed in as
  themselves, wherever no rule or specification forbids it.

## Consequences
- Foodcost releases never touch the certificate, and the certification file describes only the till repository.
  Foodcost holds no fiscal code and no fiscal tables, and its backups hold no fiscal records.
- The licence boundary is the API plus the MIT packages. No code is copied between the two repositories: a
  helper both sides need moves into an MIT package first. This works because John holds the copyright to all of
  foodcost so far; outside contributions would need a contributor agreement before such a move.
- A staff member's national number leaves foodcost only on the till staff route, only to an enrolled hub at a
  site in `own_till` mode, and each send is written with `logSecurity`. The hub seals it with its own key.
- Some duplication is accepted: the till reads a menu snapshot instead of calling kitchen code, and changes to
  the till wait for certification, while recipes, stock and the kitchen display keep their own pace.
- Not built yet: the contract package, the `/till/v1` routes, the own-till adapter and the simulator. They come
  with the kitchen display, their first user.

## Amendment, 2026-12-15: the build starts with the contract
John decided to start the till (plan: https://claude.ai/artifact/MYmhLJC6kakA5TiFt4s27X). Phase 1 is on this side:
- `packages/till-contract` exists, MIT, with its own `LICENSE`, no dependency and no import from the repository. It
  brings its own small schema checker, so neither side needs a schema library. Its first message is `MenuVersion`.
- A menu version holds only dishes a till can sell: with a menu group, a price and a VAT code. The
  others are left out and named with the reason, so publishing never fails on one unfinished dish. Prices go over
  VAT included, because a till sells to guests; a price typed at the till goes over as 0.
- Publishing the same menu again answers the last version instead of using a new number.
- Menus with parts at different VAT rates (price shares) are not in the first contract: they come with combos,
  after the first certified version.
- Decided the same day: stock moves when the kitchen marks a dish done (a dish with no kitchen step at payment),
  and clocking in on the till is also the timesheet's clock-in.

## Amendment, 2026-12-15: enrolling the hub, and events instead of an adapter
- A hub is enrolled the way a screen is paired: it shows a code, someone who may change devices types it in the back
  office and picks the site. Unlike a screen, the hub is no browser, so it gets its token once in the answer to its
  poll and sends it as a Bearer token afterwards. A site has one live hub; enrolling one sets the site to `own_till`,
  and a site on another till is refused until that is changed on purpose.
- Our own till pushes what happened (`EventBatch` on `POST /api/till/v1/events`); Foodcost never asks it for sales.
  So the own till is not a `TillAdapter` (that contract, ADR 0006, is for tills we read from and stays parked).
  `recordTillEvent` is the one function acting on an event. It answers per event (recorded, duplicate, ignored,
  refused), so one bad event never holds up the batch, and the event id makes a resend harmless.
- A sale arrives after the till signed it and is stored as a `till.sale` event: lines, total and how it was paid,
  no signature, no FDM data. It is a figure for reports, to be checked against the till's Z report.
- Training-mode events are answered `ignored`: nothing of a training session reaches the kitchen, stock or figures.
- Still to come in phase 1: till staff and clock events, what the kitchen tells the till, the simulator and the screens.

## Amendment, 2026-12-15: product codes, and the simulator lives in the contract package
- A product code is compared without minding capitals and is never given to another product: not while a dish has it, and not
  later once a published menu version carried it, because the till's records name products by code. A published dish keeps its
  code; before the first version with it, the code may still change. Setting a code is not an undoable edit, so the change history
  can never move one.
- A menu group (called a department before migration 0104 and contract 0.11.0) that is taken off the list is archived, not deleted: older versions name it.
- The till's side of the routes (`tillClient`) and a pretend service (`simulateService`) are in the MIT contract package rather
  than in a package of their own: the till repository needs the same client and the same test data, and both are a few lines
  without a dependency. The simulator command is the only file there that touches the file system.

## Amendment, 2026-12-15: national numbers are off until switched on per till
The decision above lets a national number leave foodcost on the till staff route, to an enrolled hub at an `own_till` site.
Enrolling a hub only takes the right to change devices, which a manager has, while national numbers are for `hr` readers only.
Anyone who can enrol a hub could enrol a program of their own and read every number. So:
- The staff route sends names always and national numbers only while the hub's own setting says so. A new hub has it off.
- Switching it on or off takes both rights (devices and reading `hr` data) and the password again, and is logged.
- Each answer that carries numbers is logged with the till and the count, never a number. A hub that asks with the ETag of
  what it has gets a 304 and no log line, so the log shows when numbers actually went out.
- A till that is not sent a number asks for it on its own screen; that is the till's matter.

Also decided here: a clock event from the till goes through the same `clockAction` as a phone or the kiosk (source `till`),
so the till and the timesheet can never disagree; and the kitchen's state is asked by the till (`GET /kitchen`), not pushed,
because the hub sits behind the site's router and Foodcost can't reach it.

Amendment (16 Dec, contract 0.4.0): the establishment unit number a fiscal message needs comes from Foodcost's site
setting, not from a number typed at the hub. `GET /site` answers `establishmentNumber` as ten digits, or null when the
site has none or what is typed is not ten digits. One place to type it, so the hub and the Sites screen cannot disagree.

Amendment (17 Dec, contract 0.5.0): rounds for later. `order.sent` may carry `readyAt`, the time the guests want the round
(epoch ms, at most a year ahead; a display lists the next day only). The kitchen parks it: kitchen displays list it as "Coming up" and show it as a normal order
the longest minutes to plate of its dishes before that time; a cook can start it earlier. The new event `order.released` is a
server starting a parked round on the till; the kitchen's own release by a cook is seen by the till in `GET /kitchen`, where an
order that still waits carries `parkedUntil` (optional). A `readyAt` that has already passed (the till was offline) is made now,
not refused. All three additions are optional, so a till built on 0.4.0 keeps working. The fiscal side is unchanged: a parked
round is not a registration, the sale is closed and signed at payment as before. The till repository takes the contract at the
new commit and adds "For later" to sending a round and "Send now" to a parked one; nothing is copied between the repositories.

Amendment (18 Dec, contract 0.6.0): the look of the till screen is a back office choice per site, made by a manager. `TillSettings` gains
optional `trainingDisplay` (`band` or `background`: how Training mode shows, a red band around the screen or a light red background)
and `layout` (a preset and the order of the working tabs). `TillStaff` members gain optional `manager`, true when the person's login
may change devices (`device write`), so the till can keep its Training switch, Kas and Reports behind a manager's own PIN. All three are
optional, so a till built on 0.5.0 keeps working. Dragging and resizing the blocks of the till screen is a later step. The fiscal side
is unchanged: none of this changes what is registered.
