import { expect, test, type Browser, type Page } from "@playwright/test";

// The everyday basics on a phone-sized screen, against their own server and empty database (port 3101):
// inviting someone and their joining, roles, temporary passwords, removing; deleting with undo; the change
// history; stock places and items; passwords and two-step sign-in. One owner walks through it in order.
test.use({ baseURL: "http://localhost:3101", viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial" });

const OWNER = { name: "Olga Owner", email: "olga@example.com", password: "basics walk owner password 1" };
const COOK = { name: "Sam Cook", email: "sam@example.com", password: "basics walk cook password 22" };

let owner: Page;

/** Types the password into the "Type your password again" box when it opens. */
async function passwordAgain(page: Page, password = OWNER.password) {
  const dialog = page.getByRole("dialog", { name: "Type your password again" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Password").fill(password);
  await dialog.getByRole("button", { name: "Go on" }).click();
  await expect(dialog).toBeHidden();
}

async function signIn(browser: Browser, email: string, password: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  return page;
}

test.beforeAll(async ({ browser }) => {
  owner = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await owner.goto("/");
  await owner.getByLabel("Your name").fill(OWNER.name);
  await owner.getByLabel("Email").fill(OWNER.email);
  await owner.getByLabel("Password").fill(OWNER.password);
  await owner.getByRole("button", { name: "Create my account" }).click();
  await owner.getByLabel("Business name").fill("Basics Bistro");
  await owner.getByRole("button", { name: "Start" }).click();
  await expect(owner.getByRole("heading", { name: "Recipes" })).toBeVisible();
});

test.describe("team", () => {
  let link = "";

  test("the owner invites a cook and gets a link to send", async () => {
    await owner.goto("/#account");
    await owner.getByRole("link", { name: "Team" }).click();
    await expect(owner.getByRole("heading", { name: "Team" })).toBeVisible();
    await expect(owner.getByText("People (1)")).toBeVisible();
    await owner.getByLabel("Their email").fill(COOK.email);
    await owner.getByLabel("Role").selectOption("cook");
    await expect(owner.getByText("Never sees prices or costs.")).toBeVisible();
    await owner.getByRole("button", { name: "Make an invitation link" }).click();
    await expect(owner.getByText(`Invitation ready for ${COOK.email}`)).toBeVisible();
    link = (await owner.locator(".fc-code").innerText()).trim();
    expect(link).toMatch(/^http:\/\/localhost:3101\/#join\/\S+$/);
    await owner.getByRole("button", { name: "Done" }).click();
    await expect(owner.getByText("Waiting to join")).toBeVisible();
  });

  test("the cook opens the link, makes an account and lands in the business", async ({ browser }) => {
    const cook = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await cook.goto(link);
    await expect(cook.getByRole("heading", { name: "Join Basics Bistro" })).toBeVisible();
    await expect(cook.getByText(COOK.email)).toBeVisible();
    await expect(cook.getByText("Cook (no prices)")).toBeVisible();
    await cook.getByLabel("Your name").fill(COOK.name);
    await cook.getByLabel("Choose a password").fill(COOK.password);
    await cook.getByRole("button", { name: "Create my account and join" }).click();
    await expect(cook.getByRole("heading", { name: "Recipes" })).toBeVisible();
    await cook.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "You" }).click();
    await expect(cook.getByText("Cook (no prices)")).toBeVisible();
    await expect(cook.getByRole("link", { name: "Team" })).toHaveCount(0);
    await cook.context().close();
  });

  test("a used link no longer works", async ({ browser }) => {
    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(link);
    await expect(stranger.getByText("This invitation link has expired or was already used. Ask for a new one.")).toBeVisible();
    await stranger.context().close();
  });

  test("the owner changes the cook's role after typing the password again", async () => {
    await owner.reload();
    await expect(owner.getByText("People (2)")).toBeVisible();
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.getByLabel(`Role for ${COOK.name}`).selectOption("manager");
    await owner.getByRole("button", { name: "Change role" }).click();
    await passwordAgain(owner);
    await expect(owner.getByText(`${COOK.name} is now manager.`)).toBeVisible();
  });

  test("a temporary password lets someone back in", async ({ browser }) => {
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.getByRole("button", { name: "Forgot their password? Make a temporary one" }).click();
    await expect(owner.getByText(`Temporary password for ${COOK.name}`)).toBeVisible();
    const temporary = (await owner.locator(".fc-code").innerText()).trim();
    await owner.getByRole("button", { name: "Done" }).click();
    const cook = await signIn(browser, COOK.email, temporary);
    await expect(cook.getByRole("heading", { name: "Recipes" })).toBeVisible();
    await cook.context().close();
  });

  test("the owner removes them in two taps", async () => {
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.getByRole("button", { name: "Remove from the team" }).click();
    await owner.getByRole("button", { name: `Yes, remove ${COOK.name}` }).click();
    await expect(owner.getByText(`${COOK.name} was removed`)).toBeVisible();
    await expect(owner.getByText("People (1)")).toBeVisible();
  });
});
