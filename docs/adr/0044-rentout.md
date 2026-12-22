# 0044: RentOut, equipment rental as a product of its own

Status: accepted (22 Dec 2026, phase 0 of the plan "Rental module: plan")

## Context

John wants to rent out equipment (and later perhaps vehicles) with the same base as Foodcost: sign-in, roles, sites, backup, accounting and the till. The product is called RentOut. It must install on its own and show nothing food-related. Foodcost and Shifty must behave exactly as they do now.

## Decision

- A third install mode, `START_APP=rental` (product name RentOut, `defaultProductName` in `packages/auth/src/apps.ts`). The set-up wizard needs no new question: an install made for RentOut gets `START_APP=rental` from its compose file, so the wizard asks nothing about it. The choice in the wizard of the other installs is unchanged.
- A new part `apps.rental` (ADR 0034 pattern): stands on nothing, on only where the install is for it (`appDefaults("rental")`), closes its routes (`^/rental`, `RENTAL` in `app-routes.ts`) while off, data stays. Every other install has it off and its answers from `GET /apps` do not name it, so what they read is byte for byte as before. In a rental install food costing, stock, shifts, the till and every other part are off by default, so their routes answer 403 with `appOff`.
- Rights: a new resource `rental` with `read`, `write`, `handover` and `price` (owner, admin and manager have all four; presets `handle_rentals` and `set_rental_prices`). No ready-made role of the other installs gets it. The permissions record gains only these lines; no other role's rights moved.
- The front end is a small app of its own, `apps/rentout` at `/rent/` (`RENT_ROOT`), made like Shifty: sign-in and the account page stay in the shared phone app at the front door, which in a rental install shows only the name RentOut, redirects to `/rent/` after sign-in and hides the page about changes to recipes and prices. `apps/rentout` imports no food costing code and has no food word in its texts; `apps/server/test/rental-alone.test.ts` checks both, and that the server's refusals in this mode say nothing about food.
- The route `GET /rental/overview` only answers zeros: the assets, calendar and bookings are the next phases.
- Two images, one source: CI will build a Foodcost image and a RentOut image from the same commit under the same version, so one update reaches both (the RentOut image starts as a mode of this code; a stripped image without the food code is a possible later step). Built in `ci.yml`: the `publish` job builds the same Dockerfile a second time with `--build-arg START_APP=rental` (the last lines of the Dockerfile, so every layer before them is shared) and pushes it as `ghcr.io/jtmwi/rentout` with the same tags (`main`, `next`, `sha-<commit>`, and `latest` from main). `docker-compose.rentout.yml` starts it as RentOut.

## Not built (phase 0)

- Assets, rate cards, bookings, the availability check, deposits, hand-over checklists, invoices, the till link, the public request page (phases 1 to 7 of the plan).
- A RentOut-specific list of ready-made roles: the built-in role names of the other installs (cook, chef, kitchen help, front of house) still exist and appear on the Roles and Team screens of the back office. A rental install should offer only rental roles and say nothing food-related there; that is the first thing to do before RentOut is used by anyone.
- Dutch and French words for the rental screens and the two new server sentences (shown in English until then).
