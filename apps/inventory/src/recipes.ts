/*
 * Whether this business keeps recipes (food costing, ADR 0034/0046). The Stock app works with or without them: in an install made for
 * stock alone nothing about recipes is drawn. Set once from `GET /kitchen/apps`; a part the answer does not name counts as on.
 */
let on = true;
export const setRecipes = (apps: Record<string, boolean | undefined> | undefined): void => {
  on = apps?.kitchen !== false;
};
export const recipesOn = (): boolean => on;
