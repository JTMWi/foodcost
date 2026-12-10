# 0013 Kitchen screens never act as a till

Date: 2026-12-10 · Status: accepted

## Context
FPS Finance counts a kitchen screen, printer or tablet as a till when it shows prices or lets customers pay
(fine from €1,500). Kitchen and bar tickets never show amounts. John wants touchscreen kitchen displays that
cooks work on (10 Dec 2026).

## Decision
- The kitchen display, kitchen printers and the inventory app get an order view built on the server with no
  money fields: dish, quantity, options, table, station, times. The view is a separate type with no price,
  total, VAT or payment field, and a test checks the JSON the server sends.
- Options without a surcharge (warm, cold) live only here and never go to an FDM.
- No foodcost screen has a pay, bill, print-receipt or price-edit-at-sale action; those exist only in a till.
- Device tokens of kind `kds` cannot call any till, payment or price route.

## Consequences
- The kitchen display works the same in all three fiscal modes (ADR 0010) and needs no certification.
- Kitchen screens are touchscreens: cooks mark an order ready, report a longer wait, mark a dish unavailable or
  sold out, and open serving and plating instructions from the recipe. Each action is an event in `events` with
  no amounts.
- Foodcost sends those to the till as kitchen events in the till contract (ADR 0011), so servers' handhelds can
  warn about an unavailable dish and show that an order is ready.
