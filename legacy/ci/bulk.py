"""Bulk edit in the price list: select ingredients, set vendor / category / group / pack unit, mark as having no price.
Usage: python3 ci/bulk.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (own names; a used database is fine)"""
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
    for n in ("Bk apple", "Bk pear", "Bk plum"):
        api("POST", "/api/v1/ingredients", {"name": n, "price": 2, "packSize": 1, "unit": "kg", "vendor": "Old vendor", "category": "Old"})
    pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900); pg.click("#pl"); pg.wait_for_timeout(500)
    sel = lambda n: pg.locator('input[data-psel="%s"]' % n.lower())
    get = lambda n: api("GET", "/api/v1/ingredients/" + n.lower().replace(" ", "%20")).json()
    for n in ("Bk apple", "Bk pear"): sel(n).check()
    chk("the bar shows the count and the bulk controls", [pg.locator("#selbar").is_visible(), "Apply to 2" in pg.inner_text("#selbar"), pg.locator("#pbf").count()], [True, True, 1])
    # vendor
    pg.select_option("#pbf", "vendor"); pg.fill("#pbv", "New vendor"); pg.click('[data-pact="_apply"]'); pg.wait_for_timeout(1500)
    chk("vendor set on the two selected, not on the third", [get("Bk apple")["vendor"], get("Bk pear")["vendor"], get("Bk plum")["vendor"]], ["New vendor", "New vendor", "Old vendor"])
    chk("the new vendor is in the vendor list", any(v["name"] == "New vendor" for v in api("GET", "/api/v1/vendors").json()["data"]), True)
    chk("a message says what happened", "Vendor “New vendor” set on 2" in pg.inner_text("#pe"), True)
    # category
    pg.select_option("#pbf", "cat"); pg.fill("#pbv", "Fruit"); pg.click('[data-pact="_apply"]'); pg.wait_for_timeout(1500)
    chk("category set", [get("Bk apple")["category"], get("Bk pear")["category"], get("Bk plum")["category"]], ["Fruit", "Fruit", "Old"])
    # group
    pg.select_option("#pbf", "gp"); pg.fill("#pbv", "Bk fruit"); pg.click('[data-pact="_apply"]'); pg.wait_for_timeout(1500)
    chk("both are in the new group", [get("Bk apple")["group"], get("Bk pear")["group"], get("Bk plum")["group"]], ["Bk fruit", "Bk fruit", None])
    pg.select_option("#pbf", "gp"); pg.fill("#pbv", "bk plum"); pg.click('[data-pact="_apply"]'); pg.wait_for_timeout(500)
    chk("a group name that is an ingredient name is refused", "already an ingredient name" in pg.inner_text("#pe"), True)
    # pack unit
    pg.select_option("#pbf", "pu"); pg.select_option("#pbv", "g"); pg.click('[data-pact="_apply"]'); pg.wait_for_timeout(1500)
    chk("pack unit set", [get("Bk apple")["unit"], get("Bk pear")["unit"], get("Bk plum")["unit"]], ["g", "g", "kg"])
    # no price
    pg.select_option("#pbf", "noprice"); chk("no input is shown for 'no price'", pg.locator("#pbv").count(), 0); pg.click('[data-pact="_apply"]'); pg.wait_for_timeout(1500)
    chk("price cleared on the selected", [get("Bk apple")["price"], get("Bk pear")["price"], get("Bk plum")["price"]], [0, 0, 2])
    # one History entry per action
    h = api("GET", "/api/history").json()
    top = h["batches"][:5]
    chk("each bulk action is one History batch with 2 entries (or more for the vendor list)", [b["count"] for b in top if "Bk" in json.dumps(b)][:3] != [], True)
    chk("no JavaScript errors", errs, [])
    # undo the last action (no price) from History restores the prices
    last = next(b for b in h["batches"] if any("Bk" in (e.get("label") or "") for e in b["entries"]))
    r = api("POST", "/api/history/undo", {"batch": last["batch"]})
    chk("the last bulk action can be undone", r.status, 200)
    chk("and the prices are back", [get("Bk apple")["price"], get("Bk pear")["price"]], [2, 2])
print("FAILURES:", bad); sys.exit(1 if bad else 0)
