import { createHmac } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { expect, test, type Browser, type Page } from "@playwright/test";

// The everyday basics on a phone-sized screen, against their own server and empty database (port 3101):
// inviting someone and their joining, roles, temporary passwords, removing; deleting with undo; the change
// history; stock places and items; passwords and two-step sign-in. One owner walks through it in order.
test.use({ baseURL: "http://localhost:3101", viewport: { width: 390, height: 844 } });
// One walk-through with one database: a retry would start again on a database that already has an owner.
test.describe.configure({ mode: "serial", retries: 0 });

const OWNER = { name: "Olga Owner", email: "olga@example.com", password: "basics walk owner password 1" };
const NEW_PASSWORD = "basics walk owner password changed";
const COOK = { name: "Sam Cook", email: "sam@example.com", password: "basics walk cook password 22" };

let owner: Page;

/** Types the password into the "Type your password again" box when it opens. */
async function passwordAgain(page: Page, password = OWNER.password) {
  const dialog = page.getByRole("dialog", { name: "Type your password again" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog).toBeHidden();
}

/** RFC 6238 code for an authenticator-app key, as the phone app would show it. */
function totp(key: string, now = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of key.replace(/[\s=]/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const h = createHmac("sha1", secret).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function signIn(browser: Browser, email: string, password: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  return page;
}

test.beforeAll(async ({ browser }) => {
  owner = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await owner.goto("/");
  await owner.getByLabel("Your name").fill(OWNER.name);
  await owner.getByLabel("Email").fill(OWNER.email);
  await owner.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await owner.getByRole("button", { name: "Create my account" }).click();
  await owner.getByLabel("Business name").fill("Basics Bistro");
  await owner.getByRole("button", { name: "Start" }).click();
  await expect(owner.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
});

test.describe("home", () => {
  test("opens on Home with a greeting, and the tab bar leads on to the recipes", async () => {
    // The owner has no staff record, so Home greets and has no personal numbers to show.
    await owner.goto("/");
    await expect(
      owner.getByRole("heading", { name: new RegExp(`^Good (morning|afternoon|evening), ${OWNER.name.split(" ")[0]}\\.$`) }),
    ).toBeVisible();
    const tabs = owner.getByRole("navigation", { name: "Main" });
    await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await tabs.getByRole("link", { name: "Kitchen" }).click();
    await owner.getByRole("navigation", { name: "Screens of this menu" }).getByRole("link", { name: "Recipes" }).click();
    await expect(owner.getByRole("heading", { name: "Recipes" })).toBeVisible();
  });

  test("the blocks on Home can be put in another order, which is kept for the person", async () => {
    await owner.goto("/#home");
    await owner.getByRole("button", { name: "Arrange this screen" }).click();
    // The two kitchen blocks an owner always has, whatever else is listed around them.
    const two = owner
      .getByRole("region", { name: "Arrange Home" })
      .getByRole("listitem")
      .filter({ hasText: /Running low|Orders/ });
    await expect(two.first()).toContainText("Running low");
    await owner.getByRole("button", { name: "Move Running low later" }).click();
    await expect(owner.getByText(/^Running low, place \d+ of \d+$/)).toBeVisible();
    await expect(two.first()).toContainText("Orders");
    await owner.getByRole("button", { name: "Done" }).click();
    await owner.reload();
    await owner.getByRole("button", { name: "Arrange this screen" }).click();
    await expect(two.first()).toContainText("Orders");
    await owner.getByRole("button", { name: "Back to the standard order" }).click();
    await owner.getByRole("button", { name: "Tap again to go back to the standard order" }).click();
    await owner.getByRole("button", { name: "Arrange this screen" }).click();
    await expect(two.first()).toContainText("Running low");
    // Dragged by its grip below the other block, it lands there when let go; Cancel then leaves Home as it was.
    const grip = owner.getByRole("button", { name: /^Move Running low: drag it/ });
    const from = (await grip.boundingBox())!;
    const target = (await two.nth(1).boundingBox())!;
    await owner.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await owner.mouse.down();
    await owner.mouse.move(from.x + from.width / 2, target.y + target.height - 4, { steps: 8 });
    await owner.mouse.up();
    await expect(two.first()).toContainText("Orders");
    await owner.getByRole("button", { name: "Cancel" }).click();
  });
});

test.describe("team", () => {
  let link = "";

  test("the owner invites a cook and gets a link to send", async () => {
    // On a phone the way to the back office is behind More, in the block of other apps.
    await owner.goto("/#more");
    await owner.getByRole("link", { name: "Back office", exact: true }).click();
    await expect(owner.getByRole("heading", { name: "Back office" })).toBeVisible();
    await owner.goto("/admin/#team");
    await expect(owner.getByRole("heading", { name: "Team" })).toBeVisible();
    await expect(owner.getByText("People (1)")).toBeVisible();
    await owner.getByLabel("Their email").fill(COOK.email);
    await expect(owner.getByRole("button", { name: "Cook (no prices)" })).toHaveAttribute("aria-pressed", "true");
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
    await cook.getByLabel("Choose a password", { exact: true }).fill(COOK.password);
    await cook.getByRole("button", { name: "Create my account and join" }).click();
    await expect(cook.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    // A cook has more menus than the bar holds: the account is behind More.
    await cook.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "More" }).click();
    await cook.getByRole("link", { name: "You", exact: true }).click();
    await expect(cook.getByText("Cook (no prices)")).toBeVisible();
    await expect(cook.getByRole("link", { name: "Team" })).toHaveCount(0);
    await expect(cook.getByRole("link", { name: "Back office", exact: true })).toHaveCount(0);
    await cook.goto("/admin/");
    await expect(cook.getByText("Your role can't open the back office. Ask an owner or admin if you need it.")).toBeVisible();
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
    const panel = owner.locator(".team-panel");
    await panel.getByRole("button", { name: "Manager", exact: true }).click();
    await panel.getByRole("button", { name: "Cook (no prices)" }).click();
    await owner.getByRole("button", { name: "Change role" }).click();
    await passwordAgain(owner);
    await expect(owner.getByRole("status").filter({ hasText: `${COOK.name} is now manager.` })).toBeVisible();
  });

  test("the owner makes a role from a preset and gives it next to another", async () => {
    await owner.goto("/admin/#roles");
    await expect(owner.getByRole("heading", { name: "Roles" })).toBeVisible();
    await owner.getByRole("button", { name: "Make a new role" }).click();
    await owner.getByLabel("Name").fill("Pastry");
    await owner.getByLabel("Start from").selectOption("cook");
    await owner.getByRole("button", { name: "Can see costs" }).click();
    await expect(owner.getByRole("button", { name: "See costs", exact: true })).toHaveAttribute("aria-pressed", "true");
    await owner.getByRole("button", { name: "Save role" }).click();
    await expect(owner.getByText("Pastry is saved.").first()).toBeVisible();
    await owner.goto("/admin/#team");
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.locator(".team-panel").getByRole("button", { name: "Pastry", exact: true }).click();
    // The password was typed a minute ago, so it isn't asked again.
    await owner.getByRole("button", { name: "Change role" }).click();
    await expect(owner.getByText(`${COOK.name} is now manager, pastry.`).first()).toBeVisible();
  });

  test("a temporary password lets someone back in", async ({ browser }) => {
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.getByRole("button", { name: "Forgot their password? Make a temporary one" }).click();
    await expect(owner.getByText(`Temporary password for ${COOK.name}`)).toBeVisible();
    const temporary = (await owner.locator(".fc-code").innerText()).trim();
    await owner.getByRole("button", { name: "Done" }).click();
    const cook = await signIn(browser, COOK.email, temporary);
    await expect(cook.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await cook.context().close();
  });

  test("a reset link lets someone choose their own password", async ({ browser }) => {
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.getByRole("button", { name: "Or make a link to choose a new password" }).click();
    await expect(owner.getByText(`Reset link for ${COOK.name}`)).toBeVisible();
    const link = (await owner.locator("#reset-link").innerText()).trim();
    await owner.getByRole("button", { name: "Done" }).click();
    const page = await (await browser.newContext()).newPage();
    await page.goto(link);
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByText("Type a new password.")).toBeVisible();
    await page.getByLabel("New password", { exact: true }).fill("my own new long password");
    await page.getByLabel("New password again", { exact: true }).fill("my own new long password");
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByRole("heading", { name: "Password changed" })).toBeVisible();
    await page.getByRole("button", { name: "Go to sign in" }).click();
    await page.getByLabel("Email").fill(COOK.email);
    await page.getByLabel("Password", { exact: true }).fill("my own new long password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    // The link works once.
    await page.goto(link);
    await page.getByLabel("New password", { exact: true }).fill("a second long password");
    await page.getByLabel("New password again", { exact: true }).fill("a second long password");
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByText(/has been used already or has run out/)).toBeVisible();
    await page.context().close();
  });

  test("the owner removes them in two taps", async () => {
    await owner.getByRole("button", { name: `Change ${COOK.name}` }).click();
    await owner.getByRole("button", { name: "Remove from the team" }).click();
    await owner.getByRole("button", { name: `Yes, remove ${COOK.name}` }).click();
    await expect(owner.getByText(`${COOK.name} was removed`).first()).toBeVisible();
    await expect(owner.getByText("People (1)")).toBeVisible();
  });
});

test.describe("delete with undo", () => {
  let flour = "";
  let focaccia = "";

  test("an ingredient is deleted in two taps and comes back with Undo", async () => {
    await owner.goto("/#prices/new");
    await owner.getByLabel("Name").fill("Saffron");
    await owner.getByRole("button", { name: "Save" }).click();
    // Only the name is needed: the list says what is still missing instead of refusing it.
    await expect(owner.getByRole("link", { name: /Saffron.*No price yet/ })).toBeVisible();
    await owner.getByRole("link", { name: /Saffron/ }).click();
    await owner.getByRole("button", { name: "Delete this ingredient" }).click();
    await owner.getByRole("button", { name: "Yes, delete Saffron" }).click();
    const bar = owner.locator(".fc-undo");
    await expect(bar).toContainText("Deleted Saffron.");
    await expect(owner.getByRole("link", { name: /Saffron/ })).toHaveCount(0);
    await bar.getByRole("button", { name: "Undo" }).click();
    await expect(owner.getByRole("heading", { name: "Saffron" })).toBeVisible();
    await expect(bar).toContainText("Undone.");
  });

  test("a recipe is deleted and brought back; an ingredient a recipe uses is kept", async () => {
    flour = (
      await (
        await owner.request.post("/api/kitchen/ingredients", { data: { name: "Flour", pack: { priceCents: 1200, qty: 25, unit: "kg" } } })
      ).json()
    ).id;
    focaccia = (
      await (
        await owner.request.post("/api/kitchen/recipes", {
          data: { name: "Focaccia", servings: 8, lines: [{ ingredientId: flour, qty: 1000, unit: "g" }] },
        })
      ).json()
    ).id;
    await owner.goto(`/#recipes/${focaccia}`);
    await owner.getByRole("button", { name: "Delete recipe" }).click();
    await owner.getByRole("button", { name: "Keep it" }).click();
    await owner.getByRole("button", { name: "Delete recipe" }).click();
    await owner.getByRole("button", { name: "Yes, delete Focaccia" }).click();
    await expect(owner.getByRole("heading", { name: "Recipes" })).toBeVisible();
    await expect(owner.getByRole("link", { name: /Focaccia/ })).toHaveCount(0);
    await owner.locator(".fc-undo").getByRole("button", { name: "Undo" }).click();
    await expect(owner.getByRole("heading", { name: "Focaccia" })).toBeVisible();

    await owner.goto(`/#prices/${flour}`);
    await owner.getByRole("button", { name: "Delete this ingredient" }).click();
    await owner.getByRole("button", { name: "Yes, delete Flour" }).click();
    await expect(owner.getByText('The recipe "Focaccia" still uses this ingredient. Take it out of that recipe first.')).toBeVisible();
  });
});

test.describe("a recipe used by amount", () => {
  test("a recipe says how much it makes, and another takes part of it in millilitres", async () => {
    await owner.goto("/#recipes/new");
    await owner.getByLabel("Name", { exact: true }).fill("Stock");
    await owner.getByLabel("Servings", { exact: true }).fill("10");
    await owner.getByLabel("Makes in all (optional)").fill("2.5");
    await owner.getByLabel("Unit of what it makes").selectOption("l");
    const first = owner.getByRole("group", { name: "Line 1" });
    await first.getByLabel("Ingredient or recipe").selectOption({ label: "Flour" });
    await first.getByLabel("Quantity").fill("1000");
    await owner.getByRole("button", { name: "Save recipe" }).click();
    await expect(owner.getByRole("heading", { name: "Stock" })).toBeVisible();
    await expect(owner.getByText("Recipe, 10 servings, makes 2.5 l")).toBeVisible();

    await owner.goto("/#recipes/new");
    await owner.getByLabel("Name", { exact: true }).fill("Soup");
    const line = owner.getByRole("group", { name: "Line 1" });
    await line.getByLabel("Ingredient or recipe").selectOption({ label: "Recipe: Stock" });
    // A recipe starts in servings; because Stock says it makes litres, volume units are offered too.
    await expect(line.getByLabel("Servings")).toBeVisible();
    await line.getByLabel("Unit").selectOption("ml");
    await line.getByLabel("Quantity").fill("250");
    await owner.getByRole("button", { name: "Save recipe" }).click();
    await expect(owner.getByRole("heading", { name: "Soup" })).toBeVisible();
    // 1 kg of flour at 12.00 for 25 kg is 0.48; 250 ml of the 2.5 l is a tenth of it.
    // The ingredients are folded until they are tapped.
    await expect(owner.getByText("250 ml Stock")).toBeHidden();
    await owner.locator("summary", { hasText: /ingredient/ }).click();
    await expect(owner.getByText("250 ml Stock")).toBeVisible();
    await expect(owner.getByText("0.05").first()).toBeVisible();
  });
});

test.describe("change history", () => {
  test("shows each save with who made it, and undoes one", async () => {
    const saffron = (await (await owner.request.get("/api/kitchen/ingredients")).json()).find(
      (i: { name: string }) => i.name === "Saffron",
    );
    await owner.request.patch(`/api/kitchen/ingredients/${saffron.id}`, { data: { name: "Saffron threads" } });
    await owner.goto("/#account");
    await owner.getByRole("link", { name: "Changes", exact: true }).click();
    await expect(owner.getByRole("heading", { name: "Changes" })).toBeVisible();
    await expect(owner.getByText("Undid a change to Recipe Focaccia")).toBeVisible();
    const latest = owner.locator(".fc-changes li").first();
    await expect(latest).toContainText("Saffron threads");
    await expect(latest).toContainText(`by ${OWNER.name}`);
    await latest.getByRole("button", { name: "Undo" }).click();
    await expect(owner.getByText(/^Undone:/).first()).toBeVisible();
    const names = (await (await owner.request.get("/api/kitchen/ingredients")).json()).map((i: { name: string }) => i.name);
    expect(names).toContain("Saffron");
  });
});

test.describe("supplier price changes", () => {
  test("a supplier's price rise shows as a percentage, with the product it comes from", async () => {
    const post = async (path: string, data: object) =>
      (await (await owner.request.post(`/api/kitchen/${path}`, { data })).json()).id as string;
    const vendor = await post("vendors", { name: "Olive & Co" });
    const oil = await post("ingredients", { name: "Olive oil", vendorId: vendor, pack: { priceCents: 800, qty: 1, unit: "l" } });
    // The price goes from 8.00 to 10.00 a litre on the ingredient's own form.
    await owner.goto(`/#prices/${oil}`);
    await owner.getByLabel("Price of one pack").fill("10.00");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.getByRole("heading", { name: "Ingredients", exact: true })).toBeVisible();
    await owner.getByRole("button", { name: "Supplier price changes" }).click();
    const supplier = owner.getByRole("region", { name: "Olive & Co" });
    await expect(supplier.getByText("+25% on average")).toBeVisible();
    await expect(supplier.getByText(/1 product: 1 up, 0 down, 0 unchanged\. Worked out from 1 price change\./)).toBeVisible();
    await supplier.getByText("Products of Olive & Co").click();
    await expect(supplier.getByRole("link", { name: /Olive oil/ })).toContainText("+25%");
    await expect(owner.getByRole("link", { name: /Download the price changes/ })).toBeVisible();
  });
});

test.describe("compare suppliers", () => {
  test("two ingredients are said to be the same product, and the cheaper supplier is named", async () => {
    const post = async (path: string, data: object) =>
      (await (await owner.request.post(`/api/kitchen/${path}`, { data })).json()).id as string;
    const metro = await post("vendors", { name: "Metro Gent" });
    const farm = await post("vendors", { name: "De Hoeve" });
    await post("ingredients", { name: "Leek Metro", vendorId: metro, pack: { priceCents: 300, qty: 1, unit: "kg" } });
    await post("ingredients", { name: "Leek De Hoeve", vendorId: farm, pack: { priceCents: 1250, qty: 5, unit: "kg" } });
    await owner.goto("/#prices/supplier-prices");
    await owner.getByRole("button", { name: "Compare suppliers on the same product" }).click();
    const form = owner.getByRole("form", { name: "Compare two ingredients" });
    await form.getByLabel("What is the product").fill("Leek, any supplier");
    await form.getByLabel("First ingredient").selectOption({ label: "Leek Metro" });
    await form.getByLabel("Second ingredient").selectOption({ label: "Leek De Hoeve" });
    await form.getByRole("button", { name: "Compare these" }).click();
    // 3.00 against 2.50 a kg: 20 % between the two.
    const leek = owner.getByRole("region", { name: "Leek, any supplier" });
    await expect(leek.getByText("20% between cheapest and dearest")).toBeVisible();
    await expect(leek.getByRole("link").first()).toContainText("De Hoeve (cheapest)");
    await expect(leek.getByRole("link").nth(1)).toContainText("Metro Gent · used in recipes");
    await expect(owner.getByRole("link", { name: /Download as a spreadsheet/ })).toBeVisible();
  });
});

test.describe("delivery conditions", () => {
  test("a supplier gets a minimum order and free delivery, and a draft order says how far it is from them", async () => {
    const post = async (path: string, data: object) =>
      (await (await owner.request.post(`/api/kitchen/${path}`, { data })).json()).id as string;
    await owner.goto("/#prices/vendors/new");
    await owner.getByLabel("Name").fill("Horeca Totaal");
    await owner.getByLabel("Minimum order (optional)").fill("50");
    await owner.getByLabel("Delivery cost (optional)").fill("15");
    await owner.getByLabel("Free delivery from (optional)").fill("150");
    await owner.getByLabel("Order how many days before delivery (optional)").fill("1");
    await owner.getByLabel("Order before, time (optional)").fill("14:00");
    await owner.getByRole("button", { name: "Thursday" }).click();
    await owner.getByRole("button", { name: "Save" }).click();
    const row = owner.getByRole("link", { name: /Horeca Totaal/ });
    await expect(row).toContainText("Minimum order");
    await expect(row).toContainText("Delivers on Thursday");
    await expect(row).toContainText("Order 1 day before delivery, before 14:00");
    const vendorId = (await (await owner.request.get("/api/kitchen/vendors")).json()).find(
      (v: { name: string }) => v.name === "Horeca Totaal",
    ).id;
    const oil = await post("ingredients", { name: "Truffle oil", vendorId, pack: { priceCents: 4000, qty: 1, unit: "l" } });
    await post("ingredients", { name: "Dried beans", vendorId, shelfLifeDays: 540, pack: { priceCents: 700, qty: 5, unit: "kg" } });
    // One bottle at 40.00: 10.00 under the minimum of 50.00, and 110.00 from free delivery at 150.00.
    const order = await post("stock/orders", { vendorId, lines: [{ ingredientId: oil, packs: 1 }] });
    await owner.goto(`/inventory/#order/${order}`);
    const box = owner.getByRole("region", { name: "Delivery conditions" });
    await expect(box.getByText(/10\.00 under the minimum order of .*50\.00 at Horeca Totaal/)).toBeVisible();
    await expect(box.getByText(/110\.00 more and delivery is free/)).toBeVisible();
    await box.getByRole("button", { name: "Add 1 pack of Dried beans" }).click();
    // 47.00 now: 3.00 under the minimum.
    await expect(box.getByText(/3\.00 under the minimum order/)).toBeVisible();
  });
});

test.describe("supplier figures and papers", () => {
  test("an applied invoice shows as money bought from the supplier, and a delivery note is kept with the supplier", async () => {
    // Butter 10 x 10.00 and flour 300 x 1.00, with 15.00 transport that is no product: 400.00 bought, 15.00 charges.
    const csv =
      "Article;Description;Qty;Unit price;Total\nBTR;Butter block 1 kg;10;10,00;100,00\nFLR;Wheat flour 1 kg;300;1,00;300,00\n;Transport;1;15,00;15,00\n";
    const preview = await (
      await owner.request.post("/api/kitchen/invoices/preview?reader=builtin&filename=boerderij.csv&vendorName=Boerderij%20Peeters", {
        headers: { "content-type": "application/octet-stream" },
        data: Buffer.from(csv),
      })
    ).json();
    const lines = preview.lines.map((l: { suggestedName: string; new: { priceCents: number; packQty: number; packUnit: string } }) => ({
      name: l.suggestedName,
      create: true,
      priceCents: l.new.priceCents,
      packQty: l.new.packQty,
      packUnit: l.new.packUnit,
    }));
    const applied = await owner.request.post("/api/kitchen/invoices/apply", {
      data: { id: preview.id, vendorName: "Boerderij Peeters", lines },
    });
    expect(applied.ok()).toBe(true);
    await owner.goto("/#prices/supplier-prices");
    const farm = owner.getByRole("region", { name: "Boerderij Peeters" });
    await expect(farm.getByText(/400\.00 on 1 invoice\. Delivery and other charges: .*15\.00\./)).toBeVisible();

    await owner.goto("/#prices/vendors");
    await owner.getByRole("link", { name: /Boerderij Peeters/ }).click();
    const papers = owner.getByRole("region", { name: "Kept papers" });
    await expect(papers.getByText("No paper is kept for this supplier yet.")).toBeVisible();
    await papers
      .locator('input[type="file"]')
      .setInputFiles({ name: "leverbon-12.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n") });
    await papers.getByRole("button", { name: "Keep this paper" }).click();
    await expect(papers.getByText("leverbon-12.pdf is kept.")).toBeVisible();
    await expect(papers.getByRole("link", { name: "leverbon-12.pdf" })).toBeVisible();
  });
});

