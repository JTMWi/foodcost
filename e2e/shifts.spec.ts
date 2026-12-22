import { expect, test, type Page } from "@playwright/test";

// A server that only plans shifts (START_APP=shifts, port 3104), at phone size, from an empty database: the first
// owner signs up under the name Shifty, lands in the shift planning app, and sets up a site's hours, positions and
// a person with a contract. Food costing is not there, on the screens or behind them. One walk, in order.
/** A screen of the Staff menu: open the menu first when the row of its screens is not on show, then tap the screen. */
async function openStaffTab(page: Page, name: string) {
  const row = page.getByRole("navigation", { name: "Screens of this menu" });
  if (!(await row.isVisible())) await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Staff" }).click();
  await row.getByRole("link", { name }).click();
}

test.use({ baseURL: "http://localhost:3104", viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", retries: 0 });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Europe/Brussels" })).newPage();
});

test("the first owner signs up under the product's name and lands in shift planning", async () => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Set up Shifty" })).toBeVisible();
  await expect(page).toHaveTitle(/ · Shifty$|^Shifty$/);
  await page.getByLabel("Your name").fill("Sam Shifts");
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByLabel("Password", { exact: true }).fill("shift walk password 41");
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Corner Bar");
  await page.getByRole("button", { name: "Start" }).click();
  // The front door hands a new business straight on to shift planning, and does so again on a later visit.
  await expect(page).toHaveURL(/\/shifts\/$/);
  await expect(page.getByRole("heading", { name: "Shifty" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText([
    "Shifty",
    "Staff",
    "Floor and screens",
    "Management",
    "Admin",
  ]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/shifts\/$/);
  await expect(page.getByText("Food costing")).toHaveCount(0);
});

test("food costing is closed behind the screens too", async () => {
  expect(await (await page.request.get("/api/kitchen/apps")).json()).toEqual({
    kitchen: false,
    inventory: false,
    shifts: true,
    tasks: false,
    dimona: true,
    stock: false,
    screens: true,
    till: false,
    accounting: false,
    floor: false,
    quotes: false,
    requests: false,
    online: false,
    loyalty: false,
  });
  const recipes = await page.request.get("/api/kitchen/recipes");
  expect(recipes.status()).toBe(403);
  expect(((await recipes.json()) as { appOff?: string }).appOff).toBe("kitchen");
});

test("the site gets its opening hours", async () => {
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Sites/ })
    .click();
  await page.getByRole("link", { name: /^Main/ }).click();
  await page.getByLabel("Friday").fill("11:30-14:30, 18:00-01:00");
  await page.getByLabel("Saturday").fill("18-26");
  await page.getByRole("button", { name: "Save" }).click();
  // 26 is not an hour: the day says so and nothing is saved.
  await expect(page.getByLabel("Saturday")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Saturday").fill("18:00-02:00");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("link", { name: /^Main/ })).toContainText("Open 2 days a week");
});

test("positions start from the usual five", async () => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Shifty" }).click();
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Positions/ })
    .click();
  await page.getByRole("button", { name: "Add the usual five" }).click();
  await expect(page.getByRole("main").getByRole("link")).toHaveText([/^Bartender/, /^Busser/, /^Cook/, /^Runner/, /^Server/]);
  await page.getByLabel("Name").fill("Host");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Host/ })).toContainText("0 people");
});

