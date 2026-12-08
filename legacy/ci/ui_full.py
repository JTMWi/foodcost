"""Exercises every field, button and setting in the foodcost UI as an admin.
Usage: python3 ci/ui_full.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD [path/to/prices.xlsx]"""
import sys, re, os, tempfile, traceback, json
from playwright.sync_api import sync_playwright

B, AU, AP = sys.argv[1], sys.argv[2], sys.argv[3]
XLS = sys.argv[4] if len(sys.argv) > 4 else None
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))

def section(name):
    def deco(fn):
        print("--", name)
        try: fn()
        except Exception as e:
            global bad
            bad += 1
            print("FAIL", name, "crashed:", str(e).splitlines()[0][:200])
            traceback.print_exc(limit=2)
        return fn
    return deco

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={"width": 1280, "height": 900})
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda s: pg.inner_text(s).strip()
    def fill(sel, v, blur=True):
        pg.fill(sel, v)
        if blur: pg.press(sel, "Tab")
    def until(sel, text, secs=8):   # poll an element's text (the page's CSP forbids wait_for_function strings)
        for _ in range(int(secs * 10)):
            if pg.locator(sel).count() and text in pg.inner_text(sel): return True
            pg.wait_for_timeout(100)
        return False
    def um(text): return until("#um", text)
    def settle(): pg.wait_for_timeout(700)   # autosave debounce is 500 ms

    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b")
    pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(400)

    chk("no recipe is open by default", (pg.locator("#rn").count(), "Select a recipe" in T("#ed")), (0, True))
    chk("three panes: buttons, recipe list, recipe", pg.evaluate("(()=>{const a=document.querySelector('aside').getBoundingClientRect(),m=document.querySelector('#mid').getBoundingClientRect(),e=document.querySelector('#ed').getBoundingClientRect();return a.right<=m.left+1&&m.right<=e.left+1})()"), True)
    pg.click("#new"); pg.wait_for_selector("#rn")
    chk("cost summary sits above the ingredients", pg.evaluate("(()=>document.querySelector('#t2').getBoundingClientRect().bottom<=document.querySelector('#tb').getBoundingClientRect().top)()"), True)
    fill("#rq", "zzzz", blur=False); chk("recipe search filters the middle list", pg.locator("#list button").count(), 0)
    fill("#rq", "", blur=False)
    pg.set_viewport_size({"width": 390, "height": 800}); pg.wait_for_timeout(300)
    chk("three panes fit a phone", pg.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    pg.set_viewport_size({"width": 1280, "height": 900}); pg.wait_for_timeout(300)

    @section("header: units, currency, converter")
    def _():
        fill("#rn", "Bread"); fill("#bs", "4"); fill("#tg", "8")
        chk("scale factor shown", T("#fx"), "× 2")
        r = '#tb tr:nth-child(1) '
        fill(r + '[data-k=n]', "Flour"); fill(r + '[data-k=q]', "500")
        pg.select_option(r + '[data-k=u]', "g")
        fill(r + '[data-k=price]', "2"); fill(r + '[data-k=pq]', "1"); pg.select_option(r + '[data-k=pu]', "kg")
        chk("scaled amount (as entered)", T("#sc0"), "1000 g")
        chk("line cost", T("#co0"), "€2.00")
        chk("total cost", T("#t1"), "€2.00")
        chk("cost per serving uses target servings", T("#t2"), "€0.25")
        pg.select_option("#sys", "metric"); chk("metric view", T("#sc0"), "1 kg")
        pg.select_option("#sys", "imp"); chk("imperial view", T("#sc0"), "2.2 lb")
        pg.select_option("#sys", "orig"); chk("as-entered view", T("#sc0"), "1000 g")
        fill("#cur", "$"); chk("currency changes totals", T("#t1"), "$2.00"); fill("#cur", "€")
        fill("#cv", "1"); pg.select_option("#cf", "cup"); pg.select_option("#ct", "ml")
        chk("converter cup to ml", T("#cr"), "= 237 ml")
        pg.select_option("#ct", "g"); chk("converter rejects mixed types", T("#cr"), "Pick two units of the same type")
        pg.select_option("#ct", "ml")

    @section("recipe: rows, autofill, delete, persistence")
    def _():
        pg.click("#ai")
        r = '#tb tr:nth-child(2) '
        fill(r + '[data-k=n]', "Milk"); fill(r + '[data-k=q]', "1"); pg.select_option(r + '[data-k=u]', "cup")
        fill(r + '[data-k=price]', "1"); fill(r + '[data-k=pq]', "1"); pg.select_option(r + '[data-k=pu]', "kg")
        chk("unit-type mismatch flagged", T("#co1"), "units differ")
        chk("warning shown", "differs" in T("#wn"), True)
        pg.select_option(r + '[data-k=pu]', "l"); chk("fixing the unit clears the flag", T("#co1"), "€0.47")
        pg.click('[data-del="1"]'); chk("remove ingredient", pg.locator("#tb tr").count(), 1)
        pg.click("#ai"); r = '#tb tr:nth-child(2) '
        fill(r + '[data-k=n]', "flour")   # price list already knows flour -> autofill
        chk("price autofilled from price list", pg.input_value(r + '[data-k=price]'), "2")
        pg.click('[data-del="1"]')
        settle()
        for _ in range(30):   # the save is debounced; wait for it instead of racing it
            if T("#st") == "Saved to the server": break
            pg.wait_for_timeout(200)
        chk("save status", T("#st"), "Saved to the server")
        pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(500)
        chk("recipe survives reload", pg.locator("#list button", has_text="Bread").count(), 1)
        pg.click("#new"); chk("new recipe is selected", pg.input_value("#rn"), "")
        chk("new recipe listed", pg.locator("#list button").count(), 2)
        fill("#rn", "Soup"); pg.click('#list button:has-text("Bread")'); chk("switch recipe", pg.input_value("#rn"), "Bread")
        pg.click('#list button:has-text("Soup")'); settle()
        pg.click("#dr"); chk("delete asks to confirm", T("#dr"), "Tap again to confirm")
        pg.click("#dr"); settle(); chk("delete removes recipe", pg.locator('#list button:has-text("Soup")').count(), 0)

    @section("price list: add, edit, filter, sort, group, delete")
    def _():
        pg.click("#pl"); pg.wait_for_selector("#pn")
        pg.click("#pa"); chk("empty add is refused", T("#pe"), "Enter a name, a price and a pack size.")
        for i, (n, pr, q, u, c, v, s) in enumerate([("Butter", "9", "1", "kg", "Dairy", "Metro", "B1"), ("Cream", "3", "1", "l", "Dairy", "Aldi", "C9"), ("Salt", "1", "500", "g", "Dry", "", "S5")]):
            fill("#pn", n); fill("#pp", pr); fill("#pq2", q); pg.select_option("#pu2", u); fill("#pc2", c); fill("#pv2", v); fill("#ps2", s); pg.click("#pa")
        chk("added items listed", pg.locator("[data-pf=n]").count() >= 4, True)
        k = 'tr:has([data-pk="butter"]) '
        fill(k + '[data-pf=price]', "10"); settle()
        chk("edit price inline", pg.input_value(k + '[data-pf=price]'), "10")
        fill(k + '[data-pf=pq]', "2"); fill(k + '[data-pf=cat]', "Dairy2"); fill(k + '[data-pf=sku]', "B2")
        pg.select_option(k + '[data-pf=pu]', "kg")
        fill("#fq", "cream"); chk("search by name", pg.locator("[data-pf=n]").count(), 1)
        fill("#fq", "C9"); chk("search by SKU", pg.locator("[data-pf=n]").count(), 1); fill("#fq", "")
        pg.select_option("#fv", label="Aldi"); chk("filter by vendor", pg.locator("[data-pf=n]").count(), 1)
        pg.select_option("#fv", "-"); chk("filter: no vendor", pg.locator("[data-pf=n]").count() >= 1, True)
        pg.select_option("#fv", ""); pg.select_option("#fc", label="Dry"); chk("filter by category", pg.locator("[data-pf=n]").count(), 1)
        pg.select_option("#fc", "")
        # clicking the active tab does nothing
        pg.click("#pl"); settle()
        chk("clicking the active Price list tab keeps it open", (pg.is_visible("#pb"), pg.is_visible("#ed")), (True, False))
        pg.click("#vl"); pg.wait_for_selector("#vn"); pg.click("#vl"); settle()
        chk("same for Vendors", (pg.is_visible("#vd"), pg.is_visible("#ed")), (True, False))
        pg.click("#pl"); pg.wait_for_selector("#pn")
        chk("price list fits a desktop window without sideways scrolling", pg.evaluate("(()=>{const s=document.querySelector('#pb .scroll');return s.scrollWidth<=s.clientWidth+1})()"), True)
        chk("Group and Nutrition columns are on screen", pg.evaluate("(()=>{const r=[...document.querySelectorAll('#pb th')].filter(h=>/Group|Nutrition/.test(h.textContent)).map(h=>h.getBoundingClientRect().right);return r.length===2&&r.every(x=>x<=window.innerWidth)})()"), True)
        # selection, bulk delete, nutrition status, layout
        pg.evaluate("(()=>{['zzz one','zzz two','zzz three'].forEach(n=>{book[n]={n:n,price:'1',pq:'1',pu:'kg',cat:'',vendor:'',sku:'',nu:n==='zzz one'?{kcal:100}:undefined};});book['zzz one'].nu={kcal:100};renderPB()})()")
        chk("sections are visually separated", pg.evaluate("(()=>{const a=document.querySelector('.pbadd').getBoundingClientRect(),l=document.querySelector('.pblist').getBoundingClientRect();return l.top>a.bottom+8})()"), True)
        chk("green tick where nutrition exists, link where missing", (pg.locator('[data-nk="zzz one"].has').inner_text().strip(), pg.locator('[data-nk="zzz two"]').inner_text().strip()), ("✓", "Add nutrition"))
        chk("missing nutrition is highlighted red, present is not", (pg.locator('td.non:has([data-nk="zzz two"])').count(), pg.locator('td.non:has([data-nk="zzz one"])').count()), (1, 0))
        chk("the highlight is tinted", pg.evaluate("(()=>getComputedStyle(document.querySelector('#pb td.non')).backgroundColor!=='rgba(0, 0, 0, 0)')()"), True)
        pg.check("#fnn"); chk("No nutrition filter hides ingredients that have it", (pg.locator('[data-pk="zzz one"]').count(), pg.locator('[data-pk="zzz two"]').count() > 0), (0, True)); pg.uncheck("#fnn")
        pg.click('[data-nk="zzz two"]'); pg.wait_for_selector(".nup")
        chk("the link opens that ingredient's nutrition editor", "zzz two" in T(".nup h3"), True)
        pg.click("#nuclose")
        pg.fill("#fq", "zzz"); pg.wait_for_timeout(200)
        chk("selection bar hidden until something is selected", pg.is_visible("#selbar"), False)
        pg.check('[data-psel="zzz one"]'); chk("selecting shows the bar", ("1 selected" in T("#selbar"), pg.is_visible("#selbar")), (True, True))
        pg.check("#psall"); chk("select all picks every shown row", "3 selected" in T("#selbar"), True)
        pg.uncheck('[data-psel="zzz three"]'); chk("select-all box is partial after unticking one", pg.evaluate("(()=>document.querySelector('#psall').indeterminate)()"), True)
        pg.click('[data-pact="del"]'); chk("delete asks to confirm first", "Sure? Delete 2" in T("#selbar"), True)
        chk("nothing deleted yet", pg.locator("[data-psel]").count(), 3)
        pg.click('[data-pact="del"]'); pg.wait_for_timeout(300)
        chk("selected ingredients are gone, the unticked one stays", (pg.locator('[data-pk="zzz one"]').count(), pg.locator('[data-pk="zzz two"]').count(), pg.locator('[data-pk="zzz three"][data-pf=n]').count()), (0, 0, 1))
        chk("bar hidden again", pg.is_visible("#selbar"), False)
        pg.check('[data-psel="zzz three"]'); pg.click('[data-pact="_clear"]'); chk("clear selection", pg.locator("[data-psel]:checked").count(), 0)
        pg.evaluate("(()=>{delete book['zzz three'];saveBook()})()"); pg.fill("#fq", ""); pg.wait_for_timeout(300)
        # missing prices: highlighted rows and the "No price" filter
        total_rows = pg.locator("[data-pf=n]").count()
        pg.evaluate("(()=>{book['zzz test']={n:'Zzz test',price:'',pq:'',pu:'kg',cat:'',vendor:'',sku:''};renderPB()})()")
        chk("a row without a price is highlighted", pg.locator("#pb tr.nop").count(), 1)
        chk("highlight is visibly tinted", pg.evaluate("(()=>getComputedStyle(document.querySelector('#pb tr.nop>td')).backgroundColor!=='rgba(0, 0, 0, 0)')()"), True)
        chk("priced rows are not highlighted", pg.locator("#pb tr:not(.nop) [data-pf=price]").count(), total_rows)
        pg.check("#fnp"); chk("No price filter shows only the unpriced ingredient", (pg.locator("[data-pf=n]").count(), pg.input_value("[data-pf=n]")), (1, "Zzz test"))
        chk("counter follows the filter", f"1 of {total_rows + 1}" in T("#pb"), True)
        pg.fill('[data-pk="zzz test"][data-pf=price]', "2"); chk("one field alone keeps the highlight", pg.locator("#pb tr.nop").count(), 1)
        pg.fill('[data-pk="zzz test"][data-pf=pq]', "1"); chk("highlight clears once price and pack size are set", pg.locator("#pb tr.nop").count(), 0)
        pg.fill('[data-pk="zzz test"][data-pf=price]', ""); chk("clearing the price brings it back", pg.locator("#pb tr.nop").count(), 1)
        pg.uncheck("#fnp"); chk("unchecking shows everything again", pg.locator("[data-pf=n]").count(), total_rows + 1)
        pg.evaluate("(()=>{delete book['zzz test'];saveBook();renderPB()})()")
        chk("test ingredient removed", pg.locator("[data-pf=n]").count(), total_rows)
        pg.select_option("#fs", "v"); names = [x.input_value() for x in pg.locator("[data-pf=n]").all()]
        chk("sort by vendor puts vendorless last", names[-1] in ("Salt", "Flour"), True)
        pg.select_option("#fs", "c"); pg.select_option("#fs", "n")
        pg.check("#fg"); chk("group by vendor shows headers", pg.locator("td.gr").count() >= 2, True); pg.uncheck("#fg")
        fill(k + '[data-pf=n]', "Butter (salted)"); chk("rename ingredient", pg.locator('[data-pk="butter (salted)"][data-pf=n]').count(), 1)
        pg.click('[data-pdel="butter (salted)"]'); chk("delete asks to confirm", pg.locator('[data-pdel="butter (salted)"]').inner_text(), "Sure?")
        pg.click('[data-pdel="butter (salted)"]'); chk("delete removes item", pg.locator('[data-pk="butter (salted)"][data-pf=n]').count(), 0)

    @section("price list: import from Excel")
    def _():
        if not XLS: print("SKIP no sample file"); return
        before = pg.locator("[data-pf=n]").count()
        pg.set_input_files("#pf", XLS); pg.wait_for_selector("[data-um]", timeout=15000)
        chk("mapping step lists unit codes", pg.locator("[data-um]").count() >= 3, True)
        pg.click("#ic"); chk("cancel clears the import", pg.locator("[data-um]").count(), 0)
        pg.set_input_files("#pf", XLS); pg.wait_for_selector("[data-um]")
        pg.click("#ia"); pg.wait_for_selector("#im .note", timeout=15000)
        txt = T("#im"); print("   ", txt[:120])
        chk("import reports result", txt.startswith("Imported"), True)
        chk("items were added", pg.locator("[data-pf=n]").count() > before, True)
        pg.set_input_files("#pf", XLS); pg.wait_for_selector("[data-um]"); pg.click("#ia"); pg.wait_for_selector("#im .note")
        chk("re-import updates instead of duplicating", re.match(r"Imported 0 new and updated \d+", T("#im")) is not None, True)

    @section("vendors: add, bulk, file, edit, delete")
    def _():
        pg.click("#vl"); pg.wait_for_selector("#vn")
        fill("#vn", "Sysco"); fill("#vc", "sales@sysco.test"); pg.click("#va"); chk("add vendor", T("#vm"), "Added Sysco.")
        fill("#vn", "sysco"); pg.click("#va"); chk("duplicate refused", T("#vm"), "That vendor already exists.")
        fill("#vb", "Alpha\nBeta\nsysco\n\nGamma"); pg.click("#vba"); chk("bulk add skips duplicates", T("#vm"), "Added 3 of 4 (duplicates skipped).")
        d = tempfile.mkdtemp(); f = os.path.join(d, "v.csv"); open(f, "w").write("Supplier,Contact\nDelta,d@x.test\nAlpha,\nEpsilon,e@x.test\n")
        pg.set_input_files("#vf", f); until("#vm", "Found")
        chk("file import", T("#vm"), "Found 3 vendors in v.csv; added 2 new.")
        fill('[data-vk="delta"][data-vf=contact]', "new@x.test"); settle()
        fill('[data-vk="delta"][data-vf=n]', "Delta Foods"); chk("rename vendor", pg.locator('[data-vk="delta foods"]').count() >= 1, True)
        pg.click("#pl"); pg.wait_for_selector("#pn"); fill("#pn", "Olive oil"); fill("#pp", "8"); fill("#pq2", "1"); pg.select_option("#pu2", "l"); fill("#pv2", "Epsilon"); pg.click("#pa")
        pg.click("#vl"); pg.wait_for_selector("#vn")
        chk("vendor item count shown", "1" in pg.locator('tr:has([data-vk="epsilon"]) td').nth(2).inner_text(), True)
        fill('[data-vk="epsilon"][data-vf=n]', "Epsilon Ltd"); settle()
        pg.click("#pl"); pg.wait_for_selector("#pn")
        chk("vendor rename carries into the price list", pg.input_value('tr:has([data-pk="olive oil"]) [data-pf=vendor]'), "Epsilon Ltd")
        pg.click("#vl"); pg.wait_for_selector("#vn")
        pg.click('[data-vdel="beta"]'); chk("delete asks to confirm", pg.locator('[data-vdel="beta"]').inner_text(), "Sure?")
        pg.click('[data-vdel="beta"]'); chk("delete removes vendor", pg.locator('[data-vk="beta"][data-vf=n]').count(), 0)
        settle(); pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(400); pg.click("#vl"); pg.wait_for_selector("#vn")
        chk("vendors survive reload", pg.locator('[data-vk="sysco"][data-vf=n]').count(), 1)

    @section("menu: items, VAT/price linking, components, targets")
    def _():
        pg.click("#ml"); pg.wait_for_selector("#mnew")
        fill("#mtgt", "30"); fill("#mvd", "21")
        pg.click("#mnew"); pg.wait_for_selector("#mname")
        fill("#mname", "Bread plate"); fill("#mcat", "Starters")
        fill("#mgross", "121"); chk("gross + default VAT gives net", pg.input_value("#mprice"), "100")
        fill("#mprice", "50"); chk("net gives gross", pg.input_value("#mgross"), "60.5")
        fill("#mvat", "6"); chk("changing VAT keeps net, updates gross", pg.input_value("#mgross"), "53")
        fill("#mgross", "106"); chk("gross + VAT gives net", pg.input_value("#mprice"), "100")
        r = '#mnb tbody tr:nth-child(1) '
        fill(r + '[data-mf=n]', "Flour"); fill(r + '[data-mf=q]', "500"); pg.select_option(r + '[data-mf=u]', "g")
        chk("ingredient cost", T("#mc0"), "€1.00"); chk("cost per portion", T("#mt1"), "€1.00")
        chk("food cost %", T("#mt2"), "1%")
        chk("margin", T("#mt3"), "€99.00")
        chk("suggested price at default target", T("#mt4"), "€3.33")
        chk("suggested incl VAT", T("#mt5"), "€3.53")
        fill("#mtg", "50") if pg.locator("#mtg").count() else None
        chk("per-item target changes suggestion", T("#mt4"), "€2.00")
        pg.click("#madd"); r2 = '#mnb tbody tr:nth-child(2) '
        pg.select_option(r2 + '[data-mf=t]', "r"); pg.select_option(r2 + '[data-mf=rid]', label="Bread"); fill(r2 + '[data-mf=q]', "2")
        chk("recipe component cost (per serving x2)", T("#mc1"), "€0.50")
        chk("total includes recipe", T("#mt1"), "€1.50")
        pg.click('[data-mdel="1"]'); chk("remove component", pg.locator("#mnb tbody tr").count(), 1)
        pg.click("#mnew"); pg.wait_for_selector("#mname"); fill("#mname", "Zucchini"); fill("#mcat", "Mains")
        chk("two menu items listed", pg.locator("[data-mid]").count(), 2)
        pg.select_option("#mcat", label="Starters") if pg.locator("select#mcat").count() else None
        pg.click('[data-mid]:has-text("Bread plate")'); chk("switch menu item", pg.input_value("#mname"), "Bread plate")
        settle(); pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(400); pg.click("#ml"); pg.wait_for_selector("#mnew")
        chk("menu survives reload", pg.locator('[data-mid]:has-text("Bread plate")').count(), 1)
        pg.click('[data-mid]:has-text("Zucchini")')
        pg.click("#mdr"); chk("delete asks to confirm", T("#mdr"), "Tap again to confirm"); pg.click("#mdr")
        chk("delete removes menu item", pg.locator('[data-mid]:has-text("Zucchini")').count(), 0)

    @section("recipe photos and steps")
    def _():
        import base64, struct, zlib
        tiny = os.path.join(tempfile.mkdtemp(), "tiny.jpg")
        open(tiny, "wb").write(base64.b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCtRRRXzh9ef//Z"))
        d = tempfile.mkdtemp(); big = os.path.join(d, "big.png"); W, H = 2000, 1500
        rows = bytearray()
        for y in range(H):
            rows += b"\x00" + bytes(v for x in range(W) for v in ((x * 255) // W, (y * 255) // H, (x + y) & 255))
        def chunk(t, b): c = struct.pack(">I", len(b)) + t + b; return c + struct.pack(">I", zlib.crc32(t + b) & 0xffffffff)
        open(big, "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(bytes(rows), 3)) + chunk(b"IEND", b""))
        fake = os.path.join(d, "notes.jpg"); open(fake, "w").write("this is not a picture at all")
        def count(sel, n, secs=15):
            for _ in range(secs * 10):
                if pg.locator(sel).count() == n: return True
                pg.wait_for_timeout(100)
            return False
        pg.click("#rl"); pg.wait_for_selector("#ed", state="visible"); pg.click('#list button:has-text("Bread")')
        chk("photos and method sections are there", (pg.locator("#ph").count(), pg.locator("#sp").count()), (1, 1))
        chk("empty states", ("No photos yet" in T("#ph"), "No steps yet" in T("#sp")), (True, True))
        pg.set_input_files("#phf", [tiny, big]); chk("two photos uploaded", count("#ph img", 2), True)
        chk("upload message", until("#phm", "Added 2 photos."), True)
        for _ in range(100):  # the pictures decode one after the other: wait until both have a width
            w = pg.evaluate("[...document.querySelectorAll('#ph img')].map(i=>i.naturalWidth)")
            if len(w) == 2 and all(w): break
            pg.wait_for_timeout(100)
        chk("big photo was shrunk to at most 1600 px wide", 0 < w[1] <= 1600, True)
        srcs = [pg.get_attribute(f"#ph figure:nth-child({i}) img", "src") for i in (1, 2)]
        chk("photos are served from the app", all(x.startswith("/api/images/") for x in srcs), True)
        chk("first photo is the main one", "Main" in T("#ph figure:nth-child(1)"), True)
        pg.click('[data-phcov="1"]')
        chk("star makes a photo the main one", pg.get_attribute("#ph figure:nth-child(1) img", "src"), srcs[1])
        pg.click('[data-phrm="1"]'); chk("remove photo", count("#ph img", 1), True)
        pg.set_input_files("#phf", fake); chk("a non-picture is refused with a message", until("#phm", "isn't a JPEG"), True)
        chk("refusal does not add a photo", pg.locator("#ph img").count(), 1)
        # steps
        for i, t in enumerate(["Mix flour and water.", "Knead for ten minutes.", "Bake at 220 degrees until golden."]):
            pg.click("#spadd"); pg.fill(f'[data-st="{i}"]', t)
        chk("three steps", pg.locator("#sp > li").count(), 3)
        pg.fill('[data-st="1"]', "Knead for ten minutes. " * 12)
        chk("step box grows with its text", pg.evaluate("document.querySelector('[data-st=\"1\"]').offsetHeight") > 70, True)
        pg.fill('[data-st="1"]', "Knead for ten minutes.")
        pg.click('[data-sup="2"]'); chk("move step up", [pg.input_value(f'[data-st="{i}"]') for i in range(3)], ["Mix flour and water.", "Bake at 220 degrees until golden.", "Knead for ten minutes."])
        pg.click('[data-sdn="1"]'); chk("move step down", pg.input_value('[data-st="1"]'), "Knead for ten minutes.")
        chk("first step cannot move up, last cannot move down", (pg.is_disabled('[data-sup="0"]'), pg.is_disabled('[data-sdn="2"]')), (True, True))
        with pg.expect_file_chooser() as fc: pg.click('[data-siadd="0"]')
        fc.value.set_files(tiny); chk("step photo attached", count("#sp .sim img", 1), True)
        pg.click('[data-sirm="0"]'); chk("step photo removed", (pg.locator("#sp .sim img").count(), pg.locator('[data-siadd="0"]').count()), (0, 1))
        with pg.expect_file_chooser() as fc: pg.click('[data-siadd="2"]')
        fc.value.set_files(big); chk("step photo (large) attached", count("#sp .sim img", 1), True)
        pg.click('[data-sdel="1"]'); chk("delete a step", (pg.locator("#sp > li").count(), pg.locator("#sp .sim img").count()), (2, 1))
        settle(); settle()
        pg.reload(); pg.wait_for_selector("#ed"); pg.wait_for_timeout(600); pg.click('#list button:has-text("Bread")')
        chk("photos survive reload", pg.locator("#ph img").count(), 1)
        chk("steps survive reload in order", [pg.input_value(f'[data-st="{i}"]') for i in range(2)], ["Mix flour and water.", "Bake at 220 degrees until golden."])
        chk("step photo survives reload", pg.locator("#sp .sim img").count(), 1)
        chk("pictures actually load after reload", pg.evaluate("[...document.querySelectorAll('#ph img,#sp img')].every(i=>i.complete&&i.naturalWidth>0)"), True)
        # viewer: lightbox with two photos
        pg.set_input_files("#phf", tiny); count("#ph img", 2)
        pg.click("#ph figure:nth-child(1) img"); chk("lightbox opens", pg.is_visible("#lb"), True)
        a1 = pg.get_attribute("#lbi", "src"); pg.click("#lbn"); chk("lightbox next shows the other photo", pg.get_attribute("#lbi", "src") != a1, True)
        pg.keyboard.press("ArrowLeft"); chk("arrow keys move through photos", pg.get_attribute("#lbi", "src"), a1)
        pg.keyboard.press("Escape"); chk("Escape closes the lightbox", pg.is_visible("#lb"), False)
        pg.click("#ph figure:nth-child(1) img"); pg.click("#lbx"); chk("close button closes the lightbox", pg.is_visible("#lb"), False)
        pg.click("#ph figure:nth-child(1) img"); pg.mouse.click(5, 5); chk("clicking the backdrop closes it", pg.is_visible("#lb"), False)
        pg.click("#new"); chk("a new recipe has no photos or steps", (pg.locator("#ph img").count(), "No steps yet" in T("#sp")), (0, True))
        pg.click('#list button:has-text("Bread")'); chk("switching back keeps them", (pg.locator("#ph img").count(), pg.locator("#sp > li").count()), (2, 2))
        settle()

    @section("data tab: templates, export, import (ingredients, recipes, menu items)")
    def _():
        import csv, io
        from openpyxl import load_workbook
        HEAD = {"ing": ["Name", "Price", "Pack size", "Unit", "Category", "Vendor", "SKU", "Group", "Default"],
                "rec": ["Recipe", "Servings", "Ingredient", "Amount", "Unit"],
                "men": ["Menu item", "Category", "Net price", "Gross price", "VAT %", "Target food cost %", "Type", "Component", "Amount", "Unit"]}
        tmp = tempfile.mkdtemp()
        def grab(sel):
            with pg.expect_download() as d: pg.click(sel)
            path = os.path.join(tmp, d.value.suggested_filename); d.value.save_as(path); return path
        def put(name, text):
            path = os.path.join(tmp, name); open(path, "w", encoding="utf-8").write(text); return path
        def pick(kind, path):
            with pg.expect_file_chooser() as fc: pg.click(f'[data-dimp="{kind}"]')
            fc.value.set_files(path)
        pg.click("#dl"); pg.wait_for_selector("#dsep"); chk("Data tab opens", pg.is_visible("#dt") and not pg.is_visible("#ed"), True)
        for k in HEAD:
            x = grab(f'[data-dx=tpl][data-ds={k}][data-fmt=xlsx]'); wb = load_workbook(x)
            chk(f"{k}: xlsx template has Data + Instructions sheets", wb.sheetnames, ["Data", "Instructions"])
            chk(f"{k}: xlsx template header", [c.value for c in wb["Data"][1]], HEAD[k])
            chk(f"{k}: xlsx template has example rows", wb["Data"].max_row >= 3 or k == "men", True)
            c = grab(f'[data-dx=tpl][data-ds={k}][data-fmt=csv]'); first = open(c, encoding="utf-8-sig").readline().strip()
            chk(f"{k}: csv template header", first, ",".join(HEAD[k]))
        pg.select_option("#dsep", "semi"); first = open(grab('[data-dx=tpl][data-ds=rec][data-fmt=csv]'), encoding="utf-8-sig").read().splitlines()
        chk("semicolon csv uses ; and decimal commas", (first[0], first[1]), ("Recipe;Servings;Ingredient;Amount;Unit", "Pancakes;4;Flour;200;g"))
        pg.select_option("#dsep", "comma")
        exp = open(grab('[data-dx=exp][data-ds=ing][data-fmt=csv]'), encoding="utf-8-sig").read()
        chk("ingredient export header", exp.splitlines()[0], ",".join(HEAD["ing"]))
        chk("ingredient export has the price list", "Flour,2,1,kg" in exp, True)

        # ---- recipes (semicolon file with decimal commas, skipped lines, unknown ingredient)
        pg.select_option("#dsep", "semi")
        f = put("rec.csv", "Recipe;Servings;Ingredient;Amount;Unit\nCrepes;6;Flour;250,5;g\n;;Milk;0,5;l\n;;Mystery spice;1;tsp\n;;Eggs;3;each\nWaffles;;Flour;1;kg\nBad one;2;Flour;1;bogus\n")
        pick("rec", f); chk("recipe preview appears", until("#dm-rec", "Import", 10), True)
        t = T("#dm-rec"); print("   ", t.replace("\n", " | ")[:260])
        chk("preview counts recipes and lines", "3 recipes, 5 lines" in t, True)
        chk("preview lists unknown ingredient", "Mystery spice" in t, True)
        chk("preview lists the skipped line and why", "bogus" in t and "will be skipped" in t, True)
        chk("nothing imported before confirming", pg.locator('#list button:has-text("Crepes")').count(), 0)
        pg.click("[data-dno=rec]"); chk("cancel clears the preview", T("#dm-rec"), "")
        pick("rec", f); until("#dm-rec", "Import"); pg.click("[data-dok=rec]"); chk("recipes imported", until("#dm-rec", "Imported 3 new and replaced 0."), True)
        pg.click("#rl"); pg.wait_for_selector("#ed", state="visible")
        pg.click('#list button:has-text("Crepes")')
        chk("servings imported", pg.input_value("#bs"), "6")
        chk("four ingredient lines", pg.locator("#tb tr").count(), 4)
        chk("decimal comma amount read as 250.5", pg.input_value("#tb tr:nth-child(1) [data-k=q]"), "250.5")
        chk("unit imported", pg.input_value("#tb tr:nth-child(1) [data-k=u]"), "g")
        chk("price filled from the price list", pg.input_value("#tb tr:nth-child(1) [data-k=price]"), "2")
        chk("recipe has a cost", T("#t1") not in ("–", ""), True)
        chk("recipe default servings is 4", (pg.click('#list button:has-text("Waffles")') or pg.input_value("#bs")), "4")
        chk("recipe whose lines were all skipped is still created", pg.locator('#list button:has-text("Bad one")').count(), 1)
        pg.click("#dl"); pg.wait_for_selector("#dsep")
        pick("rec", f); until("#dm-rec", "Import"); t = T("#dm-rec")
        chk("re-import replaces by name", "New: 0." in t and "will be replaced: 3" in t, True)
        pg.click("[data-dok=rec]"); until("#dm-rec", "Imported 0 new and replaced 3.")
        pg.click("#rl"); pg.click('#list button:has-text("Crepes")'); chk("still four lines after replacing", pg.locator("#tb tr").count(), 4)
        pg.click("#dl"); pg.wait_for_selector("#dsep")
        out = grab('[data-dx=exp][data-ds=rec][data-fmt=csv]'); txt = open(out, encoding="utf-8-sig").read()
        chk("export uses semicolons and decimal commas", "Crepes;6;Flour;250,5;g" in txt, True)
        pick("rec", out); until("#dm-rec", "Import"); t = T("#dm-rec")
        chk("exported recipes import back unchanged (all replaced, none new)", "New: 0." in t and "skipped" not in t, True)
        pg.click("[data-dok=rec]"); until("#dm-rec", "Imported 0 new")
        pg.click("#rl"); pg.click('#list button:has-text("Bread")')
        chk("re-importing a recipe keeps its photos and steps", (pg.locator("#ph img").count(), pg.locator("#sp > li").count()), (2, 2))
        pg.click("#dl"); pg.wait_for_selector("#dsep")
        pg.select_option("#dsep", "comma")
        xl = grab('[data-dx=exp][data-ds=rec][data-fmt=xlsx]'); ws = load_workbook(xl)["Data"]; rows = [[c.value for c in r] for r in ws.iter_rows()]
        chk("xlsx export header", rows[0], HEAD["rec"])
        cr = [r for r in rows if r[0] == "Crepes"]
        chk("xlsx export has the recipe lines with numeric amounts", (len(cr), cr[0][3]), (4, 250.5))
        bad = put("nocols.csv", "Foo,Bar\n1,2\n"); pick("rec", bad)
        chk("file with the wrong columns is explained", until("#dm-rec", "Couldn’t find column(s)"), True)

        # ---- menu items
        m = put("men.csv", "Menu item,Category,Net price,Gross price,VAT %,Target food cost %,Type,Component,Amount,Unit\nCrepe plate,Desserts,10,,6,25,Recipe,Crepes,1,\n,,,,,,Ingredient,Eggs,2,each\n,,,,,,Recipe,Ghost recipe,1,\nGross only,Mains,,121,21,,Ingredient,Flour,100,g\n")
        pick("men", m); chk("menu preview appears", until("#dm-men", "Import", 10), True); t = T("#dm-men")
        chk("menu preview counts", "2 menu items, 3 lines" in t, True)
        chk("missing recipe is reported", "Ghost recipe" in t, True)
        pg.click("[data-dok=men]"); chk("menu imported", until("#dm-men", "Imported 2 new and replaced 0."), True)
        pg.click("#ml"); pg.wait_for_selector("#mnew"); pg.click('[data-mid]:has-text("Crepe plate")')
        chk("net price", pg.input_value("#mprice"), "10"); chk("gross price from net and VAT", pg.input_value("#mgross"), "10.6")
        chk("VAT", pg.input_value("#mvat"), "6"); chk("target", pg.input_value("#mtg"), "25"); chk("category", pg.input_value("#mcat"), "Desserts")
        chk("recipe component linked", (pg.input_value("#mnb tbody tr:nth-child(1) [data-mf=t]"), pg.locator("#mnb tbody tr:nth-child(1) [data-mf=rid] option:checked").inner_text()), ("r", "Crepes"))
        chk("ingredient component", (pg.input_value("#mnb tbody tr:nth-child(2) [data-mf=n]"), pg.input_value("#mnb tbody tr:nth-child(2) [data-mf=q]")), ("Eggs", "2"))
        chk("two components (unknown recipe skipped)", pg.locator("#mnb tbody tr").count(), 2)
        chk("menu item has a cost", T("#mt1") not in ("–", ""), True)
        pg.click('[data-mid]:has-text("Gross only")')
        chk("gross-only item: net derived", (pg.input_value("#mprice"), pg.input_value("#mgross")), ("100", "121"))
        pg.click("#dl"); pg.wait_for_selector("#dsep")
        mo = grab('[data-dx=exp][data-ds=men][data-fmt=csv]'); rows = list(csv.reader(open(mo, encoding="utf-8-sig")))
        chk("menu export header", rows[0], HEAD["men"])
        chk("menu export has recipe component by name", any(r[0] == "Crepe plate" and r[6] == "Recipe" and r[7] == "Crepes" for r in rows), True)
        pick("men", mo); until("#dm-men", "Import"); t = T("#dm-men")
        chk("exported menu imports back unchanged", "New: 0." in t and "skipped" not in t, True)
        pg.click("[data-dok=men]"); until("#dm-men", "Imported 0 new")
        mx = grab('[data-dx=exp][data-ds=men][data-fmt=xlsx]'); ws = load_workbook(mx)["Data"]
        chk("menu xlsx export", [c.value for c in ws[1]], HEAD["men"])

        # ---- ingredients: exported file imports back through the price list importer
        ing = grab('[data-dx=exp][data-ds=ing][data-fmt=csv]')
        pick("ing", ing); pg.wait_for_selector("#pb [data-um]", timeout=10000)
        chk("ingredient import opens the price list preview", pg.is_visible("#pb"), True)
        pg.click("#ia"); chk("exported prices import back (all updated)", until("#im", "Imported 0 new and updated"), True)
        pg.click("#dl"); pg.wait_for_selector("#dsep")
        bk = grab('[data-dx=exp][data-ds=ing][data-fmt=xlsx]'); ws = load_workbook(bk)["Data"]
        chk("ingredient xlsx export", [c.value for c in ws[1]], HEAD["ing"])

    @section("users: add, edit, password, delete, own password, settings")
    def _():
        pg.click("#ul"); pg.wait_for_selector("#uadd")
        fill("#unm", "Kim Cook"); fill("#uun", "kim"); fill("#uem", "kim@x.test"); pg.select_option("#urs", "cook"); fill("#upw", "kim-pass-123"); pg.click("#uadd")
        pg.wait_for_selector('[data-uf=name]:near(:text("kim"))'); chk("user added", T("#um"), "User added.")
        uid = pg.locator('tr:has-text("kim") [data-uid]').first.get_attribute("data-uid")
        fill(f'[data-uid="{uid}"][data-uf=name]', "Kim C"); fill(f'[data-uid="{uid}"][data-uf=email]', "kim2@x.test")
        pg.select_option(f'[data-uid="{uid}"][data-uf=role]', "viewer"); settle()
        pg.uncheck(f'[data-uid="{uid}"][data-uf=active]'); settle(); pg.check(f'[data-uid="{uid}"][data-uf=active]'); settle()
        pg.click("#ul"); pg.click("#ul"); pg.wait_for_selector("#uadd")
        pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(1500)   # let the table finish redrawing before typing into it
        chk("role edit persisted", pg.input_value(f'[data-uid="{uid}"][data-uf=role]'), "viewer")
        chk("email edit persisted", pg.input_value(f'[data-uid="{uid}"][data-uf=email]'), "kim2@x.test")
        chk("active stays on", pg.is_checked(f'[data-uid="{uid}"][data-uf=active]'), True)
        fill(f'[data-upw="{uid}"]', "newpass-9999", blur=False)
        assert pg.input_value(f'[data-upw="{uid}"]') == "newpass-9999", "password box was redrawn while typing"
        pg.click(f'[data-uset="{uid}"]')
        chk("set user password", um("Password set"), True)
        c2 = br.new_context(); p2 = c2.new_page(); p2.goto(B + "/login"); p2.fill("#u", "kim2@x.test"); p2.fill("#p", "newpass-9999"); p2.click("#b")
        p2.wait_for_url(B + "/"); chk("user signs in by email with the new password", True, True); c2.close()
        chk("own role dropdown is locked", pg.is_disabled(f'[data-uid="{pg.locator("tr:has-text(\"" + AU + "\") [data-uid]").first.get_attribute("data-uid")}"][data-uf=role]'), True)
        fill("#upc", AP, blur=False); fill("#upn", "abcdefgh1", blur=False); fill("#upn2", "different1", blur=False); pg.click("#upb")
        chk("mismatching passwords refused", um("don’t match"), True)
        # settings
        chk("sign-in required by default", pg.is_checked("#sreq"), True)
        pg.uncheck("#sreq"); pg.select_option("#srole", "viewer"); pg.click("#sset"); chk("settings saved", um("Settings saved"), True)
        c3 = br.new_context(); p3 = c3.new_page(); p3.goto(B + "/"); p3.wait_for_selector("#ed")
        me = json.loads(p3.evaluate("fetch('/api/me').then(r=>r.text())"))
        chk("open access applies to anonymous visitors", (me.get("open"), me.get("role")), (True, "viewer")); c3.close()
        pg.click("#ul"); pg.click("#ul"); pg.wait_for_selector("#sreq")
        pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(1000)
        pg.check("#sreq"); pg.click("#sset"); chk("sign-in turned back on", um("Settings saved"), True)
        c4 = br.new_context(); p4 = c4.new_page(); r = p4.goto(B + "/"); [p4.wait_for_timeout(250) for _ in range(20) if not p4.url.endswith("/login")]; chk("anonymous is sent to sign in again", p4.url.endswith("/login"), True); c4.close()
        pg.click(f'[data-udel="{uid}"]'); chk("delete asks to confirm", pg.locator(f'[data-udel="{uid}"]').inner_text(), "Sure?")
        pg.click(f'[data-udel="{uid}"]'); pg.wait_for_selector(f'[data-uid="{uid}"]', state="detached")
        for _ in range(40):
            if T("#um") == "User deleted.": break
            pg.wait_for_timeout(100)
        chk("user deleted", T("#um"), "User deleted.")
        fill("#upc", AP, blur=False); fill("#upn", "abcdefgh1", blur=False); fill("#upn2", "abcdefgh1", blur=False); pg.click("#upb")
        chk("change own password", um("Password changed"), True)

    @section("navigation")
    def _():
        for t, sel in [("pl", "#pb"), ("vl", "#vd"), ("ml", "#mn"), ("ul", "#us")]:
            pg.click("#" + t); chk(t + " opens its tab", pg.is_visible(sel) and not pg.is_visible("#ed"), True)
            chk(t + " tab highlighted", "on" in (pg.get_attribute("#" + t, "class") or ""), True)
            pg.click("#" + t); chk(t + " again does nothing", pg.is_visible(sel) and not pg.is_visible("#ed"), True)
            pg.click("#rl"); chk("Recipes tab leaves " + t, pg.is_visible("#ed") and not pg.is_visible(sel), True)
        pg.click("#pl"); pg.click("#rl"); chk("Recipes tab returns to the recipe", pg.is_visible("#ed"), True)
        pg.click("#ul"); pg.click("#new"); chk("New recipe leaves other tabs", pg.is_visible("#ed"), True)

    @section("login page")
    def _():
        c = br.new_context(); q = c.new_page(); q.goto(B + "/login")
        q.fill("#u", AU); q.fill("#p", "wrong-password"); q.click("#b"); q.wait_for_timeout(800)
        chk("wrong password stays on login", q.url.endswith("/login"), True)
        chk("error message shown", len(q.inner_text("body").lower().split("incorrect")) > 1 or len(q.inner_text("body").lower().split("invalid")) > 1 or len(q.inner_text("body").lower().split("wrong")) > 1, True)
        c.close()

    @section("sign out and back in with the new password")
    def _():
        pg.click("#ul"); pg.wait_for_selector("#uout"); pg.click("#uout"); pg.wait_for_url(B + "/login"); pg.fill("#u", AU); pg.fill("#p", "abcdefgh1"); pg.click("#b")
        pg.wait_for_url(B + "/"); chk("signed in again with the changed password", True, True)

    chk("no JavaScript errors on any page", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