test.describe("stock set-up", () => {
  test("places are added, renamed and stopped; items are changed and stopped", async () => {
    for (const name of ["Walk-in cooler", "Dry store"]) {
      await owner.goto("/#stock");
      await owner.getByRole("button", { name: "Add a location" }).click();
      await owner.getByLabel("Name").fill(name);
      await owner.getByRole("button", { name: "Add location" }).click();
      await expect(owner.getByRole("heading", { name: "Stock" })).toBeVisible();
    }
    await owner.getByRole("button", { name: "Start tracking an ingredient" }).click();
    await owner.getByLabel("Ingredient").selectOption({ label: "Saffron" });
    await owner.getByLabel("Counted in").selectOption("g");
    await owner.getByRole("button", { name: "Start counting it" }).click();
    await expect(owner.getByRole("heading", { name: "Stock" })).toBeVisible();

    await owner.getByRole("navigation", { name: "Screens of this menu" }).getByRole("link", { name: "Places" }).click();
    await owner.getByRole("link", { name: /Dry store/ }).click();
    await expect(owner.getByRole("heading", { name: "Dry store" })).toBeVisible();
    await expect(owner.getByText("Nothing is kept track of in this place yet.")).toBeVisible();
    await owner.getByRole("link", { name: "Edit place" }).click();
    await expect(owner.getByLabel("Name")).toHaveValue("Dry store");
    await owner.getByLabel("Name").fill("Dry store 2");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.getByRole("heading", { name: "Dry store 2" })).toBeVisible();
    await owner.getByRole("link", { name: "Edit place" }).click();
    await owner.getByRole("button", { name: "Stop using this place" }).click();
    await owner.getByRole("button", { name: "Yes, stop using Dry store 2" }).click();
    await expect(owner.locator(".fc-undo")).toContainText("Stopped using Dry store 2.");
    await expect(owner.getByRole("link", { name: /Dry store/ })).toHaveCount(0);

    await owner.getByRole("link", { name: /Saffron/ }).click();
    await expect(owner.getByRole("heading", { name: "Saffron" })).toBeVisible();
    await expect(owner.getByText("Fixed once counting starts")).toBeVisible();
    await owner.getByLabel("Minimum for the whole site (optional)").fill("5");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.getByRole("link", { name: /Saffron/ })).toContainText("keep 5 g");
    await owner.getByRole("link", { name: /Saffron/ }).click();
    await owner.getByRole("button", { name: "Stop counting this" }).click();
    await owner.getByRole("button", { name: "Yes, stop counting Saffron" }).click();
    await expect(owner.getByText("No ingredients are kept track of yet.")).toBeVisible();
  });
});

