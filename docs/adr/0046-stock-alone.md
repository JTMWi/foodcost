# 0046: Stock alone, an install without recipes and food costing

Status: accepted (27 Dec 2026, phase 1; John chose "option 1, keep prices")

## Context

John wants the Stock app to be usable on its own: counts, places, moves, waste, supplier orders and stock value, with nothing about recipes, the menu or costing. ADR 0034 made stock an add-on of food costing (John, C2, 16 Dec) because stock counts the ingredient list that food costing keeps. This record reverses that for one kind of install only.

## Decision

- A fourth install mode, `START_APP=stock` (product name Stock, `defaultProductName`). Like RentOut (ADR 0044) it is chosen by the compose file (`docker-compose.stock.yml`), so the set-up wizard asks nothing new, and it is the same image and the same database: no separate build.
- In that install stock stands on nothing (`needsOf` in `packages/auth/src/apps.ts`; `withNeeds` and `getCompanyApps` take the install's start). Every other install keeps `stock` standing on food costing, as before.
- `appDefaults("stock")`: stock and the inventory app on, everything else off. A business can still switch more parts on in the back office, Apps; food costing switched on turns the recipe parts of stock on with it, and no data moves. The last of stock, food costing and shift planning cannot be switched off.
- The ingredient and supplier list belongs to both: `/ingredients`, `/vendors`, `/vendor-papers`, `/groups` and `/barcodes` open while food costing or stock is on (`isStockList`). What reads recipes from it (`/ingredients/:id/used-in`) stays with food costing.
- What only makes sense with recipes stays closed without food costing (`STOCK_RECIPES`: planned batches, asks between sites, order notes that read plans). An item made from a recipe, "made", and a dish sold are refused on `POST /stock/items` and `POST /stock/used` with `appOff: "kitchen"`.
- Prices stay: supplier prices, stock value, waste value and order totals are not recipe costing (John: "keep prices").

## Not built yet (phase 2)

- The front door: after sign-in the phone app should open the Stock app (`/inventory/`) and show no recipe, price or menu tabs.
- The Stock app itself still has the Plans screen, "made" and recipe words; they need hiding or cutting, and a test like `rental-alone.test.ts` for words and imports.
- The Roles and Team screens still list kitchen roles (as in RentOut).
- Optionally a second published image under its own name.
