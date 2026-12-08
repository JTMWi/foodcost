"""Price list as cards on a phone: name, price and two badges; the other fields open on tap.
Usage: python3 ci/phone.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD"""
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
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 390, "height": 800}); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    api = lambda m, u, b=None: ctx.request.fetch(B + u, method=m, headers=H, data=json.dumps(b) if b is not None else None)
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(800)
    api("POST", "/api/v1/ingredients", {"name": "Ph salt", "price": 1, "packSize": 1, "unit": "kg", "vendor": "Ph vendor", "category": "Ph cat"})
    api("POST", "/api/v1/ingredients", {"name": "Ph pepper", "price": 1, "packSize": 1, "unit": "kg"})
    pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900)
    pg.locator("nav button#pl, #pl").first.click(); pg.wait_for_timeout(500)
    chk("the bottom bar uses short labels", [pg.locator("nav button#pl span:visible").inner_text(), pg.locator("nav button#il span:visible").inner_text()], ["Prices", "Stock"])
    chk("the Add or import form is folded away once there are ingredients", [pg.evaluate("document.querySelector('.pbadd').open"), pg.locator("#pn").is_visible()], [False, False])
    pg.click(".pbadd > summary"); pg.wait_for_timeout(200)
    chk("tapping its title opens it", pg.locator("#pn").is_visible(), True)
    pg.click(".pbadd > summary"); pg.wait_for_timeout(200)
    chk("the converter is not on the price list", pg.locator(".conv").is_visible(), False)
    row = pg.locator('#pb tbody tr:has(input[data-pk="ph salt"][data-pf="n"])')
    chk("the name and the price are visible", [row.locator('input[data-pf="n"]').is_visible(), row.locator('input[data-pf="price"]').is_visible()], [True, True])
    chk("vendor and category are folded away", [row.locator('input[data-pf="vendor"]').is_visible(), row.locator('input[data-pf="cat"]').is_visible()], [False, False])
    chk("two badges", row.locator(".pbg").all_inner_texts(), ["Priced", "No nutrition"])
    row2 = pg.locator('#pb tbody tr:has(input[data-pk="ph pepper"][data-pf="n"])')
    row2.locator('input[data-pf="price"]').fill(""); pg.wait_for_timeout(300)
    chk("a line without a price says so", row2.locator(".pbg").first.inner_text(), "No price")
    row.locator("[data-pbx]").click(); pg.wait_for_timeout(200)
    chk("tapping Details opens the other fields", [row.locator('input[data-pf="vendor"]').is_visible(), row.locator('input[data-pf="vendor"]').input_value()], [True, "Ph vendor"])
    chk("the button says Hide details and is expanded", [row.locator("[data-pbx]").inner_text(), row.locator("[data-pbx]").get_attribute("aria-expanded")], ["Hide details", "true"])
    row.locator("[data-pbx]").click(); pg.wait_for_timeout(200)
    chk("tapping again folds them", row.locator('input[data-pf="vendor"]').is_visible(), False)
    row2.locator('input[data-pf="price"]').fill("3"); pg.wait_for_timeout(300)
    chk("typing a price turns the badge to Priced", row2.locator(".pbg").first.inner_text(), "Priced")
    w = pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    chk("no sideways scrolling", w, True)
    pg.set_viewport_size({"width": 1280, "height": 900}); pg.wait_for_timeout(300)
    chk("on a desktop the table is unchanged: vendor visible, no badges", [row.locator('input[data-pf="vendor"]').is_visible(), row.locator(".pbg").first.is_visible()], [True, False])
    chk("no page errors", errs, [])
    br.close()
sys.exit(1 if bad else 0)
