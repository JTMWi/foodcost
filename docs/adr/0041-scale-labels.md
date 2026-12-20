# 0041: Labels from a label scale

Status: accepted (20 Dec 2026, phase 2 of the kiosk, scale and online sales plan)

## Context

A label scale prints an EAN-13 that starts with 2 and holds the product and its weight: `2 <product digits> <weight digits> <check digit>`. John chose to start with these labels; a scale connected live (to weigh at the till) waits for the scale's make and model.

## Decision

- `readScaleLabel` (`packages/till-contract/src/scale-label.ts`, MIT) reads such a code: 13 digits, starts with 2, right check digit, weight in grams greater than 0. The part before the weight is the product's key. It lives in the MIT package so the closed till can use the same rule without copying code.
- A business switches it on and says how many digits the weight takes (4 or 5): company setting `scale.labels` (`getScaleLabels`/`setScaleLabels`, `GET`/`PUT /barcodes/scale-labels`, read by whoever scans, written with `settings write`, in the backup with the inventory part, app only). Off by default.
- A product's barcode is the key (for example `2123456`), saved like any barcode. No new table or migration.
- `GET /barcodes/lookup` tries the exact code first, so an in-store code starting with 2 is never read as a label, and then the label's key. The answer carries `grams`.
- The stock app's Movement reads the label itself from the cached format, so it works offline, and adds the grams in the item's unit.

## Not built

- Labels with the price inside the code (they need a price per kg to turn into a weight).
- Weight units other than grams, and counting by piece from a label.
- Stocktake scans still only open the item.
- A scale connected live (needs the model; the reading belongs to the till hub). Approval of a scale for sales by weight is a question for the metrology service.
