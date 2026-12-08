"""Cost report in the Data tab: CSV download and the print sheet.
Usage: python3 ci/report.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
import sys
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b")
    pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(500)
    H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
    def post(path, body):
        r = ctx.request.post(B + "/api/v1" + path, headers=H, data=body); return r.status
    chk("seed flour", post("/ingredients", {"name": "Flour", "price": 2, "packSize": 1, "unit": "kg", "allergens": {"contains": ["gluten"], "dietary": ["vegan"]}}), 201)
    chk("seed recipe", post("/recipes", {"name": "Bread", "servings": 4, "items": [{"ingredient": "Flour", "quantity": 500, "unit": "g"}]}), 201)
    pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(500)
    pg.evaluate("showView('dt')"); pg.wait_for_selector("#rp")
    chk("report section is on the Data tab", pg.locator("#rp h3").inner_text(), "Cost report")
    with pg.expect_download() as d:
        pg.click("#rpcsv")
    dl = d.value
    txt = open(dl.path(), encoding="utf-8-sig").read()
    chk("CSV file name", dl.suggested_filename.startswith("recipe-costs-"), True)
    chk("CSV holds the recipe cost", "Bread,4,1,0.25,no,Cereals containing gluten" in txt, True)
    pg.wait_for_timeout(200)
    chk("download message", "Downloaded recipe-costs-" in pg.inner_text("#rpmsg"), True)
    pg.evaluate("window.print=()=>{window.__printed=1}")
    pg.click("#rpprint"); pg.wait_for_timeout(500)
    chk("print sheet was filled and print called", (pg.evaluate("window.__printed===1"), "Bread" in pg.inner_text("#iprint") if pg.locator("#iprint").count() else False), (True, True))
    pg.select_option("#rpof", "menu"); pg.click("#rpcsv"); pg.wait_for_timeout(500)
    chk("switching to menu changes the report", "menu-costs-" in pg.inner_text("#rpmsg"), True)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES: %d" % bad); sys.exit(1 if bad else 0)
