import { expect, test, type Page } from "@playwright/test";

// A server that only plans shifts (START_APP=shifts, port 3104), at phone size, from an empty database: the first
// owner signs up under the name Shifty, lands in the shift planning app, and sets up a site's hours, positions and
// a person with a contract. Food costing is not there, on the screens or behind them. One walk, in order.
test.use({ baseURL: "http://localhost:3104", viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", retries: 0 });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Europe/Brussels" })).newPage();
});

test("the first owner signs up under the product's name and lands in shift planning", async () => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Set up Shifty" })).toBeVisible();
  await expect(page).toHaveTitle("Shifty");
  await page.getByLabel("Your name").fill("Sam Shifts");
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByLabel("Password").fill("shift walk password 41");
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Corner Bar");
  await page.getByRole("button", { name: "Start" }).click();
  // The front door hands a new business straight on to shift planning, and does so again on a later visit.
  await expect(page).toHaveURL(/\/shifts\/$/);
  await expect(page.getByRole("heading", { name: "Shifty" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText(["Shifty", "People", "Positions", "Sites", "You"]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/shifts\/$/);
  await expect(page.getByText("Food costing")).toHaveCount(0);
});

test("food costing is closed behind the screens too", async () => {
  expect(await (await page.request.get("/api/kitchen/apps")).json()).toEqual({ kitchen: false, inventory: false, shifts: true });
  const recipes = await page.request.get("/api/kitchen/recipes");
  expect(recipes.status()).toBe(403);
  expect(((await recipes.json()) as { appOff?: string }).appOff).toBe("kitchen");
});

test("the site gets its opening hours", async () => {
  await page.getByRole("navigation").getByRole("link", { name: "Sites" }).click();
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
  await page.getByRole("navigation").getByRole("link", { name: "Positions" }).click();
  await page.getByRole("button", { name: "Add the usual five" }).click();
  await expect(page.getByRole("main").getByRole("link")).toHaveText([/^Bartender/, /^Busser/, /^Cook/, /^Runner/, /^Server/]);
  await page.getByLabel("Name").fill("Host");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Host/ })).toContainText("0 people");
});

test("a person is added with a position and a flexi-job contract", async () => {
  await page.getByRole("navigation").getByRole("link", { name: "People" }).click();
  await page.getByRole("button", { name: "Add a person" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Bo");
  await page.getByRole("button", { name: "Bartender" }).click();
  await page.getByRole("button", { name: "Add this person" }).click();
  await expect(page.getByText("No contract yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add a contract" }).click();
  await page.getByLabel("Kind of contract").selectOption("flexi");
  await page.getByLabel("First day").fill("2026-10-01");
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
  });
  // Wages are not kept: nothing in the answer is about money.
  expect(JSON.stringify(people)).not.toMatch(/wage|cents/i);
});

test("You is the account screen at the front door, where staff are called Staff", async () => {
  await page.getByRole("navigation").getByRole("link", { name: "You" }).click();
  await expect(page).toHaveURL(/\/#account$/);
  await expect(page.getByRole("heading", { name: "Apps" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText(["Shifts", "You"]);
});
