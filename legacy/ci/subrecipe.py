"""Yield % and sub-recipe lines in the recipe editor. Usage: python3 ci/subrecipe.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD"""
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
    api("POST", "/api/v1/ingredients", {"name": "Sr flour", "price": 2, "packSize": 1, "unit": "kg"})
    api("POST", "/api/v1/ingredients", {"name": "Sr butter", "price": 10, "packSize": 1, "unit": "kg"})
    d = api("POST", "/api/v1/recipes", {"name": "Sr dough", "servings": 4, "items": [{"ingredient": "Sr flour", "quantity": 400, "unit": "g"}]}).json()
    pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900)
    pg.click("#new"); pg.wait_for_timeout(300)
    pg.fill("#rn", "Sr pie"); pg.fill("#bs", "2")
    pg.fill('#tb [data-k="n"]', "Sr butter"); pg.fill('#tb [data-k="q"]', "100"); pg.wait_for_timeout(300)
    pg.dispatch_event('#tb [data-k="n"]', "change"); pg.wait_for_timeout(300)
    chk("100 g butter at 10/kg costs 1.00", pg.inner_text("#co0").replace(",", ".").replace("€", "").replace("$", "").strip()[-4:], "1.00")
    pg.fill('#tb [data-k="y"]', "50"); pg.wait_for_timeout(300)
    chk("yield 50% doubles the line cost to 2.00", pg.inner_text("#co0").replace(",", ".").strip()[-4:], "2.00")
    pg.click("#as"); pg.wait_for_timeout(300)
    opts = pg.locator('#tb [data-k="rid"] option').all_inner_texts()
    chk("the picker offers the other recipe but not this one", ("Sr dough" in opts, "Sr pie" in opts), (True, False))
    pg.select_option('#tb [data-k="rid"]', d["id"]); pg.fill('#tb tr:nth-child(2) [data-k="q"]', "2"); pg.wait_for_timeout(400)
    chk("2 of 4 servings of dough (0.80 / 2) = 0.40", pg.inner_text("#co1").replace(",", ".").strip()[-4:], "0.40")
    chk("total is 2.40", pg.inner_text("#t1").replace(",", ".").strip()[-4:], "2.40")
    pg.wait_for_timeout(1500)
    rec = [r for r in api("GET", "/api/v1/recipes").json()["data"] if r["name"] == "Sr pie"]
    chk("saved through the API with yield and sub-recipe", bool(rec), True)
    if rec:
        full = api("GET", "/api/v1/recipes/" + rec[0]["id"]).json()
        chk("lines as saved", (full["items"][0].get("yieldPercent"), full["items"][1].get("recipeId")), (50, d["id"]))
    chk("no page errors", errs, [])
    br.close()
sys.exit(1 if bad else 0)
