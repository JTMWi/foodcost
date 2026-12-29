import { expect, test, type Page } from "@playwright/test";

// A message under a field must speak of what the person sees: it shares a word with the field's label.
// ("Give the request a title" under a field called "What is it for" does not.) Each form is sent empty; every field
// that turns invalid is read as label + message. Own server and empty database (port 3106 is layout's, so this is 3107).
test.use({ baseURL: "http://localhost:3107", viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: "serial", retries: 0 });

const OWNER = { name: "Fay Forms", email: "fay@example.com", password: "forms walk owner password 1" };

// The forms to send empty. A new form is a line here: where it opens, and the button that sends it.
const FORMS: { name: string; path: string; open: RegExp; send?: RegExp; inNotice?: boolean }[] = [
  { name: "new vendor", path: "/#prices/vendors", open: /^Add a vendor$/ },
  { name: "new dish", path: "/#menu", open: /^Add a dish$/ },
  { name: "new stock location", path: "/#stock", open: /^Add a location$/ },
  { name: "new quote", path: "/admin/#quotes", open: /^New quote$/ },
  { name: "new screen", path: "/admin/#screens", open: /^Add a screen$/ },
  { name: "new menu", path: "/admin/#menus", open: /^Add a menu$/ },
  { name: "new loyalty reward", path: "/admin/#loyalty", open: /^New reward$/, send: /^Add the reward$/, inNotice: true },
];

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length >= 4)
    .map((w) => w.slice(0, 4));

async function faults(page: Page) {
  return page.evaluate(() => {
    const out: { label: string; message: string }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('[aria-invalid="true"]')) {
      const label = el.labels?.[0]?.textContent ?? el.getAttribute("aria-label") ?? "";
      const note = (el.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id))
        .find((n) => n?.classList.contains("fc-field__error"));
      out.push({ label: label.trim(), message: (note?.textContent ?? "").trim() });
    }
    return out;
  });
}

test("every field message speaks of the field's label", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByLabel("Your name").fill(OWNER.name);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.getByLabel("Business name").fill("Forms Bistro");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
  await page.request.put("/api/kitchen/apps", { data: { requests: true, quotes: true, loyalty: true } });

  const flagged: string[] = [];
  const seen: string[] = [];
  for (const form of FORMS) {
    await page.goto(form.path);
    await page
      .getByRole("button", { name: form.open })
      .or(page.getByRole("link", { name: form.open }))
      .first()
      .click({ timeout: 5000 })
      .catch(() => undefined); // some forms are already open
    // The send button is named, or else it is the last submit button on the page.
    const send = form.send ? page.getByRole("button", { name: form.send }).last() : page.locator('button[type="submit"]:visible').last();
    await send.click({ timeout: 5000 }).catch(() => seen.push(`${form.name}: send not found`));
    await page.waitForTimeout(400);
    let found = await faults(page);
    if (!found.length && form.inNotice) {
      // This form says what is wrong in a notice, not under a field: read the notice against every label on the page.
      found = await page.evaluate(() => {
        const labels = [...document.querySelectorAll("label")].map((l) => l.textContent ?? "").join(" ");
        return [...document.querySelectorAll(".fc-notice--error")].map((n) => ({ label: labels, message: (n.textContent ?? "").trim() }));
      });
    }
    if (!found.length) flagged.push(`${form.name}: no field turned invalid, so nothing was checked`);
    seen.push(`${form.name}: ${found.map((f) => `"${f.label.slice(0, 40)}" -> "${f.message}"`).join("; ")}`);
    for (const f of found) {
      if (!f.message) flagged.push(`${form.name}: "${f.label}" is invalid with no message`);
      else if (!words(f.label).some((w) => words(f.message).includes(w)))
        flagged.push(`${form.name}: "${f.label}" has the message "${f.message}"`);
    }
  }
  console.log(seen.join("\n"));
  expect(flagged, "messages that do not speak of their label").toEqual([]);
});
