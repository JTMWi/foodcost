# 0023: Backups keep the price history

2026-12-12. Price history is read from the change rows of ingredients, which a backup did not carry, so a restore into an
empty business lost every earlier price.

- The backup file has an optional list `priceHistory` (the change rows of the `ingredients` table). Older files have none and
  restore as before.
- A restore writes these rows back as one batch of their own, before the ingredients, so the order of prices stays right.
  A row already here (same ingredient, time, kind, wording and result) is skipped, so restoring twice adds nothing. Into another
  business the ingredient ids are the new ones and no user is named.
- The rest of the change history still stays with the server. Undo skips nothing new: undoing a restore does not remove the prices.
- Undo of a change now compares only the columns the change recorded, so a column added by a later update no longer blocks it.
- The whole-server database copy is moved off the disk by the host (README), not by the app.
