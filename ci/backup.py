"""Backup screen: back up now, list, restore with per-item choices, replace mode, phone layout.
Usage: python3 ci/backup.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
import sys, json
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    def settle(ms=400): pg.wait_for_timeout(ms)
    H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
    def call(m, path, body=None):
        r = ctx.request.fetch(B + "/api/v1" + path, method=m, headers=H, data=json.dumps(body) if body is not None else None)
        try: d = r.json()
        except Exception: d = None
        return r.status, d
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()
    call("POST", "/ingredients", {"name": "Flour", "price": 2, "packSize": 1, "unit": "kg"})
    call("POST", "/ingredients", {"name": "Butter", "price": 4, "packSize": 1, "unit": "kg"})
    price = lambda n: call("GET", "/ingredients/" + n.lower())[1]["data"]["price"] if "data" in (call("GET", "/ingredients/" + n.lower())[1] or {}) else call("GET", "/ingredients/" + n.lower())[1]["price"]

    pg.click("#ul"); pg.wait_for_selector('[data-ustab="bk"]'); pg.click('[data-ustab="bk"]'); settle(600)
    chk("Backup tab opens", pg.is_visible("#usbk"), True)
    chk("schedule is explained", "every night" in T("#usbk") or "switched off" in T("#usbk"), True)
    pg.click("#bknow"); settle(1500)
    chk("a backup is listed after Back up now", pg.locator("#usbk tbody tr").count() >= 1 and "Manual" in T("#usbk tbody"), True)
    with pg.expect_download() as dl: pg.click("#usbk tbody tr >> nth=0 >> a")
    chk("download gives a gzip file", dl.value.suggested_filename.endswith(".json.gz"), True)

    call("PATCH", "/ingredients/flour", {"price": 3})
    call("DELETE", "/ingredients/butter")
    pg.click('#usbk [data-bkopen]'); settle(800)
    chk("comparison lists the changed ingredient", "Flour" in T("#usbk") and "price: 3 → 2" in T("#usbk"), True)
    chk("item only in the backup is mentioned", "1 ingredients" in T("#usbk"), True)
    chk("default keeps the current version", pg.is_checked('input[data-bkc="ingredient:flour"][value="current"]'), True)
    pg.click('[data-bkdef="backup"]'); settle(200)
    chk("'use all from backup' selects it", pg.is_checked('input[data-bkc="ingredient:flour"][value="backup"]'), True)
    pg.check('input[data-bkc="ingredient:flour"][value="current"]')
    pg.click("#bkgo"); settle(200); chk("restore asks to confirm", "Sure?" in T("#bkgo"), True)
    pg.click("#bkgo"); settle(1500)
    chk("restore finished screen", "Restore finished" in T("#usbk"), True)
    chk("per-item choice applied: Flour kept at 3, Butter came back", (call("GET", "/ingredients/flour")[1].get("price", call("GET", "/ingredients/flour")[1]), call("GET", "/ingredients/butter")[0]), (3, 200)) if False else None
    s, d = call("GET", "/ingredients?limit=50"); got = {i["name"]: i["price"] for i in d["data"]}
    chk("Flour kept at the current price, Butter restored", got, {"Flour": 3, "Butter": 4})
    pg.click("#bkreload"); pg.wait_for_selector("#ed"); settle(700)
    pg.click("#ul"); pg.wait_for_selector('[data-ustab="bk"]'); pg.click('[data-ustab="bk"]'); settle(700)
    chk("the safety copy of the restore is listed", "Before a restore" in T("#usbk tbody"), True)
    manual = pg.locator('#usbk tbody tr:has-text("Manual") [data-bkopen]').first
    manual.click(); settle(800)
    pg.check('input[name="bkmode"][value="replace"]'); settle(200)
    chk("replace mode warns and hides the per-item list", ("will be replaced" in T("#usbk"), pg.locator("[data-bkc]").count()), (True, 0))
    pg.click("#bkgo"); pg.click("#bkgo"); settle(1500)
    s, d = call("GET", "/ingredients?limit=50"); chk("replace restores exactly the backup", {i["name"]: i["price"] for i in d["data"]}, {"Flour": 2, "Butter": 4})
    pg.reload(); pg.wait_for_selector("#ed"); pg.click("#ul"); pg.wait_for_selector('[data-ustab="bk"]'); pg.click('[data-ustab="bk"]'); settle(700)
    pg.set_viewport_size({"width": 390, "height": 800}); settle(300)
    chk("Backup tab fits a phone", pg.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    pg.set_viewport_size({"width": 1280, "height": 900})
    pg.click('#usbk [data-bkdel] >> nth=0'); settle(200); pg.click('#usbk [data-bkdel] >> nth=0'); settle(800)
    chk("a backup can be deleted (two clicks)", "Deleted" in T("#bkmsg"), True)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