/** A real PNG of one colour, to upload as a menu design. */
function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("screens", () => {
  test("a screen shows a code, the owner pairs it in the back office, and it then shows what was chosen", async ({ browser }) => {
    const tv = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await tv.goto("/screen/");
    const codeBox = tv.getByLabel("Pairing code");
    await expect(codeBox).toHaveText(/^[A-Z0-9]{3} [A-Z0-9]{3}$/);
    const code = ((await codeBox.textContent()) ?? "").replace(/\s/g, "");

    await owner.goto("/admin/#screens");
    await expect(owner.getByRole("heading", { name: "Screens" })).toBeVisible();
    await owner.getByRole("button", { name: "Add a screen" }).click();
    await owner.getByLabel("Code on the screen").fill(code);
    await owner.getByLabel("Name", { exact: true }).fill("Front window");
    await owner.getByLabel("Notice").fill("Closed on Monday");
    await owner.getByRole("button", { name: "Pair the screen" }).click();
    await expect(owner.getByText("Front window is paired.")).toBeVisible();

    // The screen asks every few seconds; it needs no sign-in and shows the notice.
    await expect(tv.getByText("Closed on Monday")).toBeVisible({ timeout: 15_000 });
    // Still paired after a reload (the slides turn every ten seconds, hours first).
    await tv.reload();
    await expect(tv.getByText("Closed on Monday")).toBeVisible({ timeout: 15_000 });

    // Removing it sends the screen back to a code.
    await owner.getByRole("button", { name: "Change Front window" }).click();
    await owner.getByRole("button", { name: "Remove this screen" }).click();
    await owner.getByRole("button", { name: "Yes, remove it" }).click();
    await expect(owner.getByText("Front window is removed.")).toBeVisible();
    await tv.reload();
    await expect(tv.getByLabel("Pairing code")).toBeVisible();
    await tv.close();
  });

  test("a built menu: the owner chooses a look, a colour that can't be read is refused, and the TV shows it in that font", async ({
    browser,
  }) => {
    const dish = await owner.request.post("/api/kitchen/menu", {
      data: { name: "Onion soup", category: "Starters", prices: [{ channel: "dine_in", priceCents: 750, vatPercent: 12 }], components: [] },
    });
    expect(dish.ok()).toBe(true);

    await owner.goto("/admin/#menus");
    await expect(owner.getByRole("heading", { name: "Menus on screens" })).toBeVisible();
    await owner.getByRole("button", { name: "Add a menu" }).click();
    await owner.getByLabel("Name", { exact: true }).fill("Lunch");
    await owner.getByRole("button", { name: "Cards" }).click();
    await owner.getByLabel("Heading font").selectOption({ label: "Lora (classic serif)" });
    await owner.getByLabel("Title").fill("Today at the bistro");
    // Pale yellow on white: the preview says so before anything is saved.
    await owner.getByLabel("Brand colour").fill("#ffff99");
    await expect(owner.getByText(/That colour is hard to read on the white background/).first()).toBeVisible();
    await owner.getByLabel("Brand colour").fill("#b4472a");
    await expect(owner.getByRole("heading", { name: "Today at the bistro" })).toBeVisible();
    await expect(owner.getByText("Onion soup")).toBeVisible();
    await owner.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.getByText("Saved “Lunch”.")).toBeVisible();

    const tv = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    const refused: string[] = [];
    tv.on("console", (m) => {
      if (/Content Security Policy/i.test(m.text())) refused.push(m.text());
    });
    await tv.goto("/screen/");
    await expect(tv.getByLabel("Pairing code")).toHaveText(/^[A-Z0-9]{3} [A-Z0-9]{3}$/);
    const code = ((await tv.getByLabel("Pairing code").textContent()) ?? "").replace(/\s/g, "");
    await owner.goto("/admin/#screens");
    await owner.getByRole("button", { name: "Add a screen" }).click();
    await owner.getByLabel("Code on the screen").fill(code);
    await owner.getByLabel("Name", { exact: true }).fill("Counter TV");
    await owner.getByRole("button", { name: "Menu display" }).click();
    await owner.getByRole("button", { name: "One of your menus" }).click();
    await owner.getByLabel("Menu", { exact: true }).selectOption({ label: "Lunch" });
    await owner.getByRole("button", { name: "Pair the screen" }).click();
    await expect(owner.getByText("Counter TV is paired.")).toBeVisible();

    await expect(tv.getByRole("heading", { name: "Today at the bistro" })).toBeVisible({ timeout: 15_000 });
    await expect(tv.getByText("Onion soup")).toBeVisible();
    await expect(tv.getByText("€7.50")).toBeVisible();
    // The font is one of the bundled families, fetched from this server and really used for the heading.
    await tv.evaluate(() => document.fonts.ready);
    await expect.poll(() => tv.evaluate(() => document.fonts.check('700 20px "Lora"'))).toBe(true);
    expect(await tv.evaluate(() => getComputedStyle(document.querySelector("h1")!).fontFamily)).toContain("Lora");
    expect(refused).toEqual([]);
    expect((await tv.request.get("/screen/fonts/lora/LICENSE.txt")).ok()).toBe(true);
    await tv.close();
  });

  test("a picture menu: the owner uploads a design, drags a price onto it, and the TV shows the live price at that spot", async ({
    browser,
  }) => {
    await owner.goto("/admin/#menus");
    await owner.getByRole("button", { name: "Turn an image into a menu" }).click();
    await owner.getByLabel("Name", { exact: true }).fill("Board");
    await owner
      .getByLabel("The design (PNG, JPG or PDF)")
      .setInputFiles({ name: "board.png", mimeType: "image/png", buffer: solidPng(1600, 900, [24, 40, 60]) });
    await owner.getByRole("button", { name: "Make the menu" }).click();
    const frame = owner.getByRole("group", { name: "The picture with its boxes" });
    await expect(frame).toBeVisible();
    await expect(owner.getByText("The picture is 1600 by 900 pixels.")).toBeVisible();

    await owner.getByRole("button", { name: "Add a price" }).click();
    await owner.getByLabel("Dish", { exact: true }).selectOption({ label: "Starters: Onion soup" });
    const handle = frame.getByRole("button", { name: "Price of Onion soup" });
    await expect(handle).toBeVisible();
    // A new box has dark text, and the design is dark blue: the editor read the picture and says the text is hard to read.
    await expect(owner.getByText(/hard to read on the picture behind it/)).toBeVisible();
    // A colour picked from the picture is the design's own colour (24, 40, 60).
    await owner.getByRole("button", { name: "Pick the patch colour from the picture" }).click();
    await owner.getByRole("button", { name: "Click the colour you want in the picture" }).click({ position: { x: 20, y: 20 } });
    await expect(owner.getByLabel("Patch colour behind the text")).toHaveValue("#18283c");
    await owner.getByLabel("Patch colour behind the text").fill("");
    await owner.getByLabel("Text colour").fill("#ffffff");
    // The notice goes at once; its pop-up copy stays for a while.
    await expect(owner.getByRole("alert").filter({ hasText: /hard to read/ })).toHaveCount(0);
    await owner.getByLabel("Font", { exact: true }).selectOption({ label: "Lora (classic serif)" });
    // Prices without the currency sign, as this design has its own.
    await owner.getByRole("button", { name: "12.00 and 12.50", exact: true }).click();
    // A new box is in the middle: (100 - 12) / 2 = 44 % from the left. Dragging it 60 pixels left moves it by 60 / the picture's width.
    await expect(owner.getByLabel("From the left (%)")).toHaveValue("44");
    await handle.scrollIntoViewIfNeeded();
    const stage = (await frame.locator(".pm-stage").boundingBox())!;
    const at = (await handle.boundingBox())!;
    // Held by its left part: the round grip at the bottom right corner sizes the box instead.
    const hold = { x: at.x + at.width / 4, y: at.y + at.height / 2 };
    await owner.mouse.move(hold.x, hold.y);
    await owner.mouse.down();
    await owner.mouse.move(hold.x - 30, hold.y - 20, { steps: 3 });
    await owner.mouse.move(hold.x - 60, hold.y - 40, { steps: 3 });
    await owner.mouse.up();
    const left = Number(await owner.getByLabel("From the left (%)").inputValue());
    expect(Math.abs(left - (44 - (60 / stage.width) * 100))).toBeLessThan(0.2);
    const top = Number(await owner.getByLabel("From the top (%)").inputValue());
    expect(Math.abs(top - (47 - (40 / stage.height) * 100))).toBeLessThan(0.2);
    // The editor shows the live price in the box while it is placed.
    await expect(frame.locator(".pm-box--price")).toHaveText("7.50");
    // A note is the owner's own words, on the picture like any box.
    await owner.getByRole("button", { name: "Add a note" }).click();
    await owner.getByLabel("Words of the note").fill("Soup of the day");
    await expect(frame.locator(".pm-box--note")).toHaveText("Soup of the day");
    // A header for a price column: the word for the menu's kind of price, or its icon.
    await owner.getByRole("button", { name: "Add a column header" }).click();
    await expect(frame.locator(".pm-box--channel")).toHaveText("Dine in");
    await owner.getByRole("button", { name: "An icon (table, bag, scooter)" }).click();
    await expect(frame.locator('.pm-box--channel svg[data-channel="dine_in"]')).toBeVisible();
    await owner.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.getByText("Saved “Board”.")).toBeVisible();
    await expect(owner.getByText("Your picture, 3 boxes")).toBeVisible();

    const tv = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    const refused: string[] = [];
    tv.on("console", (m) => {
      if (/Content Security Policy/i.test(m.text())) refused.push(m.text());
    });
    await tv.goto("/screen/");
    await expect(tv.getByLabel("Pairing code")).toHaveText(/^[A-Z0-9]{3} [A-Z0-9]{3}$/);
    const code = ((await tv.getByLabel("Pairing code").textContent()) ?? "").replace(/\s/g, "");
    await owner.goto("/admin/#screens");
    await owner.getByRole("button", { name: "Add a screen" }).click();
    await owner.getByLabel("Code on the screen").fill(code);
    await owner.getByLabel("Name", { exact: true }).fill("Board TV");
    await owner.getByRole("button", { name: "Menu display" }).click();
    await owner.getByRole("button", { name: "One of your menus" }).click();
    await owner.getByLabel("Menu", { exact: true }).selectOption({ label: "Board" });
    await owner.getByRole("button", { name: "Pair the screen" }).click();
    await expect(owner.getByText("Board TV is paired.")).toBeVisible();

    const box = tv.locator(".pm-box--price");
    await expect(box).toHaveText("7.50", { timeout: 15_000 });
    await expect(tv.locator(".pm-box--note")).toHaveText("Soup of the day");
    await expect(tv.locator('.pm-box--channel svg[aria-label="Dine in"]')).toBeVisible();
    // The picture has the TV's shape (16:9), so it fills the screen, and the box sits at the same share of it as in the editor.
    await expect
      .poll(() => tv.evaluate(() => (document.querySelector("img.pm-picture") as HTMLImageElement | null)?.naturalWidth))
      .toBe(1600);
    const tvStage = (await tv.locator(".pm-stage").boundingBox())!;
    expect(Math.round(tvStage.width)).toBe(1280);
    expect(Math.round(tvStage.height)).toBe(720);
    const tvBox = (await box.boundingBox())!;
    expect(Math.abs((tvBox.x / 1280) * 100 - left)).toBeLessThan(0.2);
    expect(Math.abs((tvBox.y / 720) * 100 - top)).toBeLessThan(0.2);
    // Text is 4 % of the picture's height: 28.8 pixels on this TV, in the chosen font and colour.
    await tv.evaluate(() => document.fonts.ready);
    const style = await box.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { size: parseFloat(cs.fontSize), family: cs.fontFamily, color: cs.color };
    });
    expect(Math.abs(style.size - 28.8)).toBeLessThan(0.1);
    expect(style.family).toContain("Lora");
    expect(style.color).toBe("rgb(255, 255, 255)");
    expect(refused).toEqual([]);

    // A sold-out dish reaches the TV without anyone touching the menu.
    const items = (await (await owner.request.get("/api/kitchen/menu")).json()) as { id: string; name: string }[];
    const soup = items.find((i) => i.name === "Onion soup")!;
    expect((await owner.request.put(`/api/kitchen/menu/${soup.id}/sold-out`, { data: { soldOut: true } })).ok()).toBe(true);
    // The screen asks again every 30 seconds; opening it again asks now.
    await tv.reload();
    await expect(box).toHaveText("Sold out", { timeout: 15_000 });
    expect((await owner.request.put(`/api/kitchen/menu/${soup.id}/sold-out`, { data: { soldOut: false } })).ok()).toBe(true);
    await tv.close();
  });

  test("a clock kiosk: a person tapped by name clocks in with a one-time PIN they must change, and the back office sees it", async ({
    browser,
  }) => {
    // A person with a shift today (written through the API: the roster screens are Shifty's), and a one-time PIN from the owner.
    expect((await owner.request.put("/api/kitchen/apps", { data: { shifts: true } })).ok()).toBeTruthy();
    const sites = (await (await owner.request.get("/api/kitchen/sites")).json()) as { id: string }[];
    const made = await owner.request.post("/api/kitchen/people", { data: { name: "Dora Diaz" } });
    expect(made.ok()).toBeTruthy();
    const dora = ((await made.json()) as { id: string }).id;
    const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Brussels" });
    const shift = await owner.request.post("/api/kitchen/shifts", {
      data: { siteId: sites[0]!.id, staffId: dora, day, start: "01:00", end: "16:00", publish: true },
    });
    expect(shift.ok(), await shift.text()).toBeTruthy();
    const one = await owner.request.post(`/api/kitchen/clock/pins/${dora}/one-time`);
    const pin = ((await one.json()) as { pin: string }).pin;

    const tablet = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
    await tablet.goto("/screen/");
    await expect(tablet.getByLabel("Pairing code")).toHaveText(/^[A-Z0-9]{3} [A-Z0-9]{3}$/);
    const code = ((await tablet.getByLabel("Pairing code").textContent()) ?? "").replace(/\s/g, "");
    await owner.goto("/admin/#screens");
    await owner.getByRole("button", { name: "Add a screen" }).click();
    await owner.getByLabel("Code on the screen").fill(code);
    await owner.getByLabel("Name", { exact: true }).fill("Staff door");
    await owner.getByRole("button", { name: "Clock-in kiosk" }).click();
    await expect(owner.getByText(/Android: turn on Screen pinning/)).toBeVisible();
    // A kiosk shows a QR code to start with; this one is set to the PIN pad alone.
    await owner.getByRole("button", { name: "Only the PIN pad" }).click();
    await owner.getByRole("button", { name: "Pair the screen" }).click();
    await expect(owner.getByText("Staff door is paired.")).toBeVisible();

    await tablet.getByRole("button", { name: /Dora D\./ }).click({ timeout: 15_000 });
    await tablet.getByRole("button", { name: "Clock in" }).click();
    for (const d of pin) await tablet.getByRole("button", { name: `Digit ${d}`, exact: true }).click();
    await tablet.getByRole("button", { name: "OK" }).click();
    // A one-time PIN is changed first, typed twice.
    await expect(tablet.getByText("This is a one-time PIN. Choose your own PIN of 4 to 6 digits.")).toBeVisible();
    for (let again = 0; again < 2; again++) {
      for (const d of "718305") await tablet.getByRole("button", { name: `Digit ${d}`, exact: true }).click();
      await tablet.getByRole("button", { name: "OK" }).click();
    }
    await expect(tablet.getByText("Dora D., you are clocked in.")).toBeVisible();
    // The page never shows a PIN, and the next person sees her as in.
    await expect(tablet.getByRole("button", { name: /Dora D\./ })).toContainText("In", { timeout: 15_000 });
    await expect(tablet.locator("body")).not.toContainText("718305");
    await tablet.close();
    // Shift planning goes back off, as the rest of the walk-through expects.
    expect((await owner.request.put("/api/kitchen/apps", { data: { shifts: false } })).ok()).toBeTruthy();
  });
});

