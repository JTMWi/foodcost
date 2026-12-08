"""Invoice import screen: upload, review, effect preview, update, colours, phone, roles.
Usage: python3 ci/invoice.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (own names, so a used database is fine)"""
import sys, json, tempfile, os
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
tmp = tempfile.mkdtemp()
def csv(name, rows):
    p = os.path.join(tmp, name)
    open(p, "w").write("Article;Description;Qty;Unit price;Total\n" + "\n".join(rows) + "\n")
    return p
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
    def color(sel):
        return pg.evaluate("s=>getComputedStyle(document.querySelector(s)).color", sel)
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()
    call("POST", "/api/v1/ingredients", {"name": "Nv flour", "price": 30, "packSize": 25, "unit": "kg", "sku": "NVF-25"})
    call("POST", "/api/v1/ingredients", {"name": "Nv butter", "price": 4.2, "packSize": 1, "unit": "kg"})
    st, rc = call("POST", "/api/v1/recipes", {"name": "Nv bread", "servings": 4, "items": [{"ingredient": "Nv flour", "quantity": 500, "unit": "g"}, {"ingredient": "Nv butter", "quantity": 100, "unit": "g"}], "steps": [{"text": "Bake."}]})
    call("POST", "/api/v1/menu-items", {"name": "Nv toast", "components": [{"type": "recipe", "recipeId": rc["id"], "quantity": 1}], "netPrice": 5})
    pg.reload(); pg.wait_for_selector("#ed"); settle(1200)
    pg.click("#pl"); settle(500)
    chk("the Price list has an Import invoice button", pg.locator("#nvopen").count(), 1)
    pg.click("#nvopen"); pg.wait_for_selector("#nvfile")
    chk("the panel opens with the three readers", pg.locator('#nvp input[name="nvr"]').count(), 3)
    chk("Tesseract and the AI reader can't be picked until set up", [pg.locator('#nvp input[name="nvr"][value="%s"]' % v).is_disabled() for v in ("tesseract", "ai")], [True, True])
    chk("an admin sees the reader settings", pg.locator("#nvset").count(), 1)

    # 1. prices go up: flour 30 -> 34.50 per 25 kg, butter 4.20/kg -> 1.89 per 250 g (7.56/kg)
    f1 = csv("up.csv", ["NVF-25;Plain flour 25 kg;2;34.50;69.00", "NVB;Nv butter unsalted 250 g;10;1,89;18,90", "XYZ1;Unknown thing 1 kg;1;5;5"])
    pg.set_input_files("#nvfile", f1)
    chk("a CSV file picks the built-in reader", pg.evaluate("document.querySelector('#nvp input[name=nvr]:checked').value"), "builtin")
    pg.fill("#nvvendor", "Nv Metro"); pg.click('[data-nvx="read"]'); pg.wait_for_selector("tr[data-nvr]")
    chk("three lines are listed", pg.locator("tr[data-nvr]").count(), 3)
    chk("the flour matched by article number, butter by name", [pg.input_value('tr[data-nvr="0"] input[data-nvf="name"]'), pg.input_value('tr[data-nvr="1"] input[data-nvf="name"]')], ["Nv flour", "Nv butter"])
    chk("matched lines are ticked, the unknown one is not", [pg.is_checked('tr[data-nvr="%d"] input[data-nvf="inc"]' % i) for i in range(3)], [True, True, False])
    chk("pack sizes were read from the descriptions", [pg.input_value('tr[data-nvr="0"] input[data-nvf="pq"]'), pg.input_value('tr[data-nvr="1"] input[data-nvf="pq"]')], ["25", "250"])
    chk("the price list comparison shows a rise in red", "+15%" in T('tr[data-nvr="0"] [data-nvd]') and "+80%" in T('tr[data-nvr="1"] [data-nvd]'), True)
    red = pg.evaluate("getComputedStyle(document.querySelector('tr[data-nvr=\"0\"] [data-nvd] .nvbad')).color")
    chk("that colour is the theme's bad colour", red, pg.evaluate("(()=>{const e=document.createElement('i');e.style.color='var(--bad)';document.body.appendChild(e);const c=getComputedStyle(e).color;e.remove();return c})()"))
    pg.fill('tr[data-nvr="0"] input[data-nvf="price"]', "36"); settle(200)
    chk("editing a price updates the comparison", "+20%" in T('tr[data-nvr="0"] [data-nvd]'), True)
    pg.fill('tr[data-nvr="0"] input[data-nvf="price"]', "34.5"); settle(200)
    chk("the update button counts the ticked lines", T('[data-nvx="apply"]'), "Update 2 prices")
    pg.click('[data-nvx="dry"]'); pg.wait_for_selector("#nvp h4:has-text('Effect')")
    chk("the preview shows the effect and changes nothing", "Nv bread" in T("#nvp") and call("GET", "/api/v1/ingredients/nv%20flour")[1]["price"] == 30, True)
    pg.click('[data-nvx="apply"]'); pg.wait_for_selector(".nvban")
    banner = T(".nvban")
    chk("the notification says what was updated", "2 prices updated" in banner and "1 recipe" in banner and "1 menu item" in banner, True)
    chk("ingredients with new prices are listed", "Nv flour" in T("#nvp") and "Nv butter" in T("#nvp"), True)
    rrow = pg.locator("#nvp tr:has-text('Nv bread')")
    chk("recipe: cost per serving 0.255 -> 0.362 and higher cost is red", "0.255" in rrow.inner_text() and "0.362" in rrow.inner_text() and rrow.locator(".nvbad").count() >= 1 and rrow.locator(".nvgood").count() == 0, True)
    mrow = pg.locator("#nvp tr:has-text('Nv toast')")
    mt = mrow.inner_text()
    chk("menu item: cost 0.255 -> 0.362, margin 4.745 -> 4.639 (94.9% -> 92.8%)", all(x in mt for x in ("0.255", "0.362", "4.745", "4.639", "94.9%", "92.8%")), True)
    chk("a higher cost and a lower margin are both red", mrow.locator(".nvbad").count() >= 3 and mrow.locator(".nvgood").count() == 0, True)
    chk("the page's own price list was refreshed", pg.evaluate("book['nv flour'].price"), "34.5")
    chk("the price is really saved on the server", call("GET", "/api/v1/ingredients/nv%20flour")[1]["price"], 34.5)

    # 2. prices go down: flour back to 30 per 25 kg -> lower cost green, higher margin green
    pg.click('[data-nvx="again"]'); pg.wait_for_selector("#nvfile")
    f2 = csv("down.csv", ["NVF-25;Plain flour 25 kg;1;30.00;30.00"])
    pg.set_input_files("#nvfile", f2); pg.click('[data-nvx="read"]'); pg.wait_for_selector("tr[data-nvr]")
    chk("the second import compares with the new price and shows a fall in green", "−13%" in T('tr[data-nvr="0"] [data-nvd]') and pg.locator('tr[data-nvr="0"] [data-nvd] .nvgood').count() == 1, True)
    pg.click('[data-nvx="apply"]'); pg.wait_for_selector(".nvban")
    rrow = pg.locator("#nvp tr:has-text('Nv bread')"); mrow = pg.locator("#nvp tr:has-text('Nv toast')")
    chk("lower cost per serving is green", rrow.locator(".nvgood").count() >= 1 and rrow.locator(".nvbad").count() == 0, True)
    chk("lower menu cost and a higher margin are green", mrow.locator(".nvgood").count() >= 3 and mrow.locator(".nvbad").count() == 0, True)
    g = pg.evaluate("getComputedStyle(document.querySelector('#nvp .nvgood')).color"); r = pg.evaluate("getComputedStyle(document.createElement('span')).color")
    chk("green and red are different colours", g != red, True)
    chk("arrows and signs are there too (not colour alone)", "▼" in T("#nvp") and "−" in T("#nvp"), True)

    # sort control: by name the lists are alphabetical, by change the biggest comes first
    pg.select_option("#nvp [data-nvsort]", "name")
    names = pg.evaluate("[...document.querySelector(\"#nvp table.nvlist\").querySelectorAll(\"tbody tr td:first-child b\")].map(e=>e.textContent)")
    chk("sorted by name the list is alphabetical", names == sorted(names, key=str.lower), True)
    pg.select_option("#nvp [data-nvsort]", "impact")
    chk("the sort control can go back to biggest change first", pg.locator("#nvp [data-nvsort]").input_value(), "impact")

    # earlier imports and the History tab
    pg.click('[data-nvx="close"]'); pg.click("#nvopen"); pg.wait_for_selector("#nvfile")
    chk("earlier imports are listed", pg.locator('#nvp [data-nvx="past"]').count() >= 2, True)
    pg.click("#nvp summary:has-text('Earlier imports')"); pg.locator('#nvp [data-nvx="past"]').first.click(); pg.wait_for_selector(".nvban")
    chk("an earlier import can be opened again", "Nv bread" in T("#nvp"), True)
    pg.click('[data-nvx="close"]')

    # supplier comparison
    st, _ = call("POST", "/api/v1/invoices/apply", {"vendor": "Nv Aldi", "lines": [{"ingredient": "Nv flour", "price": 1, "packSize": 1, "unit": "kg"}]})
    chk("a second supplier's invoice is applied", st, 200)
    pg.click("#nvopen"); pg.wait_for_selector("#nvsup"); pg.click("#nvsup summary")
    for _ in range(40):
        if "Nv Aldi" in T("#nvsup"): break
        settle(150)
    sup = T("#nvsup")
    chk("the comparison lists Nv flour with both suppliers", "Nv flour" in sup and "Nv Aldi" in sup and "Nv Metro" in sup, True)
    chk("the cheapest is ticked", pg.locator("#nvsup .nvgood").inner_text().startswith("Nv Aldi") and "✓" in pg.locator("#nvsup .nvgood").inner_text(), True)
    pg.click('[data-nvx="close"]')

    # phone
    pg.set_viewport_size({"width": 390, "height": 800}); pg.click("#nvopen"); pg.wait_for_selector("#nvfile"); settle(300)
    chk("the panel fits a phone", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), True)
    pg.set_input_files("#nvfile", f1); pg.click('[data-nvx="read"]'); pg.wait_for_selector("tr[data-nvr]"); settle(300)
    chk("the review turns into cards on a phone", pg.evaluate("getComputedStyle(document.querySelector('#nvp thead')).display"), "none")
    chk("and still fits", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), True)
    pg.set_viewport_size({"width": 1280, "height": 900})

    # dark mode
    pg.evaluate("document.documentElement.setAttribute('data-theme','dark')"); settle(200)
    chk("it follows the dark theme", pg.evaluate("getComputedStyle(document.querySelector('#nvp')).backgroundColor") != "rgba(0, 0, 0, 0)", True)
    pg.evaluate("document.documentElement.removeAttribute('data-theme')")

    # roles
    call("POST", "/api/users", {"username": "nvcora", "name": "Nv Cora", "role": "cook", "password": "cookpass12"})
    c2 = br.new_context(viewport={"width": 1280, "height": 900}); cp = c2.new_page()
    cp.goto(B + "/login"); cp.fill("#u", "nvcora"); cp.fill("#p", "cookpass12"); cp.click("#b"); cp.wait_for_url(B + "/"); cp.wait_for_selector("#ed"); cp.wait_for_timeout(1200)
    chk("a cook has no import button", cp.locator("#nvopen").count(), 0)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
