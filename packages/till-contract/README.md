# @foodcost/till-contract

The messages Foodcost and a till send each other (ADR 0011): the shapes as TypeScript types, the same shapes as
JSON Schemas, one sample message per shape, and a small checker. Nothing else: no database, no network, no
dependency.

**Licence: MIT** (see `LICENSE`), unlike the rest of this repository, which is GPL-3.0. That is on purpose: a till
under another licence can use this package without taking on the GPL. For the same reason this package imports
nothing from the rest of the repository, and a test keeps it that way.

## What is in it

| Message | Direction | Since |
| --- | --- | --- |
| `MenuVersion` | Foodcost to till | 0.1.0 |

Till settings, till staff, and sale, order, clock and kitchen events come with the `/till/v1` routes.

## Rules

- `CONTRACT_VERSION` follows the package version. A change that an older till can't read (a field removed, renamed
  or given another meaning, a new required field) is a new major version and a new route version; a new optional
  field is a minor version.
- Every schema refuses fields it does not name, so a typo fails a test on either side instead of being ignored.
- Both sides test against the samples in `src/samples.ts`.
- Money is integer cents, VAT included. Times are epoch milliseconds. Ids are text.
