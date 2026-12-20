import { z } from "zod";
import { InputError } from "@foodcost/db";

/**
 * The shape of every JSON body the kitchen API reads, by route. A request is
 * checked against its shape before any code touches it, so a body of the wrong
 * shape (not an object, a word where a list belongs) gets a plain 400, never a
 * server error. What the values must be (a price above zero, a unit we know) stays
 * with the code that owns the rule, in the packages, with its own messages.
 *
 * Objects are loose: a field not named here is passed on untouched, not dropped,
 * so adding a field to a package can never silently lose it here. Name every field
 * the code reads all the same: `test/bodies.test.ts` sends wrong values for each
 * named field, and fails for a route that reads a body without a shape.
 */
const obj = <T extends z.ZodRawShape>(shape: T) => z.looseObject(shape);
const str = z.string().nullish();
const num = z.number().nullish();
const flag = z.boolean().nullish();
/** Checked by the code that owns the rule (it accepts anything and says what is wrong). */
const any = z.unknown().optional();
const list = <T extends z.ZodType>(of: T, max = 2000) => z.array(of).max(max);
const strings = list(z.string()).nullish();

const pack = obj({ priceCents: num, qty: num, unit: str }).nullish();
const allergens = obj({ contains: strings, mayContain: strings, diet: strings }).nullish();
const nutrition = z.record(z.string(), any).nullish();
const repeatRule = obj({
  taskId: any,
  siteId: any,
  department: any,
  start: any,
  repeat: any,
  weekdays: any,
  monthDay: any,
  startsOn: any,
  until: any,
});
const conditions = {
  minOrderCents: num,
  deliveryCostCents: num,
  freeDeliveryCents: num,
  deliveryDays: strings,
  orderDeadline: str,
  orderDaysBefore: num,
  orderByTime: str,
  paymentDays: num,
};
const ingredient = obj({
  name: str,
  category: str,
  groupId: str,
  vendorId: str,
  sku: str,
  pack,
  allergens,
  allergenSource: str,
  allergenRecheckDone: flag,
  nutrition,
  shelfLifeDays: num,
  yieldPercent: num,
  kind: str,
});
const recipeLine = obj({ ingredientId: str, groupId: str, subRecipeId: str, qty: num, unit: str, yieldPercent: num, note: str });
const recipe = obj({
  name: str,
  servings: num,
  yield: obj({ qty: num, unit: str }).nullish(),
  steps: list(obj({ text: str, imageId: str, handsOnMin: num, restMin: num })).nullish(),
  photos: strings,
  lines: list(recipeLine),
  source: obj({ type: str, ref: str, url: str, at: num }).nullish(),
  referenceNutrition: nutrition,
});
const menuItem = obj({
  name: str,
  category: str,
  stationId: str,
  targetPercent: num,
  customerDescription: str,
  servingInstructions: str,
  servingPhotos: strings,
  hidden: flag,
  soldOut: flag,
  prices: list(obj({ channel: str, priceCents: num, vatPercent: num })),
  components: list(obj({ recipeId: str, ingredientId: str, qty: num, unit: str })),
});
const count = obj({ itemId: str, locationId: str, qty: num, packs: num, at: num, stocktakeId: str, eventId: str });
/** The tasks a production plan makes (phase 7): start time, steps to split after, and per part a person, a day and a time. */
const planTasks = obj({
  start: str,
  split: list(num, 100).nullish(),
  parts: list(obj({ staffId: str, day: str, start: str, department: str }), 100).nullish(),
});
const orderLines = list(obj({ ingredientId: str, packs: num, packQty: num, packUnit: str }));
const barcodeService = obj({
  id: str,
  enabled: flag,
  key: str,
  url: str,
  headerName: str,
  headerValue: str,
  map: z.record(z.string(), any).nullish(),
});
const backupLocation = obj({
  id: any,
  name: any,
  type: any,
  cfg: z.record(z.string(), any).nullish(),
  secret: any,
  auto: any,
  keep: any,
  allowPrivate: any,
});