test("a person is added with a position and a flexi-job contract", async () => {
  await openStaffTab(page, "People");
  await page.getByRole("button", { name: "Add a person" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Bo");
  await page.getByRole("button", { name: "Bartender" }).click();
  await page.getByRole("button", { name: "Add this person" }).click();
  await expect(page.getByText("No contract yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add a contract" }).click();
  await page.getByLabel("Kind of contract").selectOption("flexi");
  await page.getByLabel("Start date").fill("2026-10-01");
  await page.getByLabel(/^Each job is agreed in writing/).uncheck();
  await page.getByRole("button", { name: "Add this contract" }).click();
  await expect(page.getByRole("link", { name: /^Flexi-job, from/ })).toContainText("Running now");

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("link", { name: /^Bo/ })).toContainText(/Bartender.*Flexi-job/);
  const people = (await (await page.request.get("/api/kitchen/people")).json()) as { people: { contract: Record<string, unknown> }[] };
  expect(people.people[0]!.contract).toMatchObject({
    kind: "flexi",
    startsOn: "2026-10-01",
    endsOn: null,
    written: false,
    viaAgency: false,
    // The wage is optional (ADR 0017, amendment of 2026-12-15): none was typed, so none is kept.
    hourlyWageCents: null,
  });
  // The only money in the answer is that one field of the contract.
  expect(JSON.stringify(people).replaceAll("hourlyWageCents", "")).not.toMatch(/wage|cents|iban|address/i);
});

test("a shift is planned, published, changed and copied to the next week", async () => {
  await openStaffTab(page, "Roster");
  // Monday of this week.
  await page
    .getByRole("link", { name: /^Add a shift on/ })
    .first()
    .click();
  await page.getByLabel("Start").fill("18:00");
  await page.getByLabel("End", { exact: true }).fill("23:00");
  await page.getByLabel("Position").selectOption({ label: "Bartender" });
  await page.getByRole("button", { name: "Bo" }).click();
  await page.getByRole("button", { name: "Save as draft" }).click();
  const shift = page.getByRole("link", { name: /18:00–23:00/ });
  await expect(shift).toContainText("Bo · Bartender");
  await expect(shift).toContainText("Not published");
  await expect(page.getByText("Not published yet: 1 new, 0 changed, 0 taken off.")).toBeVisible();
  // Five hours planned; the flexi-job contract names no hours a week.
  await expect(page.getByText("5 h", { exact: true })).toBeVisible();

  // A flexi-job without its papers on record is blocked: the publish is refused and says why.
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("button", { name: "Yes, tell staff now" }).click();
  await expect(page.getByText(/^1 shift is blocked by a check\./).first()).toBeVisible();
  await page.getByRole("button", { name: "Checks: 1 shift is blocked" }).click();
  await expect(page.getByText(/Bo has no signed flexi-job framework agreement on record/)).toBeVisible();
  await expect(page.getByText(/No OK from the RSZ is on record for Bo's flexi-job/)).toBeVisible();

  // The owner puts the papers on record, with the signed agreement itself.
  await openStaffTab(page, "People");
  await page.getByRole("link", { name: /^Bo/ }).click();
  await page.getByRole("button", { name: "Papers, student hours and national number" }).click();
  await expect(page.getByText("No documents yet.")).toBeVisible();
  await page.getByLabel("Kind of document").selectOption("flexi_framework");
  await page.getByLabel("First day it covers").fill("2026-10-01");
  await page.getByRole("button", { name: "Add this document" }).click();
  await expect(page.getByText(/^Flexi-job framework agreement, From /)).toBeVisible();
  await page.getByLabel(/^Upload the paper: Flexi-job framework agreement/).setInputFiles({
    name: "Bo framework agreement.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\nA framework agreement, signed.\n%%EOF"),
  });
  const paper = page.getByRole("link", { name: "Download Bo framework agreement.pdf" });
  await expect(paper).toBeVisible();
  const back = await page.request.get((await paper.getAttribute("href"))!);
  expect(back.headers()["content-disposition"]).toContain("attachment");
  expect((await back.body()).toString()).toContain("A framework agreement, signed.");
  // The RSZ's OK for the quarters this walk plans in: this week's, and next week's when that is another one.
  const quarterOf = (day: string) => `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const ahead = new Date(Date.parse(`${day}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
  const back7 = new Date(Date.parse(`${day}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  for (const quarter of [...new Set([quarterOf(back7), quarterOf(day), quarterOf(ahead)])]) {
    await page.getByLabel("Kind of document").selectOption("flexi_ok");
    await page.getByLabel("Quarter").fill(quarter);
    await page.getByRole("button", { name: "Add this document" }).click();
    await expect(page.getByText(new RegExp(`^RSZ's OK for a flexi-job, .*${quarter.slice(0, 4)}`)).first()).toBeVisible();
    await expect(page.getByLabel("Quarter")).toHaveValue("");
  }
  await page.getByLabel("National number").fill("85.07.30-033.28");
  await page.getByRole("button", { name: "Save the national number" }).click();
  await expect(page.getByText("A national number is on file.")).toBeVisible();

  await openStaffTab(page, "Roster");
  // Nothing blocks any more. (On a Monday the shift is still to come, and its Dimona warns.)
  await expect(page.getByRole("button", { name: /^Checks($|: 1 warning)/ })).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("button", { name: "Yes, tell staff now" }).click();
  await expect(page.getByText("Published. 1 person has something new to see.").first()).toBeVisible();
  await expect(shift).not.toContainText("Not published");

  // The declaration this shift needs is on the Dimona list, and is marked once it is filed.
  await page.getByRole("button", { name: /^Checks/ }).click();
  await page.getByRole("button", { name: "Dimona list" }).click();
  await expect(page.getByText("Bo, flexi-job")).toBeVisible();
  await page.getByRole("button", { name: /^Mark as filed: Bo/ }).click();
  await expect(page.getByText("Filed", { exact: true })).toBeVisible();
  const csv = await (await page.request.get(`/api/kitchen/dimona?from=${back7}&to=${ahead}&format=csv`)).text();
  expect(csv).toContain("filed,");
  expect(csv).toContain(",Bo,85073003328,,FLX,");
  await page.getByRole("button", { name: "Back to the roster" }).click();
  await expect(page.getByRole("button", { name: "Checks", exact: true })).toBeVisible();

  // The same person can't be planned twice at once.
  await page
    .getByRole("link", { name: /^Add a shift on/ })
    .first()
    .click();
  await page.getByLabel("Start").fill("22:00");
  await page.getByLabel("End", { exact: true }).fill("02:00");
  await page.getByRole("button", { name: "Bo" }).click();
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByRole("alert")).toContainText("Bo already works on");
  await page.getByRole("button", { name: "Back" }).click();

  await shift.click();
  await page.getByLabel("Start").fill("19:00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const moved = page.getByRole("link", { name: /19:00–23:00/ });
  await expect(moved).toContainText("Changed");
  await moved.click();
  await expect(page.getByText(/^Staff were told: .*18:00 to 23:00, Bo\./)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();

  await page.getByRole("button", { name: "Later" }).click();
  await page.getByRole("button", { name: "Copy last week" }).click();
  await expect(page.getByText("1 shift copied. It is not published yet.").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /19:00–23:00/ })).toContainText("Not published");
  // The record of what staff were told.
  const events = (await (await page.request.get("/api/kitchen/roster/pending?from=2020-01-01&to=2020-01-02")).json()) as {
    changes: unknown[];
  };
  expect(events.changes).toEqual([]);
});

test("the roster says where a day is short, and shows the month", async () => {
  await page.getByRole("button", { name: "Staffing needs" }).click();
  await page.getByLabel("Bartender, Monday").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. The roster marks the days that are short.")).toBeVisible();
  await page.getByRole("button", { name: "Back to the roster" }).click();
  // Bo is the only bartender planned on Monday.
  await expect(page.getByText("Short: Bartender, 1 of 2 planned")).toBeVisible();
  await page.getByRole("button", { name: "Month" }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  expect(await page.getByRole("gridcell").count()).toBeGreaterThanOrEqual(28);
  await expect(page.getByRole("gridcell", { name: /1 shift.*Short/ }).first()).toBeVisible();
});

test("someone sees their published shifts, confirms them, asks for an open shift and for a day off", async () => {
  // Next week: Bo's copied shift on Monday, and an open one on Tuesday.
  const here = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const weekday = (new Date(`${here}T00:00:00Z`).getUTCDay() + 6) % 7;
  const nextMonday = new Date(Date.parse(`${here}T00:00:00Z`) + (7 - weekday) * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`/shifts/#roster/week/${nextMonday}`);
  await page
    .getByRole("link", { name: /^Add a shift on/ })
    .nth(1)
    .click();
  await page.getByLabel("Start").fill("10:00");
  await page.getByLabel("End", { exact: true }).fill("14:00");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("button", { name: "Yes, tell staff now" }).click();
  await expect(page.getByText("Published. 1 person has something new to see.").first()).toBeVisible();

  // Sam's own login is the person Bo.
  await openStaffTab(page, "People");
  await page.getByRole("link", { name: /^Bo/ }).click();
  await page.getByLabel("Login of this person").selectOption({ label: "Sam Shifts (sam@example.com)" });
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await openStaffTab(page, "My shifts");
  await expect(page.getByRole("heading", { name: "My shifts" })).toBeVisible();
  // Next Monday, 19:00 to 23:00, is new for Bo; the first week's publishes may be in the past by now.
  const news = page.getByRole("region", { name: /changed for you$/ }).filter({ hasText: "19:00–23:00" });
  await expect(news.getByRole("listitem")).toHaveText([/^New: .*19:00–23:00$/]);
  await news.getByRole("button", { name: "I've seen this" }).click();
  await expect(page.getByRole("region", { name: /changed for you$/ }).filter({ hasText: "19:00–23:00" })).toHaveCount(0);
  await expect(page.locator(".fc-line", { hasText: "19:00–23:00" })).toContainText("Bartender · Main");

  // Bo clocks in from the phone, then out; the day board shows it.
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(page.getByText(/^Clocked in since /)).toBeVisible();
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(page.getByText("You are not clocked in.")).toBeVisible();

  await page.getByRole("button", { name: /^Ask for the shift on .*10:00–14:00$/ }).click();
  await expect(page.getByText("Asked. Your manager answers; you see the answer here.").first()).toBeVisible();

  await page.getByRole("button", { name: "When I can work and days off" }).click();
  await page.getByLabel("When", { exact: true }).selectOption("week");
  await page.getByLabel("Sunday", { exact: true }).check();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Can't work every Sunday", { exact: true })).toBeVisible();
  const far = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel("First day").fill(far);
  await page.getByRole("button", { name: "Ask for these days" }).click();
  await expect(page.getByText("Waiting for an answer")).toBeVisible();

  // The planner (the same Sam) answers both.
  await openStaffTab(page, "Roster");
  await page.getByRole("button", { name: "Requests and days off (2 waiting)" }).click();
  await page.getByRole("button", { name: /^Approve Bo/ }).click();
  await expect(page.getByText("Approved. Bo can't be planned on those days.").first()).toBeVisible();
  await page.getByRole("button", { name: /^Give it to Bo/ }).click();
  await expect(page.getByText("Bo has the shift. Publish the roster to tell them.").first()).toBeVisible();
  // Bo confirmed the publish of next week.
  await expect(page.locator(".fc-line", { hasText: "Bo" }).filter({ hasText: "Seen" }).first()).toBeVisible();

  // An approved day off can't be planned.
  const refused = await page.request.post("/api/kitchen/shifts", {
    data: {
      siteId: (await (await page.request.get("/api/kitchen/sites")).json())[0].id,
      staffId: (await (await page.request.get("/api/kitchen/people")).json()).people[0].id,
      day: far,
      start: "09:00",
      end: "12:00",
    },
  });
  expect(refused.status()).toBe(400);
  expect(((await refused.json()) as { error: string }).error).toContain("approved time off");
});

test("a shift is moved by hand: with the keyboard, by dragging, to a person, and back", async () => {
  // A quiet week three weeks on: one open shift on its Monday, 09:00 to 12:00.
  const here = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const weekday = (new Date(`${here}T00:00:00Z`).getUTCDay() + 6) % 7;
  const at = (days: number) => new Date(Date.parse(`${here}T00:00:00Z`) + (21 - weekday + days) * 86_400_000).toISOString().slice(0, 10);
  const name = (day: string) =>
    new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
      new Date(`${day}T00:00:00Z`),
    );
  const siteId = (await (await page.request.get("/api/kitchen/sites")).json())[0].id as string;
  const made = await page.request.post("/api/kitchen/shifts", { data: { siteId, day: at(0), start: "09:00", end: "12:00" } });
  expect(made.status()).toBe(201);
  await page.goto(`/shifts/#roster/week/${at(0)}`);
  const day = (n: number) => page.getByRole("region", { name: name(at(n)), exact: true });
  const handle = page.getByRole("button", { name: "Move 09:00–12:00, Open shift" });

  // Keys only: Enter picks it up, the places are buttons, Escape lets go.
  await handle.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Move a shift" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Move a shift" })).toHaveCount(0);
  await expect(handle).toBeFocused();
  await page.keyboard.press("Space");
  await day(2)
    .getByRole("button", { name: /^Move to/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(`09:00–12:00, Open shift moved to ${name(at(2))}.`).first()).toBeVisible();
  await expect(day(2).getByRole("link", { name: /^09:00–12:00/ })).toBeVisible();
  await expect(handle).toBeFocused();

  // Dragged with the pointer to the day above it.
  // The labour block above the week fills in after it is drawn and pushes the days down: measure once the page has settled.
  await page.waitForLoadState("networkidle");
  // The day above must be on the screen too, or the pointer has nowhere to land: centre it, the shift is just below.
  await day(1).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  const to = (await day(1).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 20, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(day(1)).toHaveClass(/sh-daycol--over/);
  await page.mouse.up();
  await expect(page.getByText(`09:00–12:00, Open shift moved to ${name(at(1))}.`).first()).toBeVisible();
  await expect(day(1).getByRole("link", { name: /^09:00–12:00/ })).toBeVisible();

  // Given to Bo, and taken back.
  await handle.click();
  await page.getByRole("button", { name: "Give to Bo" }).click();
  await expect(page.getByText(`09:00–12:00 on ${name(at(1))} is now Bo's.`).first()).toBeVisible();
  await expect(day(1).getByRole("link", { name: /^09:00–12:00/ })).toContainText("Bo");
  await page.getByRole("button", { name: "Undo the move" }).click();
  await expect(page.getByText("The shift is back where it was.").first()).toBeVisible();
  await expect(day(1).getByRole("link", { name: /^09:00–12:00/ })).toContainText("Open shift");

  // Nothing sideways on a phone while a shift is held, and every place is big enough for a finger.
  await handle.click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const box of await page.locator(".sh-place, .sh-grip").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(box).toBeGreaterThanOrEqual(44);
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("tasks are off until an owner switches them on, then a task is made and given and fits a 375 px phone", async () => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/shifts/#roster");
  await openStaffTab(page, "My shifts");
  await expect(page.getByRole("navigation", { name: "Screens of this menu" }).getByRole("link", { name: "Tasks" })).toHaveCount(0);
  expect((await page.request.get("/api/kitchen/tasks/library")).status()).toBe(403);
  const on = await page.request.put("/api/kitchen/apps", { data: { tasks: true } });
  expect(on.ok()).toBe(true);
  await page.goto("/shifts/#tasks/library/new");
  await page.reload();
  await page.getByLabel("Title").fill("Open the kitchen");
  await page.getByRole("button", { name: "Add a step" }).click();
  await page.getByLabel("Step 1").fill("Switch on the ovens");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/#tasks\/library\/(?!new)[^/]+$/);
  await page.goto("/shifts/#tasks/library");
  await expect(page.getByText("Open the kitchen")).toBeVisible();
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.put("/api/kitchen/apps", { data: { tasks: false } });
  expect((await page.request.get("/api/kitchen/tasks/library")).status()).toBe(403);
});

test("You is the account screen at the front door, where staff are called Staff", async () => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" }).click();
  await expect(page).toHaveURL(/\/#account$/);
  await expect(page.getByRole("link", { name: "Open the back office" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(["Shifts", "Admin"]);
});

test("the new shift form fits a 375 px phone: no sideways scroll, targets of 40 px, every select named, keys work", async () => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/shifts/#roster/shift/new/2027-03-01");
  await expect(page.getByLabel("Date")).toBeVisible();
  await page.getByLabel("Repeat").selectOption("week-2");
  await expect(page.getByRole("group", { name: "Days" })).toBeVisible();
  await page.getByRole("button", { name: "1 year" }).click();
  await expect(page.getByLabel("Until")).toHaveValue("2028-02-29");
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("form button, form input:not([type=checkbox]), form select")]
      .map((el) => ({ what: el.outerHTML.slice(0, 60), height: el.getBoundingClientRect().height }))
      .filter((x) => x.height < 40),
  );
  expect(small).toEqual([]);
  const unnamed = await page.evaluate(
    () => [...document.querySelectorAll("form select")].filter((s) => !(s as HTMLSelectElement).labels?.length).length,
  );
  expect(unnamed).toBe(0);
  // A chip is a button: Tab reaches it and Space presses it.
  const monday = page.getByRole("button", { name: "Mon" });
  await monday.focus();
  await page.keyboard.press("Space");
  await expect(monday).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 390, height: 844 });
});
