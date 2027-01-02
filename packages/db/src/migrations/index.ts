import type { Kysely } from "kysely";
import { Migrator, type Migration, type MigrationResultSet } from "kysely/migration";
import type { Db, DbKind } from "../connect.ts";
import { foundation } from "./0001-foundation.ts";
import { peopleAndDevices } from "./0002-people-devices.ts";
import { history } from "./0003-history.ts";
import { catalogAndRecipes } from "./0004-catalog-recipes.ts";
import { menu } from "./0005-menu.ts";
import { stock } from "./0006-stock.ts";
import { images } from "./0007-images.ts";
import { barcodes } from "./0008-barcodes.ts";
import { invoices } from "./0009-invoices.ts";
import { security } from "./0010-security.ts";
import { apiTokens } from "./0011-api-tokens.ts";
import { inventory } from "./0012-inventory.ts";
import { ordering } from "./0013-ordering.ts";
import { tillReady } from "./0014-till-ready.ts";
import { lockoutPerAddress } from "./0015-lockout-per-address.ts";
import { historyPaging } from "./0016-history-paging.ts";
import { recipeYield } from "./0017-recipe-yield.ts";
import { prepStock } from "./0018-prep-stock.ts";
import { shiftsBase } from "./0019-shifts-base.ts";
import { roster } from "./0020-roster.ts";
import { checks } from "./0021-checks.ts";
import { shiftForm } from "./0022-shift-form.ts";
import { tasks } from "./0023-tasks.ts";
import { recipeTasks } from "./0024-recipe-tasks.ts";
import { recipeTaskParts } from "./0025-recipe-task-parts.ts";
import { clockAndTimesheets } from "./0026-clock-and-timesheets.ts";
import { mailOutbox } from "./0027-mail-outbox.ts";
import { swapsAndCalendar } from "./0028-swaps-and-calendar.ts";
import { companyRoles } from "./0029-company-roles.ts";
import { rolePlanReach } from "./0030-role-plan-reach.ts";
import { allergenCheck } from "./0031-allergen-check.ts";
import { personSettings } from "./0032-person-settings.ts";
import { foodLookups } from "./0033-food-lookups.ts";
import { screens } from "./0034-screens.ts";
import { ingredientPacks } from "./0035-ingredient-packs.ts";
import { menuDisplay } from "./0036-menu-display.ts";
import { productionPlans } from "./0037-production-plans.ts";
import { planPerson } from "./0038-plan-person.ts";
import { staffPins } from "./0039-staff-pins.ts";
import { allergenProposal } from "./0040-allergen-proposal.ts";
import { vendorLeadTime } from "./0041-vendor-lead-time.ts";
import { clockRules } from "./0042-clock-rules.ts";
import { planShares } from "./0043-plan-shares.ts";
import { displaySlides } from "./0044-display-slides.ts";
import { builtMenus } from "./0045-built-menus.ts";
import { pictureMenus } from "./0046-picture-menus.ts";
import { menuLayoutBefore } from "./0047-menu-layout-before.ts";
import { planTaskParts } from "./0048-plan-task-parts.ts";
import { taskDepartment } from "./0049-task-department.ts";
import { productionRequests } from "./0050-production-requests.ts";
import { orderGroup } from "./0051-order-group.ts";
import { unitRules } from "./0052-unit-rules.ts";
import { dishStations } from "./0053-dish-stations.ts";
import { vendorConditions } from "./0054-vendor-conditions.ts";
import { kitchenOrders } from "./0055-kitchen-orders.ts";
import { supplierPapers } from "./0056-supplier-papers.ts";
import { orderCorrections } from "./0057-order-corrections.ts";
import { pinLockCount } from "./0058-pin-lock-count.ts";
import { push } from "./0059-push.ts";
import { menuFonts } from "./0060-menu-fonts.ts";
import { orderDeadline } from "./0061-order-deadline.ts";
import { servingInstructions } from "./0062-serving-instructions.ts";
import { positionColour } from "./0063-position-colour.ts";
import { announcements } from "./0064-announcements.ts";
import { books } from "./0065-books.ts";
import { bills } from "./0066-bills.ts";
import { sales } from "./0067-sales.ts";
import { bank } from "./0068-bank.ts";
import { vatReturns } from "./0069-vat-returns.ts";
import { parkedOrders } from "./0070-parked-orders.ts";
import { floorPlan } from "./0071-floor-plan.ts";
import { floorShapes } from "./0072-floor-shapes.ts";
import { floorFurniture } from "./0073-floor-furniture.ts";
import { staffManagers } from "./0074-staff-managers.ts";
import { floorKitchen } from "./0075-floor-kitchen.ts";
import { invitationMail } from "./0076-invitation-mail.ts";
import { rolePlansTeam } from "./0077-role-plans-team.ts";
import { announcementAudience } from "./0078-announcement-audience.ts";
import { floorColours } from "./0079-floor-colours.ts";
import { floorChairs } from "./0080-floor-chairs.ts";
import { vendorOrderEmail } from "./0081-vendor-order-email.ts";
import { ingredientYield } from "./0082-ingredient-yield.ts";
import { taskRepeats } from "./0083-task-repeats.ts";
import { shelfOrder } from "./0084-shelf-order.ts";
import { orderKind } from "./0085-order-kind.ts";
import { quotes } from "./0086-quotes.ts";
import { quoteLinks } from "./0087-quote-links.ts";
import { giftCards } from "./0088-gift-cards.ts";
import { timedPrices } from "./0089-timed-prices.ts";
import { barcodePacks } from "./0090-barcode-packs.ts";
import { quoteWork } from "./0091-quote-work.ts";
import { quoteInvoices } from "./0092-quote-invoices.ts";
import { priceRequests } from "./0093-price-requests.ts";
import { loyalty } from "./0094-loyalty.ts";
import { priceRequestAnswers } from "./0095-price-request-answers.ts";
import { priceRequestUse } from "./0096-price-request-use.ts";
import { onlineOrders } from "./0097-online-orders.ts";
import { invitationPeople } from "./0098-invitation-people.ts";
import { tillRegistered } from "./0099-till-registered.ts";
import { loyaltyBirthday } from "./0100-loyalty-birthday.ts";
import { loyaltyConfirm } from "./0101-loyalty-confirm.ts";
import { quoteTerms } from "./0102-quote-terms.ts";
import { loyaltyOptin } from "./0103-loyalty-optin.ts";
import { menuGroups } from "./0104-menu-groups.ts";
import { loyaltyMailings } from "./0105-loyalty-mailings.ts";
import { rentalItems } from "./0106-rental-items.ts";
import { barUnits } from "./0107-bar-units.ts";
import { menuGroupTarget } from "./0108-menu-group-target.ts";
import { openContainers } from "./0109-open-containers.ts";
import { rentalBookings } from "./0110-rental-bookings.ts";
import { rentalHandover } from "./0111-rental-handover.ts";
import { rentalInvoice } from "./0112-rental-invoice.ts";
import { menuDishIds } from "./0113-menu-dish-ids.ts";
import { cookbooks } from "./0114-cookbooks.ts";
import { menuDailyLimit } from "./0115-menu-daily-limit.ts";
import { mealPlan } from "./0116-meal-plan.ts";
import { mealPlanMade } from "./0117-meal-plan-made.ts";
import { shoppingLists } from "./0118-shopping-lists.ts";
import { partners } from "./0119-partners.ts";
import { partnerTokens } from "./0120-partner-tokens.ts";
import { waitBoard } from "./0121-wait-board.ts";
import { foodSafety } from "./0122-food-safety.ts";