const site = obj({
  name: str,
  timeZone: str,
  establishmentNumber: str,
  hours: z.record(z.string(), any).nullish(),
  staffSeeColleagues: any,
  archived: any,
});
const person = obj({ name: str, legalName: str, email: str, phone: str, birthDate: str, userId: any, positionIds: any, archived: any });
const contract = obj({
  kind: any,
  startsOn: str,
  endsOn: str,
  weeklyHours: any,
  hourlyWage: any,
  siteId: any,
  variableRoster: any,
  written: any,
  viaAgency: any,
});

const repeat = obj({ every: any, interval: any, until: any, count: any, weekdays: any }).nullish();
const shift = obj({
  siteId: any,
  positionId: any,
  staffId: any,
  staffIds: any,
  day: any,
  start: any,
  end: any,
  breakMinutes: any,
  note: any,
  hideEnd: any,
  available: any,
  publish: any,
  repeat,
  scope: any,
});
const days = obj({ siteId: any, from: any, to: any });
const document = obj({ kind: any, from: any, to: any, quarter: any, note: any });
const availability = obj({ staffId: any, kind: any, day: any, weekday: any, startsOn: any, endsOn: any, start: any, end: any, note: any });

export const BODY = {
  "POST /confirm-password": obj({ password: any }),
  "POST /api-tokens": obj({ name: any, scope: any, expiresInDays: any }),
  "POST /team/invitations": obj({ email: any, role: any, roles: any, language: any }),
  "POST /team/invitations/:id/resend": obj({ language: any }),
  "PATCH /team/members/:id": obj({ role: any, roles: any }),
  "POST /roles": obj({ name: any, switches: any, preset: any, taskLevel: any, plan: any }),
  "PUT /roles/:key": obj({ name: any, switches: any, preset: any, taskLevel: any, plan: any }),
  "PUT /server-settings": obj({ values: z.record(z.string(), any).nullish(), mailPassword: str }),
  "POST /server-settings/mail-test": obj({ send: any, values: z.record(z.string(), any).nullish(), mailPassword: str }),
  "PUT /apps": obj({
    kitchen: any,
    stock: any,
    inventory: any,
    shifts: any,
    tasks: any,
    dimona: any,
    screens: any,
    till: any,
    accounting: any,
    floor: any,
    quotes: any,
    requests: any,
  }),
  "PUT /backoffice/two-step": obj({ twoStep: any }),

  "POST /screens": obj({ code: any, siteId: any, name: any, mode: any, config: any }),
  "POST /screens/:id/pair": obj({ code: any }),
  "PATCH /screens/:id": obj({ name: any, mode: any, config: any }),
  "POST /screens/:id/orders": obj({ on: any, stationId: any }),
  "PUT /screens/:id/spot": obj({ x: any, y: any }),
  "POST /orders": obj({ siteId: any, label: any, note: any, kind: any, guests: any, lines: any, readyAt: any }),
  "PUT /orders/:id/ready-at": obj({ readyAt: any }),
  "POST /menu-versions": obj({ siteId: any }),
  "POST /tills": obj({ code: any, siteId: any, name: any }),
  "PUT /tills/products/:id": obj({ productCode: any, departmentId: any }),
  "PUT /tills/departments": obj({ departments: any }),
  "PUT /tills/products/:id/timed-prices": obj({ prices: any }),
  "PUT /tills/:id/national-numbers": obj({ send: any }),
  "POST /tills/gift-cards": obj({ amountCents: num, siteId: any, expiresAt: any, note: any }),
  "POST /stations": obj({ siteId: any, name: any }),
  "POST /stations/defaults": obj({ siteId: any, names: any }),
  "PUT /stations/courses": obj({ courses: any }),
  "PATCH /stations/:id": obj({ name: any }),
  "PUT /stations/dish": obj({ siteId: any, menuItemId: any, stationId: any, course: any, plateMinutes: any, addons: any }),
  "PUT /stations/notice": obj({ minutes: any }),
  "POST /quote-contacts": obj({ name: any, business: any, vatNumber: any, email: any, phone: any, address: any, language: any }),
  "PUT /quote-contacts/:id": obj({ name: any, business: any, vatNumber: any, email: any, phone: any, address: any, language: any }),
  "POST /quote-contacts/:id/archive": obj({ archived: any }),
  "PUT /quotes/seller": obj({ name: any, address: any, vatNumber: any, email: any, phone: any, footer: any }),
  "POST /quotes": obj({
    contactId: any,
    siteId: any,
    language: any,
    audience: any,
    service: any,
    title: any,
    eventDay: any,
    eventMinute: any,
    guests: any,
    eventAddress: any,
    validUntil: any,
    note: any,
    depositPercent: any,
    lines: any,
  }),
  "PUT /quotes/:id": obj({
    contactId: any,
    siteId: any,
    language: any,
    audience: any,
    service: any,
    title: any,
    eventDay: any,
    eventMinute: any,
    guests: any,
    eventAddress: any,
    validUntil: any,
    note: any,
    depositPercent: any,
    lines: any,
  }),
  "POST /quotes/:id/answer": obj({ answer: any, name: any, message: any }),
  "POST /quotes/:id/invoice": obj({ step: any, date: any, dueDate: any }),
  "POST /price-requests": obj({ siteId: any, title: any, neededBy: any, replyBy: any, note: any, lines: any, vendorIds: any }),
  "PUT /price-requests/:id": obj({ siteId: any, title: any, neededBy: any, replyBy: any, note: any, lines: any, vendorIds: any }),
  "PUT /price-requests/:id/answers/:vendorId": obj({ terms: any, lines: any }),
  "POST /price-requests/:id/orders": obj({ picks: any, again: any }),
  "POST /price-requests/:id/use-prices": obj({ picks: any, dryRun: any, setSupplier: any, again: any }),
  "POST /price-requests/:id/send": obj({ vendorIds: any, how: any }),
  "PUT /price-requests/:id/suppliers/:vendorId": obj({ status: any, note: any }),
  "POST /floor/zones": obj({ siteId: any, name: any }),
  "POST /floor/draft": obj({ siteId: any, room: any, photos: any }),
  "POST /floor/draft/fit": obj({ reading: any, anchor: any }),
  "POST /floor/draft/keep": obj({ siteId: any, room: any, reading: any, anchor: any, replace: any, things: any }),
  "PATCH /floor/zones/:id": obj({ name: any, area: any }),
  "PUT /floor/zones/:id/tables": obj({ tableIds: any }),
  "POST /floor/marks": obj({ siteId: any, stationId: any, locationId: any, x: any, y: any, w: any, h: any, rotation: any }),
  "PATCH /floor/marks/:id": obj({ x: any, y: any, w: any, h: any, rotation: any }),
  "POST /floor/items": obj({ siteId: any, room: any, kind: any, x: any, y: any, w: any, h: any, rotation: any, color: any }),
  "PATCH /floor/items/:id": obj({ x: any, y: any, w: any, h: any, rotation: any, color: any }),
  "POST /floor/tables": obj({
    siteId: any,
    zoneId: any,
    name: any,
    seats: any,
    minParty: any,
    shape: any,
    x: any,
    y: any,
    w: any,
    h: any,
    combinable: any,
    color: any,
    chairs: any,
    points: any,
  }),
  "PATCH /floor/tables/:id": obj({
    zoneId: any,
    name: any,
    seats: any,
    minParty: any,
    shape: any,
    x: any,
    y: any,
    w: any,
    h: any,
    combinable: any,
    color: any,
    chairs: any,
    points: any,
  }),
  "POST /floor/walls": obj({ siteId: any, room: any, points: any, thickness: any }),
  "PATCH /floor/walls/:id": obj({ points: any, thickness: any }),
  "PUT /stations/category": obj({ siteId: any, category: any, stationId: any, course: any }),
  "POST /sites": site,
  "PATCH /sites/:id": site,
  "POST /people": person,
  "PUT /people/:id": person,
  "PUT /people/:id/managers": obj({ main: any, extra: any }),
  "POST /people/:id/contracts": contract,
  "PUT /people/:id/contracts/:contractId": contract,
  "POST /positions": obj({ name: str }),
  "POST /positions/delete": obj({ ids: any }),
  "PATCH /positions/:id": obj({ name: str, archived: any, color: num }),
  "POST /shifts": shift,
  "PUT /shifts/:id": shift,
  "POST /roster/publish": days,
  "POST /shifts/:id/override": obj({ reason: any }),
  "PUT /roster/checks": obj({ off: any }),
  "PUT /roster/labour/markups": obj({ markups: any }),
  "PUT /roster/labour/sales": obj({ siteId: str, week: str, cents: any }),
  "PUT /tills/display": obj({ siteId: str, trainingDisplay: any, preset: any, tabs: any }),
  "PUT /roster/labour/budget": obj({ siteId: str, hours: any, cents: any, positions: any, kinds: any }),
  "POST /dimona/filed": obj({ key: any, number: any, from: any, to: any }),
  "POST /dimona/unfiled": obj({ key: any }),
  "POST /people/:id/documents": document,
  "PUT /people/:id/documents/:documentId": document,
  "PUT /people/:id/student-year": obj({ year: any, hoursElsewhere: any, ordinary: any }),
  "PUT /people/:id/national-number": obj({ nationalNumber: any }),
  "PUT /people/:id/bank-account": obj({ iban: any }),
  "PUT /people/:id/address": obj({ street: any, postalCode: any, city: any, country: any }),
  "POST /roster/copy-week": days,
  "PUT /roster/needs": obj({ siteId: any, needs: any }),
  "POST /tasks/library": obj({ title: any, instructions: any, level: any, minutes: any, steps: any }),
  "PUT /tasks/library/:id": obj({ title: any, instructions: any, level: any, minutes: any, steps: any }),
  "POST /tasks/assignments": obj({
    taskId: any,
    siteId: any,
    day: any,
    staffId: any,
    shiftId: any,
    start: any,
    note: any,
    department: any,
  }),
  "PUT /tasks/assignments/:id": obj({ staffId: any, department: any, start: any }),
  "PUT /tasks/departments": obj({ departments: any }),
  "POST /tasks/recipes/:id/plan": obj({ siteId: any, day: any, start: any, split: any, staff: any, notes: any, level: any }),
  "POST /tasks/library/from-recipe": obj({ recipeId: any, level: any }),
  "PUT /tasks/assignments/:id/steps/:stepId": obj({ done: any }),
  "POST /roster/templates": obj({ siteId: any, name: any, from: any, kind: any }),
  "POST /roster/templates/:id/use": obj({ to: any }),
  "POST /availability": availability,
  "POST /my/availability": availability,
  "POST /time-off": obj({ staffId: any, from: any, to: any, note: any }),
  "POST /my/time-off": obj({ from: any, to: any, note: any }),
  "POST /time-off/:id/answer": obj({ approve: any, answer: any }),
  "POST /shift-requests/:id/answer": obj({ accept: any }),
  "POST /my/shift-requests": obj({ shiftId: any }),
  "PUT /my/pin": obj({ pin: any }),
  "POST /menus/preview": obj({ name: any, channel: any, categories: any, look: any }),
  "POST /menus/fonts": obj({ name: any }),
  "POST /menus": obj({ name: any, channel: any, categories: any, look: any, kind: any, layout: any }),
  "POST /menus/:id/layout-file": obj({ file: any }),
  "PUT /menus/:id": obj({ name: any, channel: any, categories: any, look: any, kind: any, layout: any }),
  "POST /menu-schedules": obj({ name: any, entries: any, outside: any }),
  "PUT /menu-schedules/:id": obj({ name: any, entries: any, outside: any }),
  "PATCH /screens/:id/slides/:slideId": obj({ seconds: any, fit: any, from: any, until: any }),
  "POST /screens/:id/slides/:slideId/move": obj({ direction: any }),
  "POST /my/clock": obj({ action: any, eventId: any, siteId: any, tasksDone: any, place: any }),
  "PUT /clock/rules/:siteId": obj({ own: any, methods: any, outside: any, ips: any, circle: any }),
  "POST /clock/rules/:siteId/new-tag": obj({}),
  "POST /my/swaps": obj({ shiftId: any, toStaffId: any, swapShiftId: any, note: any }),
  "POST /announcements": obj({ text: any, until: any, audience: any }),
  "POST /books/setup": obj({ start: any, end: any }),
  "POST /books/accounts": obj({ code: any, name: any, kind: any }),
  "PUT /books/accounts/:id": obj({ name: any }),
  "POST /books/accounts/:id/archive": obj({ archived: any }),
  "POST /books/years": obj({ end: any }),
  "POST /books/bills": obj({
    vendorId: any,
    vendorName: any,
    number: any,
    date: any,
    dueDate: any,
    kind: any,
    lines: any,
    vatCents: any,
    again: any,
    invoiceId: any,
  }),
  "POST /books/customers": obj({ name: any, vatNumber: any, address: any, email: any, paymentDays: any }),
  "PUT /books/customers/:id": obj({ name: any, vatNumber: any, address: any, email: any, paymentDays: any }),
  "PUT /books/seller": obj({ name: any, address: any, vatNumber: any, iban: any, email: any, phone: any, footer: any }),
  "POST /books/customers/:id/archive": obj({ archived: any }),
  "POST /books/sales": obj({ customerId: any, date: any, dueDate: any, kind: any, lines: any, note: any }),
  "POST /books/sales/:id/receive": obj({ date: any, amountCents: any }),
  "POST /books/takings": obj({ date: any, sales: any, payments: any }),
  "POST /books/bank/lines/:id/book": obj({ kind: any, id: any, code: any, note: any }),
  "POST /books/bank/lines/:id/ignore": obj({ ignored: any }),
  "POST /books/vat/file": obj({
    year: any,
    month: any,
    quarter: any,
    vatNumber: any,
    name: any,
    street: any,
    postCode: any,
    city: any,
    email: any,
    phone: any,
  }),
  "POST /books/vat/filed": obj({ year: any, month: any, quarter: any, filedOn: any, note: any }),
  "POST /books/cash/moves": obj({ date: any, amountCents: any, direction: any, counter: any, description: any }),
  "POST /books/cash/counts": obj({ date: any, countedCents: any, note: any, accountCode: any }),
  "POST /books/cash/till-counts/:countId/book": obj({ accountCode: any }),
  "POST /books/bills/:id/pay": obj({ date: any, amountCents: any }),
  "PUT /books/suppliers/:vendorId": obj({ vatNumber: any, address: any, iban: any }),
  "POST /books/payments/sepa": obj({ billIds: any, date: any, debtorName: any, debtorIban: any }),
  "POST /books/entries": obj({ journalId: any, date: any, description: any, lines: any }),
  "PUT /books/entries/:id": obj({ journalId: any, date: any, description: any, lines: any }),
  "POST /books/entries/:id/reverse": obj({ date: any, description: any }),
  "POST /swaps/:id/answer": obj({ approve: any, answer: any }),
  "PUT /mail/settings": obj({ enabled: any, published: any, timeoff: any }),
  "POST /mail/test": obj({}),
  "PUT /my/mail": obj({ optOut: any }),
  "PUT /push/choices": obj({
    push: obj({ published: any, timeoff: any, swap: any, asks: any, task: any, tasklate: any, notclocked: any }).nullish(),
    mail: obj({ published: any, timeoff: any, swap: any }).nullish(),
    reminder: any,
  }),
  "POST /push/devices": obj({ endpoint: any, keys: obj({ p256dh: any, auth: any }).nullish(), app: any, label: any }),
  "POST /push/forget": obj({ endpoint: any }),
  "POST /push/here": obj({ endpoint: any }),
  "PUT /push/settings": obj({ enabled: any, taskLateMinutes: any }),
  "PUT /my/timesheet/remark": obj({ week: any, remark: any }),
  "POST /clock/corrections": obj({ staffId: any, day: any, eventId: any, as: any, time: any, onDay: any, remove: any, reason: any }),
  "PUT /clock/settings": obj({ lateMinutes: any }),
  "POST /absences": obj({ shiftId: any, kind: any, note: any }),
  "POST /timesheets/:staffId/approve": obj({ week: any }),
  "POST /timesheets/:staffId/reopen": obj({ week: any }),

  "POST /ingredients": ingredient,
  "PATCH /ingredients/:id": ingredient,
  "POST /tasks/repeats": repeatRule,
  "PUT /tasks/repeats/:id": repeatRule,
  "POST /vendors": obj({ name: str, contact: str, orderEmail: str, notes: str, leadTimeDays: num, ...conditions }),
  "PATCH /vendors/:id": obj({ name: str, contact: str, orderEmail: str, notes: str, leadTimeDays: num, archived: flag, ...conditions }),
  "POST /ingredients/merge": obj({ keepId: str, removeId: str, preview: flag }),
  "POST /groups": obj({ name: str, ingredientIds: strings }),
  "PUT /price-alerts/threshold": obj({ percent: num }),

  "POST /recipes": recipe,
  "PUT /recipes/:id": recipe,

  "POST /menu": menuItem,
  "PUT /menu/:id": menuItem,
  "PUT /menu/:id/sold-out": obj({ soldOut: flag }),
  "PUT /menu-settings": obj({ targetPercent: num, vat: z.record(z.string(), num).nullish() }),

  "POST /stock/locations": obj({ name: str, siteId: str }),
  "PATCH /stock/locations/:id": obj({ name: str }),
  "PUT /stock/locations/:id/shelf-order": obj({ itemIds: list(z.string()) }),
  "POST /stock/items": obj({
    ingredientId: str,
    recipeId: str,
    unit: str,
    minQty: num,
    step: num,
    locationIds: strings,
    siteId: str,
    parQty: num,
    packName: str,
    packSize: num,
  }),
  "PATCH /stock/items/:id": obj({ minQty: num, parQty: num, step: num, packName: str, packSize: num, locationIds: strings }),
  "PUT /stock/count": count,
  "POST /stock/counts": obj({ counts: list(count, 200) }),
  "POST /stocktakes": obj({ siteId: str, note: str }),
  "POST /stock/used": obj({
    kind: str,
    recipeId: str,
    menuItemId: str,
    ingredientId: str,
    locationId: str,
    qty: num,
    unit: str,
    siteId: str,
    channel: str,
    note: str,
    reason: str,
    eventId: str,
  }),
  "POST /orders/:id/sent-back": obj({ qty: num, eventId: str }),
  "POST /stock/moved": obj({ itemId: str, fromLocationId: str, toLocationId: str, qty: num, unit: str, note: str, eventId: str }),
  "PUT /stock/waste-reasons": obj({ reasons: any }),

  "POST /stock/orders": obj({ siteId: str, vendorId: str, note: str, lines: orderLines }),
  "PUT /stock/orders/:id": obj({ note: str, lines: orderLines.optional() }),
  "POST /stock/orders/:id/join": obj({ orderId: str }),
  "POST /stock/orders/:id/receive": obj({ lines: list(obj({ lineId: str, packs: num })).nullish(), close: flag, receiptId: str }),

  "POST /stock/production": obj({
    recipeId: str,
    siteId: str,
    day: str,
    servings: num,
    note: str,
    staffId: str,
    shares: list(obj({ siteId: str, servings: num }), 50).nullish(),
    tasks: planTasks.nullish(),
  }),
  "PUT /stock/production/:id": obj({
    siteId: str,
    day: str,
    servings: num,
    note: str,
    staffId: str,
    shares: list(obj({ siteId: str, servings: num }), 50).nullish(),
    tasks: planTasks.nullish(),
  }),
  "POST /stock/production/:id/send": obj({ shareId: str }),
  "POST /stock/production/:id/take-back": obj({ shareId: str }),
  "POST /stock/production-asks": obj({ recipeId: str, siteId: str, fromSiteId: str, day: str, servings: num, note: str.nullish() }),
  "POST /stock/production-asks/:id/accept": obj({ day: str.nullish(), note: str.nullish() }),
  "POST /stock/production-asks/:id/refuse": obj({ note: str.nullish() }),

  "POST /stock/production/:id/finish": obj({ record: flag, locationId: str }),

  "POST /packs": obj({ ingredientId: str, qty: num, unit: str, priceCents: num }),
  "POST /barcodes": obj({ ingredientId: str, code: str, label: str, packId: str, vendorId: str, create: ingredient.nullish() }),
  "PUT /barcodes/scale-labels": obj({ enabled: flag, valueDigits: any }),
  "PUT /barcodes/:id": obj({ label: str, packId: str, vendorId: str }),
  "PUT /barcodes/services": obj({ services: list(barcodeService, 50) }),
  "POST /barcodes/services/:id/test": barcodeService,

  "PUT /import/settings": obj({ mealie: obj({ url: str, token: str }).nullish() }),
  "POST /import/preview": obj({ urls: strings, mealie: strings }),
  "POST /import/commit": obj({
    drafts: list(
      obj({
        source: obj({ type: str, ref: str, url: str }),
        name: str,
        servings: num,
        lines: list(obj({ text: str, qty: num, unit: str, use: obj({ id: str, kind: str }).nullish(), newName: str, from: str })),
        steps: strings,
        stepTimes: any,
        nutrition: any,
        imageId: str,
      }),
      200,
    ),
    autoNutrition: flag,
  }),

  "POST /invoices/settings/test": obj({ provider: any, model: any, key: any }),
  "PUT /invoices/settings": obj({ ocr: any, ai: obj({ provider: any, model: any, key: any, clear: any }).nullish() }),
  "POST /invoices/apply": obj({
    id: str,
    vendorId: str,
    vendorName: str,
    lines: list(
      obj({
        skip: flag,
        ingredientId: str,
        name: str,
        create: flag,
        keepPrice: flag,
        priceCents: num,
        packQty: num,
        packUnit: str,
        sku: str,
        description: str,
        received: obj({ qty: num, unit: str }).nullish(),
      }),
    ),
    dryRun: flag,
    toStock: flag,
    again: flag,
    siteId: str,
  }),

  "PUT /nutrition/settings": obj({
    usda: obj({ enabled: flag, key: str }).nullish(),
    off: obj({ enabled: flag }).nullish(),
    lists: z.record(z.string(), flag).nullish(),
  }),
  "POST /nutrition/test": obj({ source: str, key: str }),

  "POST /backups": obj({ parts: list(z.string(), 20).nullish() }),
  "POST /backups/files/:name/compare": obj({ passphrase: any }),
  "POST /backups/restore/parts": obj({ id: any, parts: list(z.string(), 20).nullish() }),
  "POST /backups/restore": obj({
    id: any,
    passphrase: str,
    mode: str,
    defaultChoice: str,
    choices: z.record(z.string(), z.string()).nullish(),
  }),
  "PUT /backups/encryption": obj({ passphrase: any, again: any }),
  "PUT /backups/keep": obj({ keep: num }),
  "PUT /person-settings": obj({ showNutrition: flag }),
  "PUT /open-on": obj({ openOn: str }),
  "PUT /language": obj({ language: str }),
  "PUT /texts": obj({ part: str, language: str, key: str, text: any }),
  "PUT /home-layout": obj({ order: strings, hidden: strings }),
  "PUT /options": obj({
    historyKeepMonths: num,
    timeZone: str,
    vatNumber: str,
    numberFormat: str,
    allergenDisplay: flag,
    lookAheadDays: num,
  }),
  "POST /backups/locations": backupLocation,
  "POST /backups/locations/test": backupLocation,
  "POST /backups/locations/:id/copy": obj({ file: any }),
  "POST /backups/locations/:id/compare": obj({ file: any, passphrase: any }),
  "POST /backups/locations/:id/fetch": obj({ file: any }),
} satisfies Record<string, z.ZodType>;