test.describe("floor plan", () => {
  test("the owner adds a zone and two tables, moves one by dragging and one with the keys, and the plan keeps them after a reload", async () => {
    await owner.goto("/admin/#floorPlan");
    await expect(owner.getByRole("heading", { name: "Floor plan", exact: true })).toBeVisible();
    await expect(owner.getByText("No tables yet. Tap Add a table to put the first one on the plan.")).toBeVisible();

    await owner.getByLabel("New zone").fill("Terrace");
    await owner.getByRole("button", { name: "Add the zone" }).click();
    await expect(owner.getByText("Terrace is added.")).toBeVisible();

    // One tap adds a table (the next number); its name and seats are then changed in its own settings.
    for (const [number, name, seats] of [
      ["1", "T1", "2"],
      ["2", "12", "6"],
    ] as const) {
      await owner.getByRole("button", { name: "Add a table", exact: true }).click();
      await expect(owner.getByText(`Table ${number} is added.`)).toBeVisible();
      await owner.getByLabel("Name or number").fill(name);
      await owner.getByLabel("Seats", { exact: true }).fill(seats);
      await owner.getByRole("button", { name: "Save the table" }).click();
      await expect(owner.getByText(`${name} is saved.`)).toBeVisible();
    }
    await expect(owner.getByText("2 tables, 8 seats")).toBeVisible();

    // A second table with the same name is refused, with the reason under the field.
    await owner.getByLabel("Name or number").fill("t1");
    await owner.getByRole("button", { name: "Save the table" }).click();
    await expect(owner.getByText("This site already has a table with that name.")).toBeVisible();

    const plan = async () =>
      (await (await owner.request.get("/api/kitchen/floor")).json()) as { tables: { name: string; x: number; y: number }[] };
    const before = (await plan()).tables.find((t) => t.name === "T1")!;

    // By the keys: 10 to the right.
    const t1 = owner.getByRole("button", { name: "T1, 2 seats" });
    await t1.focus();
    await owner.keyboard.press("ArrowRight");
    await expect(owner.getByText("T1 is moved.")).toBeVisible();
    expect((await plan()).tables.find((t) => t.name === "T1")!.x).toBe(before.x + 10);

    // By dragging: a table follows the pointer by the same fraction of the room.
    // On a phone the palette and the settings are above and below the plan: bring the plan into view first, the mouse only reaches what is on screen.
    await owner.getByRole("group", { name: /^Floor plan of/ }).scrollIntoViewIfNeeded();
    const room = (await owner.getByRole("group", { name: /^Floor plan of/ }).boundingBox())!;
    const box = (await owner.getByRole("button", { name: "12, 6 seats" }).boundingBox())!;
    // The table is picked by now and its resize handle (44 px) sits over its far corner: take hold near the opposite corner.
    const start = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.25 };
    await owner.mouse.move(start.x, start.y);
    await owner.mouse.down();
    await owner.mouse.move(start.x + room.width * 0.2, start.y + room.height * 0.3, { steps: 6 });
    await owner.mouse.up();
    await expect(owner.getByText("12 is moved.")).toBeVisible();
    const moved = (await plan()).tables.find((t) => t.name === "12")!;
    expect(Math.abs(moved.y - 20 - 300)).toBeLessThan(15);

    await owner.reload();
    await expect(owner.getByRole("button", { name: "12, 6 seats" })).toBeVisible();
    // Reshape table 12 by its corners: drag corner 3 inward, add a corner, then draw a wall.
    await owner.getByRole("button", { name: "12, 6 seats" }).click();
    await owner.getByRole("button", { name: "Reshape by its corners" }).click();
    await expect(owner.getByText("The corners show on the plan.")).toBeVisible();
    const corner = owner.getByRole("button", { name: "Corner 3 of 12" });
    // The plan has a row of buttons above it, so on a phone the corner may be below the fold: the mouse only reaches what is on screen.
    await corner.scrollIntoViewIfNeeded();
    const spot = (await corner.boundingBox())!;
    const roomBox = (await owner.getByRole("group", { name: /^Floor plan of/ }).boundingBox())!;
    await owner.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await owner.mouse.down();
    await owner.mouse.move(spot.x + spot.width / 2 - roomBox.width * 0.05, spot.y + spot.height / 2, { steps: 5 });
    await owner.mouse.up();
    await expect(owner.getByText("Reshaped.")).toBeVisible();
    const shaped = async () =>
      (await (await owner.request.get("/api/kitchen/floor")).json()) as {
        tables: { name: string; points: [number, number][] | null }[];
        walls: { points: [number, number][] }[];
      };
    const four = (await shaped()).tables.find((t) => t.name === "12")!.points!;
    expect(four).toHaveLength(4);
    expect(four[2]![0]).toBeLessThan(four[1]![0] - 20);
    await owner.getByRole("button", { name: "Add a corner" }).click();
    await expect(owner.getByText("A point is added.")).toBeVisible();
    expect((await shaped()).tables.find((t) => t.name === "12")!.points).toHaveLength(5);
    await owner.getByRole("button", { name: "Draw a straight wall" }).click();
    await expect(owner.getByText("A wall is added.")).toBeVisible();
    // The room (drawn when the plan was empty) and the wall just added.
    expect((await shaped()).walls).toHaveLength(2);

    // Furniture: add a bench, then give the zone an outline and put table T1 in it.
    await owner.getByRole("button", { name: "Add Bench" }).click();
    await expect(owner.getByText("A Bench is added at the bottom of the plan.")).toBeVisible();
    await expect(owner.getByRole("button", { name: "Bench", exact: true })).toBeVisible();
    await owner.getByRole("button", { name: "Outline and tables of Terrace" }).click();
    await owner.getByRole("button", { name: "Draw an outline" }).click();
    await expect(owner.getByText("The outline shows on the plan.")).toBeVisible();
    await owner.getByRole("checkbox", { name: "T1" }).check();
    await owner.getByRole("button", { name: "Save the tables" }).click();
    await expect(owner.getByText("The tables of Terrace are saved.")).toBeVisible();
    const done = (await (await owner.request.get("/api/kitchen/floor")).json()) as {
      zones: { name: string; area: unknown[] | null }[];
      tables: { name: string; zoneId: string | null }[];
      items: { kind: string }[];
    };
    expect(done.items.map((i) => i.kind)).toEqual(["bench"]);
    expect(done.zones.find((z) => z.name === "Terrace")!.area).toHaveLength(4);
    expect(done.tables.find((x) => x.name === "T1")!.zoneId).not.toBeNull();

    await owner.screenshot({
      path: process.env.FOODCOST_E2E_SHOTS ? `${process.env.FOODCOST_E2E_SHOTS}/floor-plan-phone.png` : "test-results/floor-plan-phone.png",
      fullPage: true,
    });
  });
});