/**
 * On SQLite Kysely runs a migration's statements one by one, outside a transaction: one that fails half-way
 * leaves its first statements behind, is not recorded, and every later start then fails on "duplicate column".
 * So each SQLite migration runs inside a transaction of its own: it applies whole or not at all. (PostgreSQL
 * needs nothing here: Kysely runs a whole upgrade in one transaction there.) A migration must therefore never
 * switch `PRAGMA foreign_keys`, which SQLite ignores inside a transaction.
 */
export function allOrNothing(kind: DbKind, set: Record<string, Migration>): Record<string, Migration> {
  if (kind !== "sqlite") return set;
  const whole = (run: (db: Kysely<any>) => Promise<void>) => (db: Kysely<any>) => db.transaction().execute((trx) => run(trx));
  return Object.fromEntries(
    Object.entries(set).map(([name, m]) => [
      name,
      { up: whole((db) => m.up(db)), ...(m.down ? { down: whole((db) => m.down!(db)) } : {}) },
    ]),
  );
}

/** Migrations in order. Names sort, so keep the number prefix. Never edit one that has shipped: add a new one. */
export function migrations(kind: DbKind): Record<string, Migration> {
  return allOrNothing(kind, {
    "0001-foundation": foundation(kind),
    "0002-people-devices": peopleAndDevices(kind),
    "0003-history": history(kind),
    "0004-catalog-recipes": catalogAndRecipes(kind),
    "0005-menu": menu(kind),
    "0006-stock": stock(kind),
    "0007-images": images(kind),
    "0008-barcodes": barcodes(kind),
    "0009-invoices": invoices(kind),
    "0010-security": security(kind),
    "0011-api-tokens": apiTokens(kind),
    "0012-inventory": inventory(kind),
    "0013-ordering": ordering(kind),
    "0014-till-ready": tillReady(kind),
    "0015-lockout-per-address": lockoutPerAddress(kind),
    "0016-history-paging": historyPaging(kind),
    "0017-recipe-yield": recipeYield(kind),
    "0018-prep-stock": prepStock(kind),
    "0019-shifts-base": shiftsBase(kind),
    "0020-roster": roster(kind),
    "0021-checks": checks(kind),
    "0022-shift-form": shiftForm(kind),
    "0023-tasks": tasks(kind),
    "0024-recipe-tasks": recipeTasks(kind),
    "0025-recipe-task-parts": recipeTaskParts(kind),
    "0026-clock-and-timesheets": clockAndTimesheets(kind),
    "0027-mail-outbox": mailOutbox(kind),
    "0028-swaps-and-calendar": swapsAndCalendar(kind),
    "0029-company-roles": companyRoles(kind),
    "0030-role-plan-reach": rolePlanReach(),
    "0031-allergen-check": allergenCheck(),
    "0032-person-settings": personSettings(kind),
    "0033-food-lookups": foodLookups(kind),
    "0034-screens": screens(kind),
    "0035-ingredient-packs": ingredientPacks(kind),
    "0036-menu-display": menuDisplay(kind),
    "0037-production-plans": productionPlans(kind),
    "0038-plan-person": planPerson(kind),
    "0039-staff-pins": staffPins(kind),
    "0040-allergen-proposal": allergenProposal(),
    "0041-vendor-lead-time": vendorLeadTime(kind),
    "0042-clock-rules": clockRules(kind),
    "0043-plan-shares": planShares(kind),
    "0044-display-slides": displaySlides(kind),
    "0045-built-menus": builtMenus(kind),
    "0046-picture-menus": pictureMenus(kind),
    "0047-menu-layout-before": menuLayoutBefore(kind),
    "0048-plan-task-parts": planTaskParts(kind),
    "0049-task-department": taskDepartment(kind),
    "0050-production-requests": productionRequests(kind),
    "0051-order-group": orderGroup(kind),
    "0052-unit-rules": unitRules(kind),
    "0053-dish-stations": dishStations(kind),
    "0054-vendor-conditions": vendorConditions(kind),
    "0055-kitchen-orders": kitchenOrders(kind),
    "0056-supplier-papers": supplierPapers(kind),
    "0057-order-corrections": orderCorrections(kind),
    "0058-pin-lock-count": pinLockCount,
    "0059-push": push(kind),
    "0060-menu-fonts": menuFonts(kind),
    "0061-order-deadline": orderDeadline(kind),
    "0062-serving-instructions": servingInstructions(kind),
    "0063-position-colour": positionColour(kind),
    "0064-announcements": announcements(kind),
    "0065-books": books(kind),
    "0066-bills": bills(kind),
    "0067-sales": sales(kind),
    "0068-bank": bank(kind),
    "0069-vat-returns": vatReturns(kind),
    "0070-parked-orders": parkedOrders(kind),
    "0071-floor-plan": floorPlan(kind),
    "0072-floor-shapes": floorShapes(kind),
    "0073-floor-furniture": floorFurniture(kind),
    "0074-staff-managers": staffManagers(kind),
    "0075-floor-kitchen": floorKitchen(kind),
    "0076-invitation-mail": invitationMail(kind),
    "0077-role-plans-team": rolePlansTeam(),
    "0078-announcement-audience": announcementAudience(),
    "0079-floor-colours": floorColours(),
    "0080-floor-chairs": floorChairs(),
    "0081-vendor-order-email": vendorOrderEmail(),
    "0082-ingredient-yield": ingredientYield(),
    "0083-task-repeats": taskRepeats(kind),
    "0084-shelf-order": shelfOrder(),
    "0085-order-kind": orderKind(),
    "0086-quotes": quotes(kind),
    "0087-quote-links": quoteLinks(kind),
    "0088-gift-cards": giftCards(kind),
    "0089-timed-prices": timedPrices(kind),
    "0090-barcode-packs": barcodePacks(),
    "0091-quote-work": quoteWork,
    "0092-quote-invoices": quoteInvoices,
    "0093-price-requests": priceRequests(kind),
    "0094-loyalty": loyalty(kind),
    "0095-price-request-answers": priceRequestAnswers(kind),
    "0096-price-request-use": priceRequestUse(),
    "0097-online-orders": onlineOrders(kind),
    "0098-invitation-people": invitationPeople(kind),
    "0099-till-registered": tillRegistered(kind),
    "0100-loyalty-birthday": loyaltyBirthday(kind),
    "0101-loyalty-confirm": loyaltyConfirm(kind),
    "0102-quote-terms": quoteTerms,
    "0103-loyalty-optin": loyaltyOptin(kind),
    "0104-menu-groups": menuGroups(kind),
    "0105-loyalty-mailings": loyaltyMailings(kind),
    "0106-rental-items": rentalItems(kind),
    "0107-bar-units": barUnits(kind),
    "0108-menu-group-target": menuGroupTarget(kind),
    "0109-open-containers": openContainers(kind),
    "0110-rental-bookings": rentalBookings(kind),
    "0111-rental-handover": rentalHandover(kind),
    "0112-rental-invoice": rentalInvoice(kind),
    "0113-menu-dish-ids": menuDishIds(kind),
    "0114-cookbooks": cookbooks(kind),
    "0115-menu-daily-limit": menuDailyLimit(kind),
    "0116-meal-plan": mealPlan(kind),
    "0117-meal-plan-made": mealPlanMade(kind),
    "0118-shopping-lists": shoppingLists(kind),
    "0119-partners": partners(kind),
    "0120-partner-tokens": partnerTokens(kind),
    "0121-wait-board": waitBoard(kind),
    "0122-food-safety": foodSafety(kind),
  });
}

