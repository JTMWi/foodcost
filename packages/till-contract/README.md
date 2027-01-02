# @foodcost/till-contract

The messages Foodcost and a till send each other (ADR 0011): the shapes as TypeScript types, the same shapes as
JSON Schemas, one sample message per shape, and a small checker. Nothing else: no database, no network, no
dependency.

**Licence: MIT** (see `LICENSE`), unlike the rest of this repository, which is GPL-3.0. That is on purpose: a till
under another licence can use this package without taking on the GPL. For the same reason this package imports
nothing from the rest of the repository, and a test keeps it that way.

## What is in it

| Message                                                                                                             | Direction                  | Since |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----- |
| `MenuVersion`                                                                                                       | Foodcost to till           | 0.1.0 |
| `TillSettings`                                                                                                      | Foodcost to till           | 0.2.0 |
| `EventBatch` of `order.sent`, `order.changed`, `sale.closed`                                                        | Till to Foodcost           | 0.2.0 |
| `EventAnswer`                                                                                                       | Foodcost to till           | 0.2.0 |
| `TillStaff`                                                                                                         | Foodcost to till           | 0.3.0 |
| `KitchenState`                                                                                                      | Foodcost to till           | 0.3.0 |
| `clock.in`, `clock.out` in an `EventBatch`                                                                          | Till to Foodcost           | 0.3.0 |
| `establishmentNumber` in `TillSettings` (optional)                                                                  | Foodcost to till           | 0.4.0 |
| `trainingDisplay` and `layout` in `TillSettings` (optional), `manager` in `TillStaff` members (optional)            | Foodcost to till           | 0.6.0 |
| event `cash.counted` (optional: the drawer was counted at close, with the difference)                               | till to Foodcost           | 0.7.0 |
| `giftCard` on a `voucher` payment of `sale.closed`, and `POST /giftcards/check` (what is left on a gift card)       | both ways                  | 0.8.0 |
| `timedPrices` on a menu product (optional: a price that holds on certain days and hours), `timedPriceAt`            | Foodcost to till           | 0.9.0 |
| `registered` in `TillSettings` (optional: false = not a registered cash register), `pair({ registered })`            | both ways                  | 0.10.0 |
| layout presets `compact`, `list`, `wide_ticket` in `TillSettings`; the `x-till-contract` header of `tillClient`        | Foodcost to till           | 0.12.0 |
| `readyAt` in `order.sent` (optional), the event `order.released`, `parkedUntil` in `KitchenState` orders (optional) | Till to Foodcost, and back | 0.5.0 |
| `board` and `boardName` in `order.sent` (optional: put the order on the wait time screen, with the guest's name) | Till to Foodcost | 0.16.0 |
| `regions` in `TillSettings.layout` (optional: where the order screen's product grid, ticket and pay buttons stand per width, from the business's template; `regionFaults`) | Foodcost to till | 0.15.0 |

Still to come: breaks on the clock, money in and out, and the day's totals for checking against Foodcost's figures.

Besides the messages:

- `tillClient(server, fetch)` (`src/client.ts`): the till's side of the routes under `/api/till/v1` as plain calls (`pair`, `poll`, `site`,
  `menu`, `send`).
- `simulateService(menu, options)` (`src/simulate.ts`): a pretend table that orders from a menu version and pays, as the events a till
  would send. It signs nothing.
- `bin/simulate.ts`: the simulator, a command that uses both against a running server:
  `node packages/till-contract/bin/simulate.ts http://localhost:3000 [--tables 3] [--training] [--state till-simulator.json]`.
  The state file holds the till's key: keep it to yourself and out of git.

## Rules

- `CONTRACT_VERSION` follows the package version. A change that an older till can't read (a field removed, renamed
  or given another meaning, a new required field) is a new major version and a new route version; a new optional
  field is a minor version.
- Every schema refuses fields it does not name, so a typo fails a test on either side instead of being ignored.
- Both sides test against the samples in `src/samples.ts`.
- Money is integer cents, VAT included. Times are epoch milliseconds. Ids are text.
