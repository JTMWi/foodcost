"""Ingredient groups: default item, costing through the group, and the price dropdown.
Usage: python3 ci/groups.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
import sys
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1], sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))

with sync_playwright() as p:
    br = p.chromium.launch()
    pg = br.new_context(viewport={"width": 1280, "height": 900}).new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    def fill(q, v): pg.fill(q, v)
    def settle(): pg.wait_for_timeout(700)
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b")
    pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(400)
    pg.click("#new"); pg.wait_for_selector("#rn")
    pg.select_option("#cur", index=0) if False else None

    # ---- price list: build a group
    pg.click("#pl"); pg.wait_for_selector("#pn")
    for n, pr, q, u, v in [("Tomato Roma", "2", "1", "kg", "Metro"), ("Tomato Cherry", "3", "1", "kg", "Aldi"), ("Tomato tin", "1.2", "400", "g", "Aldi")]:
        fill("#pn", n); fill("#pp", pr); fill("#pq2", q); pg.select_option("#pu2", u); fill("#pv2", v); fill("#pg2", "Tomato"); pg.click("#pa")
        pg.wait_for_timeout(150)
    fill("#pn", "Salt"); fill("#pp", "1"); fill("#pq2", "1"); pg.select_option("#pu2", "kg"); pg.click("#pa"); pg.wait_for_timeout(150)
    chk("group manager appears", T("#gm summary"), "Groups (1)")
    pg.click("#gm summary")
    chk("first member is the default", pg.input_value("[data-gd]"), "tomato roma")
    chk("group name shown on rows", pg.input_value('[data-pk="tomato tin"][data-pf=gp]'), "Tomato")
    chk("ungrouped item has no star", pg.locator('[data-pdef="salt"]').count(), 0)
    chk("star on the default", pg.locator('[data-pdef="tomato roma"].on').count(), 1)
    pg.click('[data-pdef="tomato cherry"]'); pg.wait_for_timeout(200)
    chk("star moves to the clicked item", (pg.locator('[data-pdef="tomato cherry"].on').count(), pg.locator('[data-pdef="tomato roma"].on').count()), (1, 0))
    chk("manager select follows the star", pg.input_value("[data-gd]"), "tomato cherry")
    chk("group manager stays open", pg.evaluate("document.querySelector('#gm').open"), True)
    # a group may not take an ingredient's name
    pg.fill('[data-pk="salt"][data-pf=gp]', "Tomato Roma"); pg.dispatch_event('[data-pk="salt"][data-pf=gp]', "change"); pg.wait_for_timeout(150)
    chk("group name can't equal an ingredient", "already an ingredient name" in T("#pe"), True)
    # filter by group
    pg.select_option("#fgp", label="Tomato"); chk("filter shows only the group", pg.locator("[data-pf=n]").count(), 3)
    pg.select_option("#fgp", value="-"); chk("filter 'No group'", pg.locator("[data-pf=n]").count(), 1)
    pg.select_option("#fgp", value="")

    # ---- recipe: a line naming the group uses the default
    pg.click("#rl"); pg.wait_for_selector("#rn")
    fill("#rn", "Sauce"); fill("#bs", "4")
    r = '#tb tr:nth-child(1) '
    fill(r + "[data-k=n]", "Tomato"); fill(r + "[data-k=q]", "1"); pg.select_option(r + "[data-k=u]", "kg")
    pg.dispatch_event(r + "[data-k=n]", "change"); pg.wait_for_timeout(150)
    chk("group line costed with the default (cherry)", T("#co0"), "€3.00")
    chk("price fields show the default's price", (pg.input_value(r + "[data-k=price]"), pg.input_value(r + "[data-k=pq]")), ("3", "1"))
    chk("no stray ingredient created for the group name", pg.evaluate("Object.keys(book).includes('tomato')"), False)

    # ---- dropdown on tap
    pg.click(r + "[data-k=n]"); pg.wait_for_selector("#dd")
    chk("dropdown lists the group row and every member", pg.locator("#dd .ddi").count(), 4)
    chk("default is marked", "default" in pg.inner_text('#dd .ddi[data-pick="Tomato Cherry"]').lower(), True)
    chk("vendor shown", "Metro" in pg.inner_text('#dd .ddi[data-pick="Tomato Roma"]'), True)
    chk("cheaper item is green", pg.locator('#dd .ddi[data-pick="Tomato Roma"] .ddp.cheap').count(), 1)
    chk("equal price is neutral", pg.locator('#dd .ddi[data-pick="Tomato tin"] .ddp.cheap, #dd .ddi[data-pick="Tomato tin"] .ddp.dear').count(), 0)
    chk("nothing is red when the default is the dearest", pg.locator("#dd .ddp.dear").count(), 0)
    chk("percentage is written out too", "cheaper 33%" in pg.inner_text('#dd .ddi[data-pick="Tomato Roma"]'), True)
    col = pg.evaluate("getComputedStyle(document.querySelector('#dd .ddp.cheap')).color")
    chk("green colour applied", col != pg.evaluate("getComputedStyle(document.querySelector('#dd .ddi')).color"), True)
    pg.screenshot(path="/tmp/dd-desktop.png")
    pg.click('#dd .ddi[data-pick="Tomato Roma"]'); pg.wait_for_timeout(200)
    chk("dropdown closes after choosing", pg.locator("#dd").count(), 0)
    chk("line now names the single item", pg.input_value(r + "[data-k=n]"), "Tomato Roma")
    chk("line cost follows the item", T("#co0"), "€2.00")
    chk("price fields follow the item", pg.input_value(r + "[data-k=price]"), "2")
    pg.click(r + "[data-k=n]"); pg.wait_for_selector("#dd")
    chk("now the others are dearer (red)", pg.locator("#dd .ddp.dear").count(), 2)
    chk("the chosen item is highlighted", pg.locator("#dd .ddi.on").count(), 1)
    chk("dearer percentage", "dearer 50%" in pg.inner_text('#dd .ddi[data-pick="Tomato Cherry"]'), True)
    pg.click('#dd .ddi[data-pick="Tomato"]'); pg.wait_for_timeout(200)
    chk("choosing the group row follows the default again", (pg.input_value(r + "[data-k=n]"), T("#co0")), ("Tomato", "€3.00"))
    pg.click(r + "[data-k=n]"); pg.wait_for_selector("#dd"); pg.keyboard.press("Escape")
    chk("Escape closes the dropdown", pg.locator("#dd").count(), 0)
    pg.click(r + "[data-k=n]"); pg.wait_for_selector("#dd"); pg.keyboard.type("x"); pg.wait_for_timeout(100)
    chk("typing hands over to the normal suggestions", pg.locator("#dd").count(), 0)
    fill(r + "[data-k=n]", "Tomato"); pg.dispatch_event(r + "[data-k=n]", "change")
    pg.click("#rn"); pg.wait_for_timeout(100)
    pg.click(r + "[data-k=q]"); chk("no dropdown on other fields", pg.locator("#dd").count(), 0)
    # ungrouped ingredient: no dropdown
    pg.click("#ai"); r2 = '#tb tr:nth-child(2) '
    fill(r2 + "[data-k=n]", "Salt"); pg.click(r2 + "[data-k=n]"); chk("no dropdown for an ungrouped ingredient", pg.locator("#dd").count(), 0)
    settle()

    # ---- changing the default changes the cost of group lines
    pg.click("#pl"); pg.wait_for_selector("[data-gd]")
    pg.click("#gm summary") if not pg.evaluate("document.querySelector('#gm').open") else None
    pg.select_option("[data-gd]", "tomato roma"); pg.wait_for_timeout(200)
    pg.click("#rl"); pg.wait_for_selector("#rn")
    chk("recipe re-prices with the new default", T("#co0"), "€2.00")

    # ---- menu tab
    pg.click("#ml"); pg.wait_for_selector("#mnew"); pg.click("#mnew"); pg.wait_for_selector("#mname")
    fill("#mname", "Pasta plate"); fill("#mprice", "10")
    m = '#mnb tbody tr:nth-child(1) '
    pg.click(m + "[data-mf=n]"); pg.wait_for_timeout(100)
    chk("empty field: no dropdown", pg.locator("#dd").count(), 0)
    fill(m + "[data-mf=n]", "Tomato"); fill(m + "[data-mf=q]", "500"); pg.select_option(m + "[data-mf=u]", "g")
    chk("menu cost uses the default", T("#mc0"), "€1.00")
    pg.click(m + "[data-mf=n]"); pg.wait_for_selector("#dd")
    chk("menu dropdown lists the group", pg.locator("#dd .ddi").count(), 4)
    chk("menu: dearer items red", pg.locator("#dd .ddp.dear").count(), 2)
    pg.click('#dd .ddi[data-pick="Tomato Cherry"]'); pg.wait_for_timeout(200)
    chk("menu line cost follows the pick", (pg.input_value(m + "[data-mf=n]"), T("#mc0")), ("Tomato Cherry", "€1.50"))
    settle()

    # ---- replace member names by the group
    pg.click("#pl"); pg.wait_for_selector("#gm summary")
    if not pg.evaluate("document.querySelector('#gm').open"): pg.click("#gm summary")
    pg.wait_for_selector("[data-guse]")
    pg.click("[data-guse]"); pg.wait_for_timeout(500)
    chk("use-in-recipes reports what it changed", "now follow the group" in T("#pe"), True)
    chk("menu line renamed", pg.evaluate("Object.values(menu)[0].items[0].n"), "Tomato")

    # ---- reload keeps everything
    settle(); pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(500)
    chk("groups survive a reload", pg.evaluate("[Object.keys(groups).length, Object.values(groups)[0].def]"), [1, "tomato roma"])

    # ---- import and export carry Group and Default
    import os, tempfile
    from openpyxl import load_workbook
    tmp = tempfile.mkdtemp(); path = os.path.join(tmp, "g.csv")
    open(path, "w", encoding="utf-8").write("Name,Price,Pack size,Unit,Category,Vendor,SKU,Group,Default\nOnion red,1.5,1,kg,Veg,Metro,,Onion,\nOnion white,1.2,1,kg,Veg,Aldi,,Onion,yes\nSalt,1,1,kg,,,,,\n")
    pg.click("#dl"); pg.wait_for_selector("#dsep")
    with pg.expect_file_chooser() as fc: pg.click('[data-dimp="ing"]')
    fc.value.set_files(path); pg.wait_for_selector("#pb [data-um]", timeout=10000); pg.click("#ia"); pg.wait_for_timeout(600)
    chk("import creates the group and its default", pg.evaluate("Object.values(groups).filter(g=>g.n==='Onion').map(g=>g.def)"), ["onion white"])
    chk("existing group untouched by a file without group info", pg.evaluate("book['tomato tin'].gp===Object.keys(groups).find(k=>groups[k].n==='Tomato')"), True)
    pg.click("#dl"); pg.wait_for_selector("#dsep")
    with pg.expect_download() as d: pg.click("[data-dx=exp][data-ds=ing][data-fmt=xlsx]")
    xp = os.path.join(tmp, "e.xlsx"); d.value.save_as(xp)
    rows = {r[0].value: (r[7].value, r[8].value) for r in list(load_workbook(xp)["Data"].iter_rows())[1:]}
    chk("export has Group and Default columns", (rows["Onion white"], rows["Onion red"], rows["Tomato Roma"], rows["Salt"]), (("Onion", "yes"), ("Onion", None), ("Tomato", "yes"), (None, None)))

    # ---- delete the group: items stay
    pg.click("#pl"); pg.wait_for_selector("#gm summary"); pg.click("#gm summary"); pg.wait_for_selector("[data-gdel]")
    pg.click("[data-gdel]"); pg.click("[data-gdel]"); pg.wait_for_timeout(300)
    chk("group removed, ingredients stay", pg.locator("[data-pf=n]").count(), 6)
    # ---- API tokens on the Account tab, and the docs page
    pg.click("#ul"); pg.wait_for_selector("#tkn")
    chk("Account tab has API access", "API access" in T("#tk"), True)
    chk("no tokens yet", "No tokens yet" in T("#tk"), True)
    fill("#tkn", "ci token"); pg.select_option("#tks", "read"); pg.click("#tka"); pg.wait_for_selector("#tkv")
    tok = pg.input_value("#tkv")
    chk("new token is shown once", tok.startswith("fc_") and len(tok) > 30, True)
    chk("token works against the API", pg.evaluate("t=>fetch('/api/v1/me',{headers:{Authorization:'Bearer '+t}}).then(r=>r.status)", tok), 200)
    chk("read-only token can't write", pg.evaluate("t=>fetch('/api/v1/vendors',{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:'{\"name\":\"x\"}'}).then(r=>r.status)", tok), 403)
    pg.click("#tkok"); pg.wait_for_timeout(300)
    chk("secret is gone once dismissed", pg.locator("#tkv").count(), 0)
    chk("token listed by name and prefix", ("ci token" in T("#tk"), tok[:8] in T("#tk")), (True, True))
    chk("secret isn't in the page", tok in pg.content(), False)
    dp = pg.context.new_page(); dp.goto(B + "/api-docs"); dp.wait_for_selector("details.op", timeout=10000)
    chk("docs page lists the endpoints", dp.locator("details.op").count() > 40, True)
    dp.fill("#tok", tok); dp.locator("details.op", has_text="List ingredients").first.locator("summary").first.click()
    dp.locator("details.op", has_text="List ingredients").first.locator("[data-send]").click(); dp.wait_for_timeout(800)
    chk("Try it works with the token", dp.locator("[data-status]").first.inner_text().startswith("200") or any(x.inner_text().startswith("200") for x in dp.locator("[data-status]").all()), True)
    dp.close()
    pg.click("[data-tkdel]"); pg.click("[data-tkdel]"); pg.wait_for_timeout(400)
    chk("revoked in the UI", pg.evaluate("t=>fetch('/api/v1/me',{headers:{Authorization:'Bearer '+t}}).then(r=>r.status)", tok), 401)
    chk("no JavaScript errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
