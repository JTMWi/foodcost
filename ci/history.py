"""History tab: list, filters, undo with confirmation, reload, roles, phone layout.
Usage: python3 ci/history.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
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
    def call(m, path, body=None, c=None):
        r = (c or ctx).request.fetch(B + path, method=m, headers=H, data=json.dumps(body) if body is not None else None)
        try: d = r.json()
        except Exception: d = None
        return r.status, d
    def login(c, u, pw):
        pgx = c.new_page(); pgx.goto(B + "/login"); pgx.fill("#u", u); pgx.fill("#p", pw); pgx.click("#b"); pgx.wait_for_url(B + "/"); pgx.wait_for_selector("#ed"); return pgx
    login_pg = pg; pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()
    call("POST", "/api/v1/ingredients", {"name": "Hist flour", "price": 2, "packSize": 1, "unit": "kg"})
    call("POST", "/api/v1/ingredients", {"name": "Hist butter", "price": 4, "packSize": 1, "unit": "kg"})
    call("PATCH", "/api/v1/ingredients/hist%20butter", {"price": 5})
    call("PATCH", "/api/v1/ingredients/hist%20butter", {"price": 6})

    chk("History tab is visible to an admin", pg.is_visible("#hl"), True)
    pg.click("#hl"); pg.wait_for_selector(".hsrow"); settle(300)
    chk("the history lists the changes, newest first", "price 5 → 6" in T(".hsrow >> nth=0"), True)
    chk("the tab is highlighted", "on" in (pg.get_attribute("#hl", "class") or ""), True)
    pg.click("#hl"); settle(200); chk("clicking the active tab does nothing", pg.is_visible(".hsrow >> nth=0"), True)
    pg.fill("#hsq", "hist flour"); settle(900)
    chk("search narrows the list", pg.locator(".hsrow").count() >= 1 and "Hist flour" in T("#hs") and "Hist butter" not in T("#hs"), True)
    pg.fill("#hsq", ""); settle(900)
    pg.select_option("#hstype", "delete"); settle(600)
    chk("type filter (deletions) shows only deletions", "Nothing found" in T("#hs") or ("Deleted" in T(".hsrow >> nth=0") and "price 5 → 6" not in T("#hs")), True)
    pg.select_option("#hstype", ""); settle(600)
    # undo the newest one
    pg.click('.hsrow >> nth=0 >> [data-hsundo]'); settle(200)
    chk("undo asks to confirm", "Sure? Undo" in T(".hsrow >> nth=0"), True)
    # an older change of the same item is blocked
    n = pg.locator(".hsrow").count()
    pg.click('.hsrow >> nth=1 >> [data-hsundo]'); settle(200); pg.click('.hsrow >> nth=1 >> [data-hsundo]'); settle(900)
    chk("undo of an older change is refused with a reason", "changed again" in T("#hsmsg"), True)
    pg.click('.hsrow >> nth=0 >> [data-hsundo]'); settle(200)
    pg.click('.hsrow >> nth=0 >> [data-hsundo]')
    pg.wait_for_selector(".hsrow", timeout=8000); settle(1500)
    chk("after the undo the page reloads on the History tab", pg.is_visible("#hs") and "on" in (pg.get_attribute("#hl", "class") or ""), True)
    chk("the undone change is marked", "Undone" in T("#hs"), True)
    chk("the price is back", call("GET", "/api/v1/ingredients/hist%20butter")[1]["price"], 5)
    chk("the page itself shows the restored price", pg.evaluate("(()=>String(book['hist butter'].price))()"), "5")
    pg.click("#hs .hsrow >> nth=0 >> .badge") if False else None

    # settings (admin)
    pg.click("#hs summary"); pg.fill("#hsdays", "90"); pg.check("#hscooks"); pg.click("#hssave"); settle(800)
    chk("history settings are saved", "Saved" in T("#hsmsg") and call("GET", "/api/history/settings")[1] == {"days": 90, "cooks": True}, True)
    # roles
    call("POST", "/api/users", {"username": "mia", "name": "Mia", "role": "manager", "password": "managerpass1"})
    call("POST", "/api/users", {"username": "cora", "name": "Cora", "role": "cook", "password": "cookpass12"})
    ctx2 = br.new_context(viewport={"width": 1280, "height": 900}); mp = login(ctx2, "mia", "managerpass1")
    chk("a manager sees the History tab", mp.is_visible("#hl"), True)
    mp.click("#hl"); mp.wait_for_selector(".hsrow"); chk("and its list, but no settings", mp.locator("#hs details").count() == 0, True)
    ctx3 = br.new_context(viewport={"width": 1280, "height": 900}); cp = login(ctx3, "cora", "cookpass12")
    chk("a cook does not see the History tab", cp.is_visible("#hl"), False)
    # the cook edits a recipe, then finds it in Account
    st, d = call("POST", "/api/v1/recipes", {"name": "Cook soup", "servings": 2, "items": [{"ingredient": "Hist flour", "quantity": 100, "unit": "g"}], "steps": [{"text": "Boil."}]})
    rid = d["id"]
    st, docs = call("GET", "/api/docs", None, ctx3); rec = [x for x in docs if x["id"] == rid][0]["data"]; rec["servings"] = 7
    call("PUT", "/api/docs/" + rid, rec, ctx3)
    cp.click("#ul"); cp.wait_for_selector("#hsmine", timeout=5000)
    chk("a cook finds a collapsed list of their own edits", cp.get_attribute("#hsmine", "open") is None and "(1)" in cp.inner_text("#hsmine summary"), True)
    cp.click("#hsmine summary"); chk("it opens on click", "servings" in cp.inner_text("#hsmine"), True)
    # phone
    pg.set_viewport_size({"width": 390, "height": 800}); settle(400)
    chk("History fits a phone", pg.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    chk("the History button is in the bottom bar", pg.is_visible("#hl"), True)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
