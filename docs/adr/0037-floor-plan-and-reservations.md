# 0037 The floor plan and reservations

Date: 2026-12-18 · Status: accepted (phase 1, the floor plan, built; reservations wait behind it)

## Context
John wants reservations that staff enter when guests call ahead, with a check against the tables and their seats, and a
table reserved for a known or unknown number of people, with or without a pre-ordered meal. That needs a floor plan
first: zones and tables per site, with seats, shared by reservations now and by table service on the till later. The plan
doc "Reservations (staff-entered): plan" (17 and 18 December 2026) holds the phases and the decisions D1 to D8.

## Decision
- **One optional part, `floor`, for the floor plan and the reservations** (ADR 0034): a switch (`apps.floor`), needs
  nothing, on until switched off for a business that starts with food costing and off for a shift-only install. Off
  closes `/floor` (403 `appOff`) and later `/reservations`; data stays. One switch, not two, so the combinations that are
  tested (`part-combinations.test.ts`) stay a number a person can reason about; reservations work without tables, with
  free text, so the plan is not a precondition for booking.
- **Tables** `floor_zones` and `floor_tables` (migration 0071): per site, a zone (terrace, bar, main room) and tables
  with a name, seats, an optional smallest party, a shape (round, square, rectangle), a place and a size on the plan,
  and whether the table may be joined to others. The place is `x`, `y`, `w`, `h` in thousandths of the room (0 to 1000),
  never pixels, so the plan draws at any size. A table's name is unique within its site, ignoring capitals.
- **Changes go through `createRow`, `updateRow` and `deleteRow`**, so they can be undone from the history. A zone that is
  removed leaves its tables on the plan with no zone. Once reservations name tables, a table that one names is archived
  instead of deleted (`archived_at` is there for it).
- **Rights**: `floor.read` (owners, admins, managers, front of house, kitchen staff and viewers) and `floor.write`
  (owners, admins and managers); the small preset `edit_floor_plan`. The routes are not behind the back office door:
  front of house reads the plan from the phone app. Never reachable with an API token (`APP_ONLY`).
- **Backup**: both tables are in the base of every backup file, like kitchen stations; a restore matches a zone and a table by
  site and name, never removes one, and gives a zone back to its tables through the id map.
- **The editor** is in the back office (Floor plan): the plan drawn as a square, a table dragged or moved with the arrow keys
  (10 at a time, 50 with Shift), and a form for the rest. It is not a design tool: no walls, layers or imported drawings.
- **Parked orders for any day** (John, 18 December): an order can be parked up to a year ahead so a reservation can carry a
  pre-order; kitchen and prep displays list only parked orders wanted within the next day.

## Not yet built (the plan doc has the phases)
Bookings, the availability engine (tables free for the whole stay, a combination in one zone for a large party, the
nearest times when none is free), dwell time by party size, the day list and Home tile on the phone app, the "Arriving"
strip on kitchen displays, and the pre-order link to parked orders.

## Consequences
- A new route under `/floor` is closed by the switch through `appsOfPath`; a new table of the floor goes into
  `packages/backup` (`tables.ts`, `parts.ts`, `restore.ts`) and the history.
- Table service on the till will name a table of this plan through an optional field of the till contract, in a later
  minor version; until then the table of an order stays free text.

## Amendment: the kitchen plan (John, 18 December)
John wants a floor plan of the kitchen too: work stations, storage places for the Stock app, and the places of screens, created and
moved on a plan. Built in three phases.
- **One more plan per site, not a second model.** Walls and furniture say which room they are in (`room`: `dining`, as before, or
  `kitchen`; migration 0075), `listPlan` takes the room, and the kitchen has its own furniture kinds (`ROOM_KINDS`: fridge, freezer,
  shelving, sink, oven, hob, worktop, dishwasher, besides door, stairs and cupboard). Tables and zones exist in the dining room only.
- **Marks, not new columns on stations or stock places.** `floor_marks` places one kitchen station (`station_id`) or one stock location
  (`location_id`) on the kitchen plan, with a box and a rotation in thousandths of the room. The `stations` and `stock_locations`
  tables are not touched, so the Stock app's model stays flat and a plan can be thrown away without losing anything. A mark whose
  station or place is archived or gone shows nothing; the station or place itself is never deleted by taking it off the plan.
  One mark per station and per place.
