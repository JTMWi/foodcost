"""Edit-conflict banner: two browser sessions open the same price list; the second save is refused and nothing is overwritten.
Usage: python3 ci/conflict.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (own names; a used database is fine)"""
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
    br = p.chromium.launch()
    def session():
        ctx = br.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
        pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900)
        return ctx, pg
    c1, a = session(); c2, b = session()
    c1.request.fetch(B + "/api/v1/ingredients", method="POST", headers=H, data=json.dumps({"name": "Cf salt", "price": 1, "packSize": 1, "unit": "kg"}))
    a.reload(); a.wait_for_selector("#ed"); a.wait_for_timeout(900); b.reload(); b.wait_for_selector("#ed"); b.wait_for_timeout(900)
    for pg in (a, b): pg.click("#pl"); pg.wait_for_timeout(500)
    row = lambda pg: pg.locator('tr:has(input[value="Cf salt"]) input[data-pf="price"]')
    chk("both sessions list the ingredient", [row(a).count(), row(b).count()], [1, 1])
    # A changes the price and it saves
    pi = row(a)
    pi.fill("2"); pi.press("Tab"); a.wait_for_timeout(1500)
    chk("session A saved", a.inner_text("#st").strip().startswith("Saved"), True)
    # B (opened earlier) changes the same list
    pj = row(b)
    pj.fill("3"); pj.press("Tab"); b.wait_for_timeout(1500)
    chk("session B sees the conflict banner", b.locator("#cfb").count(), 1)
    chk("the banner names the price list and offers both ways out", [("price list" in b.inner_text("#cfb")), b.locator("#cfr").count(), b.locator("#cfk").count()], [True, 1, 1])
    chk("the status line says not saved", "Conflict" in b.inner_text("#st"), True)
    st = c1.request.fetch(B + "/api/v1/ingredients/cf%20salt", headers=H).json()
    chk("A's price is still the stored one", st["price"], 2)
    # B keeps their version on purpose
    b.click("#cfk"); b.wait_for_timeout(1500)
    st = c1.request.fetch(B + "/api/v1/ingredients/cf%20salt", headers=H).json()
    chk("after 'keep my version' B's price is stored", st["price"], 3)
    chk("the banner is gone", b.locator("#cfb").count(), 0)
    # A is now stale: reload option brings the latest version
    pi.fill("4"); pi.press("Tab"); a.wait_for_timeout(1500)
    chk("A is refused in turn", a.locator("#cfb").count(), 1)
    a.click("#cfr"); a.wait_for_selector("#ed"); a.wait_for_timeout(900); a.click("#pl"); a.wait_for_timeout(500)
    chk("reloading shows the stored price", c1.request.fetch(B + "/api/v1/ingredients/cf%20salt", headers=H).json()["price"], 3)
    # different ingredients: both sessions save, nobody is refused
    for n in ("Cf pepper", "Cf oil"):
        c1.request.fetch(B + "/api/v1/ingredients", method="POST", headers=H, data=json.dumps({"name": n, "price": 1, "packSize": 1, "unit": "kg"}))
    for pg in (a, b): pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(900); pg.click("#pl"); pg.wait_for_timeout(500)
    rw = lambda pg, n: pg.locator('tr:has(input[value="%s"]) input[data-pf="price"]' % n)
    rw(a, "Cf pepper").fill("7"); rw(a, "Cf pepper").press("Tab"); a.wait_for_timeout(1500)
    rw(b, "Cf oil").fill("8"); rw(b, "Cf oil").press("Tab"); b.wait_for_timeout(1500)
    chk("two people saving different ingredients: no banner for either", [a.locator("#cfb").count(), b.locator("#cfb").count()], [0, 0])
    chk("both prices are stored", [c1.request.fetch(B + "/api/v1/ingredients/cf%20pepper", headers=H).json()["price"], c1.request.fetch(B + "/api/v1/ingredients/cf%20oil", headers=H).json()["price"]], [7, 8])
    chk("session B said Saved", b.inner_text("#st").strip().startswith("Saved"), True)
    # A's next save brings B's price into A's page
    rw(a, "Cf pepper").fill("7.5"); rw(a, "Cf pepper").press("Tab"); a.wait_for_timeout(1500)
    chk("after A's next save A's data holds B's oil price", a.evaluate("book['cf oil'].price"), "8")
    chk("and nothing was lost", [c1.request.fetch(B + "/api/v1/ingredients/cf%20oil", headers=H).json()["price"], c1.request.fetch(B + "/api/v1/ingredients/cf%20pepper", headers=H).json()["price"]], [8, 7.5])
print("FAILURES:", bad); sys.exit(1 if bad else 0)
