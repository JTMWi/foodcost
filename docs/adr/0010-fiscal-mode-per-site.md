# 0010 Each site is fiscal one way: a registered till or our own till

Date: 2026-12-10 · Status: accepted

## Context
John wants foodcost to work with registered tills (Unipos, Odoo) and to get a till of our own certified for
GKS 2.0. A GKS 2.0 till sends every event to a certified Fiscal Data Module (FDM), which signs it and computes
the VAT. The FDM accepts connections only from its own till, FPS Finance and its maker. Proposal and the official
rules it follows: https://claude.ai/artifact/Pa7M1nd7aHUsdbsgWxKwWk (reviewed by John, 10 Dec 2026).

## Decision
- **One mode per site.** `sites.fiscal_mode` is `none` (no GKS duty), `external_till` (a registered till we
  bought signs the sales) or `own_till` (the foodcost till signs them, ADR 0011). One mode at a time; changing it
  is a recorded change. `has_registered_till` shipped earlier and stays; read `fiscal_mode` instead.
- **Foodcost never talks to an FDM.** Both till modes reach foodcost through `TillAdapter` (ADR 0006): a bought
  till through its maker's API, our own till through the till contract (ADR 0011), as one more adapter. The port
  to the FDM lives only in the till's own repository.
- **Foodcost never signs, prints a VAT receipt or takes a payment.** In both till modes it sends the catalogue
  and reads fired orders and closed sales.
- **Orders taken in foodcost** (a later QR or kiosk order) always end in the site's till: pushed into the bought
  till's API, or into our till as its robot user.
- **The catalogue carries what a GKS till needs** (migration 0014): a product code the person sets (the official
  tests use ids such as 10006), a department with code and name, a quantity type, an open-price flag, a kind
  (dish, voucher, deposit), a VAT code per price where the percentage can't tell it (`vatCode` in
  `@foodcost/costing`), and price shares on components for menus with mixed rates. A site carries its trading
  name, receipt address, receipt language and whether cash is taken; a company its VAT number.

## Consequences
- One catalogue and one sales model serve both modes. Sales figures in foodcost are management numbers, checked
  against the till's daily Z report; any report a till makes itself must match its own Z reports, so those stay
  in the till.
- A product code is never given to another product, also after the first one is deleted, so an old receipt always
  points at one product. The database refuses two live products with one code; the screens that set codes must
  refuse a retired one.
- The receipt address is the establishment's business address, printed on every receipt, so it is stored as
  plain text. Staff addresses stay sealed (ADR 0004).
- The screens for these fields come with the till contract; until then they keep their defaults, and saving a
  menu item keeps what was set.