/** A migration that failed. Nothing of it was kept (on PostgreSQL: nothing of the whole upgrade). */
export class MigrationFailedError extends Error {
  readonly migration: string;
  constructor(migration: string, cause: unknown) {
    super(`The database update stopped at step "${migration}": ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "MigrationFailedError";
    this.migration = migration;
  }
}

/** The database holds migrations this code does not know: it was last used by a newer version. */
export class NewerDatabaseError extends Error {
  readonly unknown: string[];
  constructor(unknown: string[]) {
    super(
      `This database was last used by a newer version (it has the update step "${unknown[0]}", which this version does not know). ` +
        "Start the newer version again, or put back a copy of the database from before that update.",
    );
    this.name = "NewerDatabaseError";
    this.unknown = unknown;
  }
}

export interface MigrationState {
  /** Names not applied yet, in order. */
  pending: string[];
  /** No migration was ever applied: an empty database. */
  isNew: boolean;
  /** Applied here, unknown to this code: the database is newer than the code. */
  unknown: string[];
}

/** What `migrateToLatest` would do, without changing anything (it does not even make the migration table). */
export async function pendingMigrations(db: Db, set: Record<string, Migration> = migrations(db.kind)): Promise<MigrationState> {
  const names = Object.keys(set).sort();
  const tables = await db.kysely.introspection.getTables({ withInternalKyselyTables: true });
  if (!tables.some((t) => t.name === "kysely_migration")) return { pending: names, isNew: true, unknown: [] };
  const rows = await (db.kysely as Kysely<any>).selectFrom("kysely_migration").select("name").execute();
  const applied = new Set(rows.map((r) => String(r.name)));
  return {
    pending: names.filter((n) => !applied.has(n)),
    isNew: applied.size === 0,
    unknown: [...applied].filter((n) => !(n in set)).sort(),
  };
}

async function run(db: Db, set: Record<string, Migration>, target?: string): Promise<MigrationResultSet> {
  const { unknown } = await pendingMigrations(db, set);
  if (unknown.length) throw new NewerDatabaseError(unknown);
  const migrator = new Migrator({ db: db.kysely, provider: { getMigrations: async () => set } });
  const result = target ? await migrator.migrateTo(target) : await migrator.migrateToLatest();
  if (result.error) {
    const failed = result.results?.find((r) => r.status === "Error");
    if (failed) throw new MigrationFailedError(failed.migrationName, result.error);
    throw result.error instanceof Error ? result.error : new Error(String(result.error));
  }
  return result;
}

/** Applies every migration not applied yet. `set` is for tests; the app always runs its own list. */
export const migrateToLatest = (db: Db, set: Record<string, Migration> = migrations(db.kind)) => run(db, set);

/** Migrates up (or down) to one named migration: for tests that upgrade a database with data in it. */
export const migrateTo = (db: Db, name: string, set: Record<string, Migration> = migrations(db.kind)) => run(db, set, name);