export type BodyRoute = keyof typeof BODY;

const WHAT: Record<string, string> = {
  array: "a list",
  object: "a group of fields",
  string: "text",
  number: "a number",
  boolean: "true or false",
  record: "a group of fields",
};

/** The shape for a matched route. `routePath` carries the mount point (/api/kitchen, /api/v1), which is cut off. */
export function shapeFor(method: string, routePath: string): z.ZodType | null {
  let path = routePath;
  for (let i = 0; i < 4 && path; i++) {
    const hit = (BODY as Record<string, z.ZodType>)[`${method} ${path}`];
    if (hit) return hit;
    const next = path.indexOf("/", 1);
    if (next < 0) break;
    path = path.slice(next);
  }
  return null;
}

/** Checks a parsed body against its shape; an `InputError` (400) names the first field that is wrong. */
export function checkShape<T>(shape: z.ZodType, value: unknown): T {
  const r = shape.safeParse(value);
  if (r.success) return r.data as T;
  const issue = r.error.issues[0]!;
  const field = issue.path.length ? String(issue.path[0]) : null;
  if (!field) throw new InputError("The request must be a JSON object with named fields.");
  const where = issue.path.map((p) => (typeof p === "number" ? `item ${p + 1}` : String(p))).join(", ");
  if (issue.code === "too_big")
    throw new InputError(`"${where}" has too many items.`, field, { key: '"{{where}}" has too many items.', values: { where } });
  const expected = issue.code === "invalid_type" ? WHAT[String((issue as { expected?: unknown }).expected)] : undefined;
  throw new InputError(expected ? `"${where}" must be ${expected}.` : `"${where}" is not valid.`, field);
}
