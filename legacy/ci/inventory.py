"""Inventory: stations, locations, stock, minimums, barcodes, scanning, making a recipe, shopping list, roles.
Usage: python3 ci/inventory.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)
No barcode database is contacted: the test turns every service off first."""
import sys, json, base64, tempfile, os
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
    ctx = br.new_context(viewport={"width": 1280, "height": 1000}, permissions=[])
    pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    def settle(ms=400): pg.wait_for_timeout(ms)
    H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
    def call(method, path, body=None, c=None):
        r = (c or ctx).request.fetch(B + "/api/v1" + path, method=method, headers=H, data=json.dumps(body) if body is not None else None)
        try: d = r.json()
        except Exception: d = None
        return r.status, d
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b")
    pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()

    # ---------- no barcode services: nothing leaves the machine
    s, d = call("GET", "/inventory/providers")
    chk("providers listed, 5 kinds", (s, [x["id"] for x in d["data"]]), (200, ["off", "upcitemdb", "goupc", "barcodelookup", "custom"]))
    s, d = call("PUT", "/inventory/providers", {"providers": [{"id": "off", "enabled": False}]})
    chk("services switched off", (s, [x["enabled"] for x in d["data"]]), (200, [False] * 5))
    s, d = call("PUT", "/inventory/providers", {"providers": [{"id": "custom", "enabled": True, "url": "http://x/{code}", "map": {}}]})
    chk("custom provider needs a name path", s, 400)
    s, d = call("PUT", "/inventory/providers", {"providers": [{"id": "custom", "enabled": False, "url": "ftp://x/{code}"}]})
    chk("custom provider must be http(s)", s, 400)
    s, d = call("PUT", "/inventory/providers", {"providers": [{"id": "goupc", "enabled": False, "key": "secretkey1234"}]})
    chk("key stored but masked", [x for x in d["data"] if x["id"] == "goupc"][0]["key"], "••••1234")
    s, d = call("PUT", "/inventory/providers", {"providers": [{"id": "goupc", "enabled": False, "key": "••••1234"}]})
    chk("masked key sent back keeps the real one", [x for x in d["data"] if x["id"] == "goupc"][0]["keySet"], True)

    # ---------- price list and recipe through the API
    ings = [("Flour", 2, 1, "kg", "Dry goods", "Metro"), ("Sugar", 1.5, 1, "kg", "Dry goods", "Metro"), ("Lime", 3, 1, "kg", "Produce", "Fresh Co"),
            ("Gin", 25, 0.7, "l", "Spirits", "Bar Supply"), ("Tonic", 9, 24, "each", "Mixers", "Bar Supply")]
    for n, pr, q, u, c, v in ings:
        s, _ = call("POST", "/ingredients", {"name": n, "price": pr, "packSize": q, "unit": u, "category": c, "vendor": v}); chk("ingredient " + n, s, 201)
    s, d = call("POST", "/recipes", {"name": "Sponge", "servings": 4, "items": [{"ingredient": "Flour", "quantity": 400, "unit": "g"}, {"ingredient": "Sugar", "quantity": 200, "unit": "g"}, {"ingredient": "Lime", "quantity": 2, "unit": "each"}]})
    chk("recipe created", s, 201); rid = d["id"]
    s, d = call("POST", "/recipes", {"name": "Gin tonic", "servings": 1, "items": [{"ingredient": "Gin", "quantity": 50, "unit": "ml"}, {"ingredient": "Tonic", "quantity": 1, "unit": "each"}]})
    gid = d["id"]

    # ---------- stations and locations
    s, d = call("GET", "/inventory/stations"); chk("a Kitchen station exists from the start", [x["name"] for x in d["data"]], ["Kitchen"]); kit = d["data"][0]["id"]
    s, d = call("POST", "/inventory/stations", {"name": "Bar"}); chk("add station", s, 201); bar = d["id"]
    s, d = call("POST", "/inventory/stations", {"name": " bar "}); chk("duplicate station refused", s, 409)
    s, d = call("POST", "/inventory/locations", {"name": "Dry store", "station": kit}); chk("add location", s, 201); dry = d["id"]
    s, d = call("POST", "/inventory/locations", {"name": "Walk-in", "station": kit}); walk = d["id"]
    s, d = call("POST", "/inventory/locations", {"name": "Bar fridge", "station": bar}); fridge = d["id"]
    s, d = call("POST", "/inventory/locations", {"name": "Dry store", "station": kit}); chk("duplicate location in a station refused", s, 409)
    s, d = call("POST", "/inventory/locations", {"name": "Dry store", "station": bar}); chk("same name in another station is fine", s, 201)
    s, d = call("POST", "/inventory/locations", {"name": "X", "station": "nope"}); chk("unknown station", s, 404)

    # ---------- stock
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "set": 1}, {"item": "sugar", "location": dry, "set": 3}, {"item": "lime", "location": walk, "set": 10},
                                                           {"item": "gin", "location": fridge, "set": 2}, {"item": "tonic", "location": fridge, "set": 6}]})
    chk("stock set", s, 200)
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "delta": 1}]}); chk("plus one", [x["quantity"] for x in d["data"]], [2])
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "delta": -5}]}); chk("minus never goes below zero", [x["quantity"] for x in d["data"]], [0])
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "set": 1}]})
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "ghost", "location": dry, "set": 1}]}); chk("ingredient must exist in the price list", s, 404)
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry}]}); chk("needs delta or set", s, 400)
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "set": "x"}]}); chk("quantity must be a number", s, 400)
    # flour is also kept in the walk-in: totals add up per station
    call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": walk, "set": 4}]})
    s, d = call("GET", "/inventory?station=" + kit); fl = [x for x in d["data"] if x["id"] == "flour"][0]
    chk("flour in two locations of the kitchen", (fl["quantity"], len(fl["stock"])), (5, 2))
    s, d = call("GET", "/inventory?station=" + bar); chk("bar sees only its own items", sorted(x["id"] for x in d["data"]), ["gin", "tonic"])
    s, d = call("GET", "/inventory?location=" + walk); chk("location filter", sorted(x["id"] for x in d["data"]), ["flour", "lime"])
    s, d = call("GET", "/inventory?category=Spirits"); chk("category filter", [x["id"] for x in d["data"]], ["gin"])
    s, d = call("GET", "/inventory?vendor=Metro"); chk("vendor filter", sorted(x["id"] for x in d["data"]), ["flour", "sugar"])
    s, d = call("GET", "/inventory?q=ton"); chk("search", [x["id"] for x in d["data"]], ["tonic"])

    # ---------- minimums are per station
    s, d = call("PATCH", "/inventory/items/flour", {"station": kit, "minimum": 6}); chk("minimum set", d["low"], True)
    s, d = call("PATCH", "/inventory/items/flour", {"station": bar, "minimum": 1}); chk("bar minimum is separate; flour not stocked at the bar is low there", sorted(d["lowStations"]), sorted([kit, bar]))
    s, d = call("PATCH", "/inventory/items/flour", {"station": bar, "minimum": 0}); chk("minimum 0 clears it", d["lowStations"], [kit])
    call("PATCH", "/inventory/items/tonic", {"station": bar, "minimum": 12})
    call("PATCH", "/inventory/items/gin", {"station": bar, "minimum": 1})
    s, d = call("GET", "/inventory/low"); chk("shopping list rows", sorted((x["name"], x["stationName"], x["toOrder"]) for x in d["data"]), [("Flour", "Kitchen", 1), ("Tonic", "Bar", 6)])
    chk("grouped by station then vendor", sorted((g["stationName"], g["vendor"]) for g in d["groups"]), [("Bar", "Bar Supply"), ("Kitchen", "Metro")])
    s, d = call("GET", "/inventory?low=true"); chk("low filter", sorted(x["id"] for x in d["data"]), ["flour", "tonic"])
    s, d = call("GET", "/inventory/summary"); chk("summary counts low items", d["lowCount"], 2)
    s, d = call("PATCH", "/inventory/items/flour", {"unit": "g"}); chk("unit change converts stock and minimum", (d["quantity"], d["minimums"][kit]), (5000, 6000))
    s, d = call("PATCH", "/inventory/items/flour", {"unit": "kg"})
    s, d = call("PATCH", "/inventory/items/flour", {"unit": "l"}); chk("a different kind of unit is refused while stocked", s, 409)

    # ---------- barcodes
    s, d = call("POST", "/inventory/barcodes", {"item": "gin"}); chk("make my own barcode", (s, len(d["code"]), d["code"][0], d["internal"]), (201, 13, "2", True))
    ean = d["code"]; chk("check digit is right", sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(ean)) % 10, 0)
    s, d = call("POST", "/inventory/barcodes", {"item": "tonic", "code": ean}); chk("a barcode belongs to one ingredient", s, 409)
    s, d = call("POST", "/inventory/barcodes", {"item": "tonic", "code": "5000112637922"}); chk("link a product barcode", s, 201)
    s, d = call("POST", "/inventory/barcodes", {"item": "tonic", "code": "bad code!"}); chk("bad characters refused", s, 400)
    s, d = call("POST", "/inventory/scan", {"code": "5000112637922", "location": fridge}); chk("scan known: +1", (s, d["known"], d["change"]["after"]), (200, True, 7))
    s, d = call("POST", "/inventory/scan", {"code": "5000112637922", "location": fridge, "mode": "remove", "quantity": 3}); chk("scan remove 3", d["change"]["after"], 4)
    s, d = call("POST", "/inventory/scan", {"code": "5000112637922", "location": fridge, "mode": "set", "quantity": 24}); chk("scan set 24", d["change"]["after"], 24)
    call("POST", "/inventory/barcodes", {"item": "tonic", "code": "012345678905"})
    s, d = call("POST", "/inventory/scan", {"code": "0012345678905", "location": fridge}); chk("a UPC-A scanned as EAN-13 still matches", (d["known"], d["change"]["after"]), (True, 25))
    s, d = call("POST", "/inventory/scan", {"code": "9999999999994", "location": fridge}); chk("scan unknown: not found, nothing changes", (s, d["known"], d["found"]), (200, False, False))
    s, d = call("GET", "/inventory/lookup/9999999999994"); chk("lookup says not found", (d["found"], d["tried"]), (False, []))

    # ---------- making a recipe
    s, d = call("POST", "/inventory/make", {"recipe": rid, "servings": 8, "station": kit, "dryRun": True})
    lines = {x["item"]: x for x in d["lines"]}
    chk("preview scales by servings (8 of 4 = x2)", (lines["flour"]["need"], lines["sugar"]["need"]), (0.8, 0.4))
    chk("lime counted in kg but the recipe says 'each': flagged", lines["lime"]["status"], "unit")
    s, d = call("GET", "/inventory/items/flour"); chk("preview changed nothing", d["quantity"], 5)
    s, d = call("POST", "/inventory/make", {"recipe": rid, "servings": 8, "station": kit}); chk("make", s, 200)
    s2, f = call("GET", "/inventory/items/flour"); chk("flour 5 - 0.8", round(f["quantity"], 4), 4.2)
    chk("response names what is now low", [x["item"] for x in d["nowLow"]], ["flour"])
    chk("sugar 3 - 0.4", round(call("GET", "/inventory/items/sugar")[1]["quantity"], 4), 2.6)
    s, u = call("POST", "/inventory/log/" + d["logId"] + "/undo"); chk("undo", s, 200)
    chk("stock restored", round(call("GET", "/inventory/items/flour")[1]["quantity"], 4), 5)
    s, u = call("POST", "/inventory/log/" + d["logId"] + "/undo"); chk("undo only once", s, 409)
    s, d = call("POST", "/inventory/make", {"recipe": rid, "servings": 400, "station": kit, "dryRun": True}); chk("shortage reported", [x["status"] for x in d["lines"] if x["item"] == "flour"], ["short"])
    s, d = call("POST", "/inventory/make", {"recipe": gid, "servings": 3, "station": bar}); chk("gin tonic in ml of a litre-counted item", (s, [round(x.get("need", 0), 4) for x in d["lines"]]), (200, [0.15, 3]))
    chk("gin 2 l - 0.15", round(call("GET", "/inventory/items/gin")[1]["quantity"], 4), 1.85)
    s, d = call("POST", "/inventory/make", {"recipe": rid, "servings": 4, "station": "nope"}); chk("unknown station", s, 404)
    s, d = call("GET", "/inventory/log"); chk("log has the makes", [x["type"] for x in d["data"]][:2], ["make", "make"])

    # ---------- rename keeps stock and barcodes
    s, d = call("PATCH", "/ingredients/sugar", {"name": "Caster sugar"}); chk("rename ingredient", s, 200)
    s, d = call("GET", "/inventory/items/caster%20sugar"); chk("stock followed the rename", (s, d["quantity"]), (200, 3))

    # ---------- roles
    for u, role in [("mgr", "manager"), ("cooky", "cook"), ("viewy", "viewer")]:
        s, _ = ctx.request.fetch(B + "/api/users", method="POST", headers=H, data=json.dumps({"username": u, "name": u, "password": "password123", "role": role})).status, None
    def as_user(u):
        c = br.new_context(); c.request.fetch(B + "/api/login", method="POST", headers=H, data=json.dumps({"username": u, "password": "password123"})); return c
    cc, vv, mm = as_user("cooky"), as_user("viewy"), as_user("mgr")
    s, d = call("GET", "/inventory", c=cc); chk("cook reads inventory, without vendors", (s, "vendor" in d["data"][0]), (200, False))
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "delta": 1}]}, c=cc); chk("cook can count stock", s, 200)
    s, d = call("POST", "/inventory/locations", {"name": "Z", "station": kit}, c=cc); chk("cook cannot add locations", s, 403)
    s, d = call("PATCH", "/inventory/items/flour", {"station": kit, "minimum": 1}, c=cc); chk("cook cannot set minimums", s, 403)
    s, d = call("PUT", "/inventory/providers", {"providers": []}, c=mm); chk("only admin changes barcode services", s, 403)
    s, d = call("POST", "/inventory/locations", {"name": "Pass", "station": kit}, c=mm); chk("manager adds locations", s, 201)
    s, d = call("GET", "/inventory/providers", c=mm); chk("manager sees no keys", [x for x in d["data"] if "key" in x], [])
    s, d = call("POST", "/inventory/adjust", {"changes": [{"item": "flour", "location": dry, "delta": 1}]}, c=vv); chk("viewer cannot change stock", s, 403)
    s, d = call("GET", "/inventory", c=vv); chk("viewer can read", s, 200)
    s, d = call("DELETE", "/inventory/stations/" + kit); chk("station with locations can't be deleted", s, 409)
    s, d = call("DELETE", "/inventory/locations/" + walk); chk("location with stock can't be deleted", s, 409)

    # ================= UI =================
    call("POST", "/inventory/adjust", {"changes": [{"item": "tonic", "location": fridge, "set": 5}]})
    call("PATCH", "/inventory/items/flour", {"station": kit, "minimum": 50})
    pg.reload(); pg.wait_for_selector("#ed"); settle(800)
    chk("nav badge counts low items", T("#ilb"), "2")
    pg.click("#il"); pg.wait_for_selector("#iqs"); settle()
    chk("inventory tab opens", pg.is_visible("#iv"), True)
    chk("low-stock banner", "running low" in T("#ilowbox"), True)
    n_all = pg.locator("#ilist tbody tr:not(.iex)").count()
    chk("rows listed", n_all >= 5, True)
    chk("no steppers before anything is selected", pg.locator("[data-iplus]").count(), 0)
    # filters
    pg.select_option("#ist", bar); settle(300)
    chk("filter by station", sorted(pg.locator("#ilist tbody tr:not(.iex) td:nth-child(2) > b").all_inner_texts()), ["Gin", "Tonic"])
    pg.select_option("#ist", ""); pg.select_option("#ica", "Dry goods"); settle(300)
    chk("filter by category", sorted(pg.locator("#ilist tbody tr:not(.iex) td:nth-child(2) > b").all_inner_texts()), ["Caster sugar", "Flour"])
    pg.select_option("#ica", ""); pg.select_option("#ive", "Fresh Co"); settle(300)
    chk("filter by vendor", pg.locator("#ilist tbody tr:not(.iex) td:nth-child(2) > b").all_inner_texts(), ["Lime"])
    pg.select_option("#ive", ""); pg.select_option("#ilo", fridge); settle(300)
    chk("filter by location", sorted(pg.locator("#ilist tbody tr:not(.iex) td:nth-child(2) > b").all_inner_texts()), ["Gin", "Tonic"])
    pg.select_option("#ilo", ""); settle(200)
    # select, select all, stepper
    pg.check('[data-isel="tonic"]'); settle(300)
    chk("stepper appears for a selected row", (pg.locator('[data-iminus^="tonic|"]').count(), pg.locator('[data-iplus^="tonic|"]').count()), (1, 1))
    chk("number between the buttons", pg.input_value('[data-iset^="tonic|"]'), "5")
    pg.click('[data-iplus^="tonic|"]'); settle(500)
    chk("plus adds 1", pg.input_value('[data-iset^="tonic|"]'), "6")
    pg.click('[data-iminus^="tonic|"]'); pg.click('[data-iminus^="tonic|"]'); settle(500)
    chk("minus twice", pg.input_value('[data-iset^="tonic|"]'), "4")
    pg.fill('[data-iset^="tonic|"]', "7.5"); pg.keyboard.press("Tab"); settle(500)
    chk("typed number is saved", pg.input_value('[data-iset^="tonic|"]'), "7.5")
    chk("low badge shown after dropping below minimum", "Low" in pg.inner_text('tr:has([data-isel="tonic"])'), True)
    chk("not selected rows have no stepper", pg.locator('[data-iplus^="gin|"]').count(), 0)
    pg.check("#isa"); settle(300)
    chk("select all selects every shown row", T("#isn").split()[0], str(pg.locator("[data-isel]").count()))
    chk("steppers on all selected", pg.locator("[data-iplus]").count() >= 5, True)
    pg.uncheck("#isa"); settle(200)
    chk("select all off clears", pg.locator("[data-iplus]").count(), 0)
    # step size
    pg.check('[data-isel="flour"]'); settle(200); pg.fill("#istep", "0.5"); pg.keyboard.press("Tab"); settle(300)
    f0 = float(pg.locator('[data-iset^="flour|"]').first.input_value()); pg.click('[data-iplus^="flour|"]'); settle(400)
    chk("custom step", float(pg.locator('[data-iset^="flour|"]').first.input_value()), f0 + 0.5)
    # bulk minimum
    pg.check('[data-isel="caster sugar"]'); pg.click("#ibmin"); settle(200)
    pg.select_option("#bmst", kit); pg.fill("#bmv", "10"); pg.click("#bmok"); settle(600)
    chk("bulk minimum sets low", "Low" in pg.inner_text('tr:has([data-isel="caster sugar"])'), True)
    # add ingredient to a location
    pg.click("#iaddb"); pg.fill("#aing", "Gin"); pg.select_option("#aloc", dry); pg.fill("#aqty", "1"); pg.click("#aok"); settle(600)
    chk("add ingredient to a second location", T("#imsg").startswith("Added"), True)
    # stations & locations manager
    pg.click("#imanb"); pg.fill("#nsn", "Pastry"); pg.click("#nsa"); settle(500)
    chk("station added in the UI", "Pastry" in pg.inner_html("#ipanel"), True)
    pg.click("#imanb"); settle(100)
    # ---- scanning: unknown code -> link to an ingredient, then known
    pg.click("#iscanb"); settle(200)
    pg.select_option("#isl", fridge); pg.fill("#icode", "4006381333931"); pg.press("#icode", "Enter"); settle(700)
    chk("unknown barcode shows the link/create form", pg.is_visible("#ulinkb") and pg.is_visible("#ucreate"), True)
    chk("says it wasn't found", "wasn’t found" in T("#iscanres"), True)
    pg.fill("#ulink", "Tonic"); pg.click("#ulinkb"); settle(800)
    chk("linked and applied", "Tonic: +1" in T("#imsg"), True)
    pg.fill("#icode", "4006381333931"); pg.press("#icode", "Enter"); settle(600)
    chk("second scan is known", "Tonic: +1" in T("#imsg"), True)
    # create a new ingredient from an unknown barcode
    pg.fill("#icode", "8710400000017"); pg.press("#icode", "Enter"); settle(600)
    pg.fill("#un", "Ginger beer"); pg.fill("#uc", "Mixers"); pg.fill("#uv", "Bar Supply"); pg.fill("#up", "12"); pg.fill("#uq", "24"); pg.select_option("#uu", "each"); pg.click("#ucreate"); settle(1000)
    chk("created ingredient from barcode", "Ginger beer: +1" in T("#imsg"), True)
    s, d = call("GET", "/ingredients/ginger%20beer"); chk("it is in the price list", (s, d["price"], d["vendor"]), (200, 12, "Bar Supply"))
    # barcode from a photo
    data = pg.evaluate("""async()=>{await new Promise((ok,no)=>{if(window.JsBarcode)return ok();const s=document.createElement('script');s.src='/vendor/JsBarcode.all.min.js';s.onload=ok;s.onerror=no;document.head.appendChild(s)});
      const c=document.createElement('canvas');JsBarcode(c,'5000112637922',{format:'EAN13',width:3,height:100,margin:20,background:'#ffffff'});return c.toDataURL('image/png')}""")
    f = os.path.join(tempfile.mkdtemp(), "ean.png"); open(f, "wb").write(base64.b64decode(data.split(",")[1]))
    pg.set_input_files("#iphotof", f); settle(1500)
    chk("barcode read from a photo", "Tonic: +1" in T("#imsg") or "Tonic" in T("#imsg"), True)
    # ---- print labels
    pg.click("#iscanb"); settle(150)
    pg.click("#ibclr"); settle(150)
    pg.check('[data-isel="lime"]'); pg.check('[data-isel="gin"]'); pg.click("#ibprint"); settle(1200)
    chk("labels drawn as barcodes", pg.locator("#ilabels .lab svg").count(), 2)
    chk("label has the ingredient name", "Lime" in T("#ilabels"), True)
    chk("lime got an in-store barcode", call("GET", "/inventory/items/lime")[1]["barcodes"][0]["internal"], True)
    pg.fill("#lcopies", "3"); pg.evaluate("(()=>{window.print=()=>{window.__printed=(window.__printed||0)+1};return 0})()"); pg.click("#lprint"); settle(900)
    chk("copies", pg.locator("#ilabels .lab").count(), 6)
    chk("print called with the labels in the print area", (pg.evaluate("window.__printed"), pg.locator("#iprint .lab").count()), (1, 6))
    pg.click("#lclose"); settle(150)
    # ---- shopping list
    pg.click("#ishopb"); settle(700)
    chk("shopping list grouped by station and vendor", "Bar" in T("#ipanel") and "Bar Supply" in T("#ipanel") and "Metro" in T("#ipanel"), True)
    chk("filters are shown", pg.locator("#shst").count() >= 1 and pg.locator("#shq").count() == 1, True)
    pg.select_option("#shst", label="Bar"); settle(200)
    chk("station filter hides the other station", ("Tonic" in T("#shres"), "Flour" in T("#shres")), (True, False))
    pg.select_option("#shst", label="All stations"); pg.fill("#shq", "flo"); settle(200)
    chk("search filters by name", ("Flour" in T("#shres"), "Tonic" in T("#shres")), (True, False))
    chk("count shows the filtered total", T("#shres").split("\n")[0], "1 of 3 items")
    pg.fill("#shq", "zzz"); settle(200)
    chk("empty result is explained", "No ingredient" in T("#shres"), True)
    pg.click("#shclr"); settle(300)
    chk("clearing brings everything back", ("Flour" in T("#shres"), "Tonic" in T("#shres")), (True, True))
    pg.click("#ishopb"); settle(150)
    # ---- barcode services (admin)
    pg.click("#iprovb"); settle(700)
    chk("services panel lists the five kinds", pg.locator(".prov").count(), 5)
    chk("open food facts is off in this test", pg.locator('.prov[data-pid="off"] [data-pen]').is_checked(), False)
    pg.click("#iprovb"); settle(150)
    # ---- recipe: make it
    pg.click("#rl"); settle(300); pg.click("#list button >> text=Sponge"); settle(500)
    chk("make panel is in the recipe", pg.is_visible("#mkp"), True)
    pg.select_option("#mks", kit); pg.fill("#mkq", "4"); pg.click("#mkp"); settle(600)
    chk("preview lists ingredients", "Flour" in T("#mkr") and "Caster sugar" in T("#mkr"), True)
    before = call("GET", "/inventory/items/flour")[1]["quantity"]
    pg.click("#mkg"); settle(900)
    chk("made: inventory updated", "Inventory updated" in T("#mkr"), True)
    chk("flour went down by 0.4", round(before - call("GET", "/inventory/items/flour")[1]["quantity"], 4), 0.4)
    pg.click("#mkundo"); settle(700)
    chk("undo in the UI", round(call("GET", "/inventory/items/flour")[1]["quantity"], 4), round(before, 4))
    pg.fill("#mkq", "4000"); pg.click("#mkg"); settle(700)
    chk("shortage needs a second click", "Short by" in T("#mkr") and T("#mkg") == "Make anyway", True)
    # ---- phone layout and dark mode
    pg.set_viewport_size({"width": 390, "height": 800}); pg.click("#il"); settle(500)
    chk("no sideways scroll on a phone", pg.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"), True)
    pg.screenshot(path=os.environ.get("SHOT_DIR", tempfile.gettempdir()) + "/inv-phone.png")
    pg.set_viewport_size({"width": 1280, "height": 1000}); settle(200)
    pg.screenshot(path=os.environ.get("SHOT_DIR", tempfile.gettempdir()) + "/inv-desktop.png", full_page=True)
    # viewer UI
    vp = vv.new_page(); vp.goto(B + "/"); vp.wait_for_selector("#ed"); vp.wait_for_timeout(600); vp.click("#il"); vp.wait_for_selector("#iqs"); vp.wait_for_timeout(300)
    chk("viewer sees no add or scan write buttons", (vp.is_hidden("#iaddb"), vp.is_hidden("#imanb"), vp.is_hidden("#iprovb")), (True, True, True))
    vp.check('[data-isel="gin"]'); vp.wait_for_timeout(200)
    chk("viewer gets no plus/minus", vp.locator("[data-iplus]").count(), 0)
    cp = cc.new_page(); cp.goto(B + "/"); cp.wait_for_selector("#ed"); cp.wait_for_timeout(600); cp.click("#il"); cp.wait_for_selector("#iqs"); cp.wait_for_timeout(300)
    chk("cook sees no vendor filter and no manager buttons", (cp.locator("#ive").is_hidden(), cp.is_hidden("#imanb")), (True, True))
    cp.check('[data-isel="gin"]'); cp.wait_for_timeout(200)
    chk("cook gets plus/minus", cp.locator("[data-iplus]").count() >= 1, True)
    chk("no page errors", errs, [])
    br.close()
print("FAILED: %d" % bad if bad else "ALL PASSED"); sys.exit(1 if bad else 0)