test.describe("business options", () => {
  test("the owner sets the time zone and how long changes are kept, and they stay after opening the app again", async () => {
    await owner.goto("/admin/#business");
    await expect(owner.getByRole("heading", { name: "Business options" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Save options" })).toBeDisabled();
    await owner.getByLabel("Time zone").selectOption("Europe/Amsterdam");
    await owner.getByLabel("Keep changes for").selectOption({ label: "6 months" });
    await expect(owner.getByText("Changes older than 6 months are removed within the hour and can't be brought back.")).toBeVisible();
    await owner.getByRole("button", { name: "Save options" }).click();
    await expect(owner.getByText("Saved.").first()).toBeVisible();
    await owner.reload();
    await expect(owner.getByLabel("Time zone")).toHaveValue("Europe/Amsterdam");
    await expect(owner.getByLabel("Keep changes for")).toHaveValue("6");
  });

  test("the owner chooses how many nightly backups are kept", async () => {
    await owner.goto("/admin/#backups");
    const keep = owner.getByLabel("Nightly backups to keep on this server");
    await expect(keep).toHaveValue("14");
    await keep.fill("many");
    await owner.getByRole("button", { name: "Save the number" }).click();
    await expect(owner.getByText("Enter how many nightly backups to keep, as a number.").first()).toBeVisible();
    await keep.fill("7");
    await owner.getByRole("button", { name: "Save the number" }).click();
    await expect(owner.getByText("From the next backup, 7 nightly backups are kept.").first()).toBeVisible();
    await owner.reload();
    await expect(owner.getByLabel("Nightly backups to keep on this server")).toHaveValue("7");
  });
});

test.describe("allergen display", () => {
  test("the owner turns it on, the list says what was checked and what was not, and the file matches", async () => {
    await owner.goto("/admin/#business");
    await expect(owner.getByRole("heading", { name: "Business options" })).toBeVisible();
    await owner.getByLabel("Allergen display").selectOption({ label: "On: marks on recipe lines, a fold-out list, who checked" });
    await owner.getByRole("button", { name: "Save options" }).click();
    await expect(owner.getByText("Saved.").first()).toBeVisible();

    // The owner may confirm "contains none"; a name nobody checked stays "Not checked".
    const post = (name: string, allergens: object | null) =>
      owner.request.post("/api/kitchen/ingredients", { data: allergens ? { name, allergens } : { name } });
    expect((await post("Rye", { contains: ["gluten"], mayContain: [], diet: [] })).ok()).toBe(true);
    expect((await post("Sugar", { contains: [], mayContain: [], diet: [] })).ok()).toBe(true);
    expect((await post("Pepper", null)).ok()).toBe(true);

    await owner.goto("/#recipes");
    await owner.getByRole("button", { name: "Allergens of ingredients" }).click();
    await expect(owner.getByText("Based on the information that was entered.")).toBeVisible();
    await owner.getByLabel("Find an ingredient").fill("Rye");
    await expect(owner.getByText(/Rye/)).toBeVisible();
    await expect(owner.getByText(/Sugar/)).toHaveCount(0);

    const csv = await owner.request.get("/api/kitchen/reports/allergens?format=csv&sep=semicolon");
    expect(csv.ok()).toBe(true);
    const text = await csv.text();
    expect(text).toContain("Rye;Contains allergens");
    expect(text).toContain("Sugar;Contains none (checked)");
    expect(text).toContain("Pepper;Not checked");
  });
});

test.describe("signing in", () => {
  test("the owner changes the password, and the new one works", async ({ browser }) => {
    await owner.goto("/#account");
    await owner.getByRole("link", { name: "Change password" }).click();
    await owner.getByLabel("Current password", { exact: true }).fill("not my password at all");
    await owner.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await owner.getByLabel("New password again", { exact: true }).fill(NEW_PASSWORD);
    await owner.getByRole("button", { name: "Change password" }).click();
    await expect(owner.getByText("That isn't your current password. Try again.")).toBeVisible();
    await owner.getByLabel("Current password", { exact: true }).fill(OWNER.password);
    await owner.getByRole("button", { name: "Change password" }).click();
    await expect(owner.getByText("Your password is changed.")).toBeVisible();
    OWNER.password = NEW_PASSWORD;
    const again = await signIn(browser, OWNER.email, NEW_PASSWORD);
    await expect(again.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await again.context().close();
  });

  test("two-step sign-in is turned on with an app code, a backup code signs in, and it turns off", async ({ browser }) => {
    await owner.goto("/#account");
    await owner.getByRole("link", { name: "Turn on 2FA" }).click();
    await owner.getByLabel("Your password", { exact: true }).fill(OWNER.password);
    await owner.getByRole("button", { name: "Set up two-step sign-in" }).click();
    await expect(owner.getByRole("img", { name: /QR code/ })).toBeVisible();
    const key = await owner.locator(".fc-code--wrap").innerText();
    await owner.getByLabel("Code from the app").fill("000000" === totp(key) ? "111111" : "000000");
    await owner.getByRole("button", { name: "Turn on two-step sign-in" }).click();
    await expect(owner.getByText(/That code didn't match/)).toBeVisible();
    await owner.getByLabel("Code from the app").fill(totp(key));
    await owner.getByRole("button", { name: "Turn on two-step sign-in" }).click();
    await expect(owner.getByText("Two-step sign-in is on.", { exact: false })).toBeVisible();
    const codes = await owner.locator(".fc-backup-codes li").allInnerTexts();
    expect(codes.length).toBeGreaterThanOrEqual(8);
    await owner.getByRole("button", { name: "I've saved them" }).click();
    await expect(owner.getByText("2FA is off.")).toHaveCount(0);

    const phone = await signIn(browser, OWNER.email, OWNER.password);
    await expect(phone.getByRole("heading", { name: "Enter your code" })).toBeVisible();
    await phone.getByRole("button", { name: "Lost your phone? Use a backup code" }).click();
    await phone.getByLabel("One of your backup codes").fill(codes[0]!);
    await phone.getByRole("button", { name: "Check code" }).click();
    await expect(phone.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await phone.context().close();

    await owner.getByRole("link", { name: "2FA sign-in", exact: true }).click();
    await owner.getByLabel("Your password", { exact: true }).fill(OWNER.password);
    await owner.getByRole("button", { name: "Turn off two-step sign-in" }).click();
    await expect(owner.getByText("Two-step sign-in is off. Signing in now needs only your password.").first()).toBeVisible();
  });
});