- **Backup**: `floor_marks` travels with the stock part (it needs stock locations, which that part holds; stations are in the base) and
  is left out of a file without it; a restore matches a mark by site, station and place.
- **Screens** (phase 3) keep their spot in their own `config` (so the menu part's backup carries it), not in `floor_marks`.

  Built: `config.spot` `{ x, y }` in thousandths of the room, written only by `setScreenSpot` (`PUT /screens/:id/spot`, `device write`).
  The Screens form never sends it and `updateScreen` keeps it, so saving a screen's settings does not move it. A restore writes the
  config as it is, so the spot comes back with the screen. The kitchen plan shows the paired screens of the site as squares to drag.
- **Phase 2**: a read-only map (`@foodcost/ui/kitchen-map`) lights an item's storage places, from the inventory app's item page and the
  phone app's Stock screen; it is fetched on first use.

- **Walk order** (the optional last part, John 18 December): `walkOrder` (`@foodcost/ui/walk-order`) reads the storage places of the kitchen plan
  in four bands from the top, each walked the other way from the one before. The inventory stocktake offers "Count in walk order" while
  two of the site's places are on the plan; the choice is not saved and the set-up order stays the default. Places not on the plan come last.

## Amendment: a draft of the room from photos (John, 18 December)
John wants a rough plan drawn from photos of a room, for the kitchen and for the front of house. Plan doc: "Kitchen floor plan from photos" (option A).
- **A draft, never a record.** `POST /floor/draft` takes 3 to 12 photos (each made small in the browser, at most 1.5 MB, JPEG, PNG or WebP by their first bytes) and
  asks Anthropic, with the business's own key from the invoice reader settings (`photoReaderConfig`; an Anthropic key only, never OpenAI), for the corners of the
  room in metres and its doors and windows. The photos are not kept, the request is written to the security log (`floor.photo_draft`, a count only) and the call
  is made outside any company transaction. The answer is checked by `readingFrom` (`packages/floor/src/draft.ts`: 3 to 23 corners, a room of at least a square
  metre, nothing over 200 m, an opening dropped when it is not on a wall; walls that cross are kept and said) and drawn by `fitDraft`.
- **Any shape.** The outline is a polygon: L-shapes, alcoves, angled walls and curves as short straight walls. It is fitted into the plan's square, in proportion and
  centred, and a door or window turns to lie along its wall (a box kept inside the room before it is turned, so a wide opening near the edge is made narrower, not moved).
- **One measurement sets the size.** The reader's metres are a guess; one wall the person measured (`anchor`: wall and metres) scales the whole draft
  (`POST /floor/draft/fit`, no photos, no key). The plan itself has no units, so the size only shows in the review and in the lengths it lists.
- **Keep writes, nothing before.** `POST /floor/draft/keep` writes the wall and the openings in one save (one Undo), recomputed on the server from the reading and the
  anchor, never from what the screen drew. A plan that already has walls, doors or windows is changed only with `replace: true` (those are taken off; furniture, marks,
  tables and zones stay).
- **Windows** are a new furniture kind in both rooms. A door or window put down within 40 of a wall settles on it (`settleOnWall`, `snap.ts`).
- **Reshaping:** the kitchen plan has the wall list and the draggable corner points of the front-of-house plan (`Walls` in `floor-parts.tsx`, `useAnchors`).
- **Not built, on purpose:** reading a LiDAR scan, keeping the photos.


## Amendment: furniture, equipment and tables from photos (John, 18 December)
John asked for the photo draft to include equipment and tables, on both plans. The reading gets `pieces` (furniture and equipment: kind from that room's `ROOM_KINDS` without door and window, the middle, width, depth, rotation) and, for the dining room only, `tables` (shape, middle, east-west and north-south extent, seats counted from chairs). They use the metres of the outline, so the one typed length scales them too, and `fitDraft` keeps each box inside the room.
- `readingFrom(input, room)` drops kinds that do not belong in the room, so a kitchen never gets tables or a sofa; the prompt and the answer's schema list only that room's kinds.
- `keepDraft` adds them only with `things: true` (the screen's box, ticked to start). It never moves, renames or removes what is already on the plan, also with `replace: true`, which still concerns only walls, doors and windows. Tables are named T1, T2... skipping names the site uses; a person renames them on the plan.
- On screen they are boxes in the draft like the doors; the person corrects them on the plan afterwards. Still a reading of pictures: what no photo shows is not listed.
