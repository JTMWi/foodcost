"""Price history popup, Price changes view, alert badge and markers, cost trend, cook view.
Usage: python3 ci/pricehist.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
import sys, json
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    settle = lambda ms=400: pg.wait_for_timeout(ms)
    def call(m, path, body=None):
        r = ctx.request.fetch(B + path, method=m, headers=H, data=json.dumps(body) if body is not None else None)
        try: d = r.json()
        except Exception: d = None
        return r.status, d
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()
    call("POST", "/api/v1/ingredients", {"name": "Ph flour", "price": 2, "packSize": 1, "unit": "kg"})
    call("POST", "/api/v1/ingredients", {"name": "Ph butter", "price": 4, "packSize": 1, "unit": "kg"})
    call("PATCH", "/api/v1/ingredients/ph%20butter", {"price": 5})
    st, rc = call("POST", "/api/v1/recipes", {"name": "Ph bread", "servings": 4, "items": [{"ingredient": "Ph flour", "quantity": 500, "unit": "g"}, {"ingredient": "Ph butter", "quantity": 100, "unit": "g"}], "steps": [{"text": "Bake."}]})
    call("POST", "/api/v1/menu-items", {"name": "Ph toast", "components": [{"type": "recipe", "recipeId": rc["id"], "quantity": 1}], "netPrice": 5})
    pg.reload(); pg.wait_for_selector("#ed"); settle(1500)
    chk("badge on the Price list tab counts the rise (other suites may add more)", T("#plb").isdigit() and int(T("#plb")) >= 1, True)
    chk("the recipe is marked", pg.locator('#list .rr:has-text("Ph bread") .phflag').count(), 1)
    pg.click("#ml"); settle(500)
    mk = '#mn [data-mid]:has-text("Ph toast") .phflag'
    for _ in range(10):
        if pg.locator(mk).count(): break
        settle(500)
    chk("the menu item is marked", pg.locator(mk).count(), 1)
    pg.click("#pl"); settle(600)
    pg.fill("#pb input[type=search], #pb #pq", "ph butter") if False else None
    btn = pg.locator('#pb button.phb[data-phk="ph butter"]'); chk("price list rows have a history button", btn.count(), 1)
    btn.click(); pg.wait_for_selector("#phpop svg"); settle(300)
    chk("the popup shows a chart and both prices", pg.locator("#phpop svg").count() == 1 and "5 per 1 kg" in T("#phpop") and "4 per 1 kg" in T("#phpop"), True)
    pg.keyboard.press("Escape"); settle(200); chk("Escape closes it", pg.locator("#phpop").count(), 0)
    pg.click("#phopen"); pg.wait_for_selector("#phc table"); settle(300)
    chk("Price changes lists the rise with its percentage", "Ph butter" in T("#phc") and "+25%" in T("#phc"), True)
    pg.fill("#phmin", "30"); pg.keyboard.press("Tab"); settle(900)
    chk("the 'rose by at least' filter hides it", "Ph butter" not in T("#phc"), True)
    pg.fill("#phmin", ""); pg.keyboard.press("Tab"); settle(900)
    pg.select_option("#phdays", "90"); settle(800); chk("90 days still shows it", "+25%" in T("#phc"), True)
    pg.fill("#phth", "30"); pg.click("#phthsave"); settle(1200)
    chk("raising the alert level removes the badge and marks", pg.locator('#list .rr:has-text("Ph bread") .phflag').count() == 0, True)
    pg.click("#phopen"); settle(200); chk("the panel can be closed", pg.is_hidden("#phc"), True)
    # cost trend
    pg.click("#rl"); settle(300); pg.click('#list .rr:has-text("Ph bread")'); settle(500)
    chk("a recipe has a collapsed cost trend", pg.locator("#ed details.phtr").count() == 1 and pg.get_attribute("#ed details.phtr", "open") is None, True)
    pg.click("#ed details.phtr summary"); pg.wait_for_selector("#ed details.phtr svg", timeout=5000); settle(200)
    chk("opening it draws the chart and names the biggest mover", "Ph butter" in T("#ed details.phtr") and pg.locator("#ed details.phtr svg").count() == 1, True)
    # phone
    pg.click("#pl"); settle(500); pg.locator('#pb button.phb[data-phk="ph butter"]').click(); pg.wait_for_selector("#phpop svg")
    pg.set_viewport_size({"width": 390, "height": 800}); settle(300)
    chk("the popup fits a phone", pg.evaluate("(()=>{const b=document.querySelector('.phbox').getBoundingClientRect();return b.left>=0&&b.right<=window.innerWidth})()"), True)
    pg.keyboard.press("Escape")
    # cook: nothing
    call("POST", "/api/users", {"username": "cora", "name": "Cora", "role": "cook", "password": "cookpass12"})
    c2 = br.new_context(viewport={"width": 1280, "height": 900}); cp = c2.new_page()
    cp.goto(B + "/login"); cp.fill("#u", "cora"); cp.fill("#p", "cookpass12"); cp.click("#b"); cp.wait_for_url(B + "/"); cp.wait_for_selector("#ed"); cp.wait_for_timeout(1500)
    chk("a cook sees no badge, no markers and no trend", cp.locator("#plb, .phflag, .phtr").count(), 0)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
