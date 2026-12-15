/**
 * The blocks of Home (ADR 0032, "Blocks a person can arrange"), by the id a saved layout names them with, in the order Home
 * draws them while nobody chose another. A block is drawn only when the server answered something for it, so this list
 * says where a block goes, never who may see it. A new block is a new id here and a case in `@foodcost/ui/home`.
 */
export const HOME_DEFAULT = [
  "next-shift",
  "clock",
  "hours",
  "student",
  "extra-days",
  "tasks",
  "who-is-in",
  "answers",
  "due",
  "low-stock",
  "orders",
  "sold",
  "supplier-prices",
] as const;
export type HomeBlockId = (typeof HOME_DEFAULT)[number];
