import { expect, test } from "@playwright/test";

// Pictures of the main screens, on a phone and at a desk, kept in `e2e/screens.spec.ts-snapshots` and compared on
// every run, so a change in how a page looks is seen in a pull request. The pictures are made on CI (the fonts and
// the browser there are the ones that count): see "Screenshot baselines" in CONTRIBUTING or the README of this folder.
// A page that changes on purpose gets new pictures: run the "e2e" job, download the `screens-snapshots` artifact it
// attaches and commit the files. Own server and empty database (port 3108), so every page is the same each time.
test.use({ baseURL: "http://localhost:3108" });
test.describe.configure({ mode: "serial", retries: 0 });

const OWNER = { name: "Sam Shots", email: "sam@example.com", password: "shots walk owner password 1" };
const PAGES = [
  { name: "home", path: "/#home" },
  { name: "recipes", path: "/#recipes" },
  { name: "prices", path: "/#prices" },
  { name: "menu", path: "/#menu" },
  { name: "stock", path: "/#stock" },
  { name: "account", path: "/#account" },
  { name: "back-office", path: "/admin/" },
  { name: "team", path: "/admin/#team" },
  { name: "roles", path: "/admin/#roles" },
  { name: "shifts", path: "/shifts/" },
  { name: "inventory", path: "/inventory/" },
];
const SIZES = [
  { name: "phone", width: 390, height: 844 },
  { name: "desk", width: 1280, height: 900 },
];

test("the main screens look as they did", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");
  await page.getByLabel("Your name").fill(OWNER.name);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Shots Bistro");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
  await page.request.put("/api/kitchen/apps", { data: { shifts: true } });
  // The Team page says since when each person has an account, and that is the day of the run: the words' width changes
  // the line's wrap from one day to the next (a mask hides words, not a shift), so the picture gets one fixed day in the past.
  await page.route("**/api/kitchen/team", async (route) => {
    const response = await route.fetch();
    const team = (await response.json()) as { members: { joinedAt: number }[] };
    for (const m of team.members) m.joinedAt = Date.UTC(2025, 5, 15);
    await route.fulfill({ response, json: team });
  });

  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const p of PAGES) {
      await page.goto(p.path);
      await page.reload();
      await page.locator(".fc-header").first().waitFor({ state: "attached", timeout: 10_000 });
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect.soft(page).toHaveScreenshot(`${p.name}-${size.name}.png`, {
        animations: "disabled",
        caret: "hide",
        // The greeting and anything that shows today's date or the time changes from run to run.
        mask: [page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ }), page.locator("time")],
        maxDiffPixelRatio: 0.01,
      });
    }
  }
});
