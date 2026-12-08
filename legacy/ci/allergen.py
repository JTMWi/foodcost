"""Allergens in the browser: price list editor, recipe and menu panels, allergen sheet, phone layout.
Usage: python3 ci/allergen.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD"""
import sys, json
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want; bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    api = lambda m, u, b=None: ctx.request.fetch(B + u, method=m, headers=H, data=json.dumps(b) if b is not None else None)
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(800)
    for n in ("Al flour", "Al milk", "Al salt"):
        api("POST", "/api/v1/ingredients", {"name": n, "price": 2, "packSize": 1, "unit": "kg"})
    r = api("POST", "/api/v1/recipes", {"name": "Al bread", "servings": 4, "items": [{"ingredient": "Al flour", "quantity": 500, "unit": "g"}, {"ingredient": "Al salt", "quantity": 10, "unit": "g"}]}).json()
    api("POST", "/api/v1/menu-items", {"name": "Al plate", "price": 9, "components": [{"type": "recipe", "recipeId": r["id"], "quantity": 1}, {"type": "ingredient", "ingredient": "Al milk", "quantity": 100, "unit": "ml"}]})
    pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900); pg.click("#pl"); pg.wait_for_timeout(500)
    row = lambda n: pg.locator('#pb tbody tr:has(input[data-pk="%s"][data-pf="n"])' % n)
    chk("an unreviewed ingredient offers Add allergens", row("al flour").locator("[data-ak]").inner_text(), "Add allergens")
    row("al flour").locator("[data-ak]").click(); pg.wait_for_timeout(200)
    chk("the editor lists the 14 allergens", pg.locator("#ap select[data-alf]").count(), 14)
    pg.select_option('#ap select[data-alf="gluten"]', "c"); pg.check('#ap input[data-aldt="vegan"]'); pg.wait_for_timeout(100)
    chk("vegan ticks vegetarian too", pg.locator('#ap input[data-aldt="vegetarian"]').is_checked(), True)
    pg.click("#alsave"); pg.wait_for_timeout(1500)
    chk("saved: the button shows the allergen", row("al flour").locator("[data-ak]").inner_text(), "Cereals containing g…")
    f = api("GET", "/api/v1/ingredients/al%20flour").json()
    chk("the API has it", f["allergens"], {"contains": ["gluten"], "mayContain": [], "dietary": ["vegetarian", "vegan"]})
    row("al milk").locator("[data-ak]").click(); pg.wait_for_timeout(200)
    pg.select_option('#ap select[data-alf="milk"]', "c"); pg.select_option('#ap select[data-alf="nuts"]', "m"); pg.check('#ap input[data-aldt="vegetarian"]'); pg.click("#alsave"); pg.wait_for_timeout(1500)
    row("al salt").locator("[data-ak]").click(); pg.wait_for_timeout(200); pg.check('#ap input[data-aldt="vegan"]'); pg.click("#alsave"); pg.wait_for_timeout(1500)
    chk("saving with nothing ticked records reviewed, no allergens", api("GET", "/api/v1/ingredients/al%20salt").json()["allergens"]["contains"], [])
    # recipe panel
    pg.click("#rl"); pg.wait_for_timeout(300)
    pg.locator("#list button", has_text="Al bread").click(); pg.wait_for_timeout(500)
    txt = pg.inner_text("#alr")
    chk("recipe panel: contains gluten, vegan", ("Cereals containing gluten" in txt, "Vegan" in txt, "Not reviewed" in txt), (True, True, False))
    # menu panel
    pg.click("#ml"); pg.wait_for_timeout(500)
    pg.locator("#mn button", has_text="Al plate").first.click(); pg.wait_for_timeout(500)
    txt = pg.inner_text("#mal")
    chk("menu panel: gluten and milk, may contain nuts, vegetarian", ("Cereals containing gluten" in txt, "Milk" in txt, "Tree nuts" in txt, "Vegetarian" in txt, "Vegan" in txt), (True, True, True, True, False))
    # sheet
    pg.click("#alsheetb"); pg.wait_for_timeout(400)
    chk("sheet lists the dish with symbols", (pg.locator(".alt tbody tr", has_text="Al plate").count(), pg.locator(".alt tbody tr", has_text="Al plate").locator("td", has_text="●").count()), (1, 2))
    pg.click("#mn details summary"); pg.check('input[data-alfree="eggs"]'); pg.wait_for_timeout(300)
    chk("free from eggs keeps the plate", pg.locator(".alt tbody tr", has_text="Al plate").count(), 1)
    pg.check('input[data-alfree="milk"]'); pg.wait_for_timeout(300)
    chk("free from milk drops the plate", pg.locator(".alt tbody tr", has_text="Al plate").count(), 0)
    pg.select_option("#alof", "recipes"); pg.wait_for_timeout(300)
    chk("recipes: the bread is free from eggs and milk", pg.locator(".alt tbody tr", has_text="Al bread").count(), 1)
    pg.select_option("#aldiet", "vegan"); pg.wait_for_timeout(300)
    chk("and vegan", pg.locator(".alt tbody tr", has_text="Al bread").count(), 1)
    # an unreviewed ingredient makes a recipe unsafe to call free
    api("POST", "/api/v1/ingredients", {"name": "Al mystery", "price": 1, "packSize": 1, "unit": "kg"})
    api("POST", "/api/v1/recipes", {"name": "Al riddle", "servings": 1, "items": [{"ingredient": "Al mystery", "quantity": 5, "unit": "g"}]})
    pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900); pg.click("#ml"); pg.wait_for_timeout(300); pg.click("#alsheetb"); pg.wait_for_timeout(300)
    pg.select_option("#alof", "recipes"); pg.click("#mn details summary"); pg.check('input[data-alfree="eggs"]'); pg.wait_for_timeout(300)
    chk("a recipe with an unreviewed ingredient is held back, with a note", (pg.locator(".alt tbody tr", has_text="Al riddle").count(), "no allergen information" in pg.inner_text("#mn")), (0, True))
    pg.uncheck('input[data-alfree="eggs"]'); pg.wait_for_timeout(300)
    chk("unfiltered it shows ? for unreviewed", pg.locator(".alt tbody tr", has_text="Al riddle").locator("td", has_text="?").count() > 0, True)
    pg.click("#alback"); pg.wait_for_timeout(400)
    chk("back to menu items", pg.locator("#alsheetb").count(), 1)
    # phone
    pg.set_viewport_size({"width": 390, "height": 800}); pg.click("#alsheetb"); pg.wait_for_timeout(400)
    chk("on a phone the table gives way to cards, no sideways scroll", (pg.locator(".alwrap").first.is_visible(), pg.locator(".alcard").first.is_visible(), pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")), (False, True, True))
    chk("no page errors", errs, [])
    br.close()
sys.exit(1 if bad else 0)
