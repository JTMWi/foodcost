"""Nutrition: values on ingredients, recipe and menu totals, lookup settings, roles, and the UI.
Usage: python3 ci/nutrition.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)
No database is contacted: the lookup is switched off for the API checks and stubbed in the browser."""
import sys, json, os, tempfile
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
    ctx = br.new_context(viewport={"width": 1280, "height": 1000})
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

    # ---------- ingredients carry nutrition
    FL = {"energyKcal": 364, "fat": 1, "saturates": 0.2, "carbohydrate": 76, "sugars": 0.3, "fibre": 2.7, "protein": 10, "salt": 0.01, "gramsPerMl": 0.53,
          "source": {"name": "Wheat flour", "database": "usda", "id": "790018"}}
    s, d = call("POST", "/ingredients", {"name": "Flour", "price": 2, "packSize": 1, "unit": "kg", "nutrition": FL}); chk("ingredient with nutrition", s, 201)
    chk("returned per 100 g", (d["nutrition"]["per"], d["nutrition"]["energyKcal"], d["nutrition"]["gramsPerMl"], d["nutrition"]["source"]["database"]), ("100 g", 364, 0.53, "usda"))
    s, d = call("POST", "/ingredients", {"name": "Milk", "price": 1, "packSize": 1, "unit": "l", "nutrition": {"energyKcal": 46, "fat": 1.5, "carbohydrate": 4.8, "sugars": 4.8, "protein": 3.4, "salt": 0.1, "gramsPerMl": 1.03}}); chk("milk", s, 201)
    s, d = call("POST", "/ingredients", {"name": "Egg", "price": 3, "packSize": 12, "unit": "each", "nutrition": {"energyKcal": 143, "fat": 9.5, "saturates": 3.1, "carbohydrate": 0.7, "protein": 12.6, "gramsPerPiece": 50}}); chk("egg", s, 201)
    s, d = call("POST", "/ingredients", {"name": "Mystery", "price": 1, "packSize": 1, "unit": "kg"}); chk("no nutrition is null", (s, d["nutrition"]), (201, None))
    for bad_body, why in [({"fat": -1}, "negative"), ({"fat": "3"}, "text"), ({"fat": 1, "saturates": 2}, "saturates above fat"), ({"carbohydrate": 10, "sugars": 20}, "sugars above carbs"), ({"energyKcal": 5000}, "too many kcal"), ({"gramsPerMl": 0}, "zero density"), ({"fat": 150}, "over 100 g per 100 g")]:
        s, _ = call("POST", "/ingredients", {"name": "Bad " + why, "price": 1, "packSize": 1, "unit": "kg", "nutrition": bad_body}); chk("refused: " + why, s, 400)
    s, d = call("PATCH", "/ingredients/flour", {"price": 2.5}); chk("changing the price keeps nutrition", d["nutrition"]["energyKcal"], 364)
    s, d = call("PUT", "/ingredients/flour", {"name": "Flour", "price": 2.5, "packSize": 1, "unit": "kg"}); chk("PUT without nutrition keeps it", d["nutrition"]["energyKcal"], 364)
    s, d = call("PATCH", "/ingredients/flour", {"name": "Plain flour"}); chk("rename keeps nutrition", (d["id"], d["nutrition"]["energyKcal"]), ("plain flour", 364))
    s, d = call("PATCH", "/ingredients/plain%20flour", {"name": "Flour"})
    s, d = call("PATCH", "/ingredients/mystery", {"nutrition": {"protein": 5}}); chk("set later", (d["nutrition"]["protein"], d["nutrition"]["energyKcal"]), (5, None))
    s, d = call("PATCH", "/ingredients/mystery", {"nutrition": None}); chk("null removes it", d["nutrition"], None)

    # ---------- recipe and menu totals
    s, d = call("POST", "/recipes", {"name": "Pancakes", "servings": 4, "items": [{"ingredient": "Flour", "quantity": 200, "unit": "g"}, {"ingredient": "Milk", "quantity": 250, "unit": "ml"}, {"ingredient": "Egg", "quantity": 2, "unit": "each"}, {"ingredient": "Mystery", "quantity": 1, "unit": "g"}]})
    rid = d["id"]
    s, d = call("GET", "/recipes/" + rid + "/nutrition")
    kc = 728 + 250 * 1.03 * 0.46 + 143
    chk("recipe total kcal", d["total"]["energyKcal"], round(kc))
    chk("per serving", d["perServing"]["energyKcal"], round(kc / 4))
    chk("what could not be counted", d["missing"], [{"ingredient": "Mystery", "reason": "no nutrition data"}])
    chk("incomplete and partial fields", (d["complete"], "saturates" in d["partial"]), (False, True))
    s, d = call("GET", "/recipes/" + rid + "/nutrition?servings=8"); chk("scaled to 8 servings: same per serving, double total", (d["perServing"]["energyKcal"], d["total"]["energyKcal"]), (round(kc / 4), round(kc * 2)))
    s, d = call("GET", "/recipes/" + rid + "/nutrition?servings=0"); chk("servings must be above 0", s, 400)
    s, d = call("GET", "/recipes/nope/nutrition"); chk("unknown recipe", s, 404)
    s, d = call("POST", "/menu-items", {"name": "Pancake plate", "grossPrice": 10, "components": [{"type": "recipe", "recipeId": rid, "quantity": 2}, {"type": "ingredient", "ingredient": "Egg", "quantity": 1, "unit": "each"}]})
    mid = d["id"]
    s, d = call("GET", "/menu-items/" + mid + "/nutrition"); chk("menu item per portion", (s, d["perServing"]["energyKcal"]), (200, round(kc / 4 * 2 + 71.5)))
    s, d = call("GET", "/menu-items/nope/nutrition"); chk("unknown menu item", s, 404)

    # ---------- settings, search guard, roles
    s, d = call("GET", "/nutrition/settings"); chk("settings: demo key by default", (s, d["usda"]["usingDemoKey"], d["off"]["enabled"]), (200, True, True))
    s, d = call("PUT", "/nutrition/settings", {"usda": {"enabled": True, "key": "abcd-1234-WXYZ"}}); chk("key stored, masked", (d["usda"]["key"], d["usda"]["usingDemoKey"]), ("••••WXYZ", False))
    s, d = call("PUT", "/nutrition/settings", {"usda": {"key": "••••WXYZ"}}); chk("masked key keeps the real one", d["usda"]["keySet"], True)
    s, d = call("PUT", "/nutrition/settings", {"usda": {"key": "bad key!"}}); chk("bad key characters refused", s, 400)
    s, d = call("PUT", "/nutrition/settings", {"usda": {"enabled": False}, "off": {"enabled": False}}); chk("both databases off", (s, d["usda"]["enabled"], d["off"]["enabled"]), (200, False, False))
    s, d = call("GET", "/nutrition/search?q=flour"); chk("search with everything off", s, 400)
    s, d = call("GET", "/nutrition/search?q=f"); chk("search needs 2 letters", s, 400)
    s, d = call("GET", "/nutrition/search?q=flour&source=bogus"); chk("unknown source", s, 400)
    s, d = call("GET", "/nutrition/detail?source=usda&id=abc"); chk("bad food number", s, 400)
    call("PUT", "/nutrition/settings", {"usda": {"enabled": True}, "off": {"enabled": True}})
    for u, role in [("mgr", "manager"), ("cooky", "cook"), ("viewy", "viewer")]:
        ctx.request.fetch(B + "/api/users", method="POST", headers=H, data=json.dumps({"username": u, "name": u, "password": "password123", "role": role}))
    def as_user(u):
        c = br.new_context(); c.request.fetch(B + "/api/login", method="POST", headers=H, data=json.dumps({"username": u, "password": "password123"})); return c
    cc, vv, mm = as_user("cooky"), as_user("viewy"), as_user("mgr")
    s, d = call("GET", "/ingredients/flour", c=cc); chk("cook sees nutrition but no price", (d["nutrition"]["energyKcal"], "price" in d), (364, False))
    s, d = call("GET", "/recipes/" + rid + "/nutrition", c=cc); chk("cook reads recipe nutrition", s, 200)
    s, d = call("GET", "/menu-items/" + mid + "/nutrition", c=cc); chk("cook can't read menu items", s, 403)
    s, d = call("GET", "/menu-items/" + mid + "/nutrition", c=vv); chk("viewer reads menu nutrition", s, 200)
    s, d = call("GET", "/nutrition/search?q=flour", c=cc); chk("cook can't search", s, 403)
    s, d = call("GET", "/nutrition/search?q=flour", c=vv); chk("viewer can't search", s, 403)
    s, d = call("PUT", "/nutrition/settings", {"off": {"enabled": False}}, c=mm); chk("only admin changes settings", s, 403)
    s, d = call("GET", "/nutrition/settings", c=mm); chk("manager sees settings", s, 200)
    s, d = call("PATCH", "/ingredients/flour", {"nutrition": None}, c=cc); chk("cook can't edit", s, 403)

    # ================= UI =================
    STUB = {"data": [
        {"source": "usda", "id": "790018", "name": "Wheat flour, white", "brand": "", "type": "SR Legacy", "nutrition": {"kcal": 364, "fat": 1, "sat": 0.2, "carb": 76.3, "sugar": 0.3, "fiber": 2.7, "protein": 10.3, "salt": 0.01}},
        {"source": "off", "id": "123", "name": "Whole milk", "brand": "Dairy Co", "type": "Packaged product", "nutrition": {"kcal": 64, "fat": 3.6, "sat": 2.3, "carb": 4.7, "sugar": 4.7, "fiber": None, "protein": 3.3, "salt": 0.1}, "gml": 1, "note": "A liquid"}],
        "errors": [{"source": "off", "error": "The service took too long to answer."}]}
    pg.route("**/api/v1/nutrition/search*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(STUB)))
    pg.route("**/api/v1/nutrition/detail*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"gml": 0.53, "ge": None, "note": "0.53 g per ml"})))
    pg.reload(); pg.wait_for_selector("#ed"); settle(700)
    pg.click("#pl"); pg.wait_for_selector("#pn"); settle(300)
    chk("nutrition column with a button per ingredient", pg.locator("[data-nk]").count() >= 4, True)
    chk("ingredients with data are marked", (pg.locator('[data-nk="flour"].has').count(), pg.locator('[data-nk="mystery"].has').count()), (1, 0))
    pg.click('[data-nk="mystery"]'); settle(300)
    chk("editor opens, empty", (pg.is_visible(".nup"), pg.input_value('[data-nuf="kcal"]')), (True, ""))
    chk("search is prefilled with the name", pg.input_value("#nuq"), "Mystery")
    pg.fill("#nuq", "wheat flour"); pg.click("#nugo"); settle(600)
    chk("results from both databases", pg.locator(".nres").count(), 2)
    chk("a failing database is reported, not hidden", "Open Food Facts: The service took too long" in T("#nures"), True)
    pg.click('[data-nuuse="0"]'); settle(500)
    chk("Use fills the fields", (pg.input_value('[data-nuf="kcal"]'), pg.input_value('[data-nuf="carb"]'), pg.input_value('[data-nuf="protein"]')), ("364", "76.3", "10.3"))
    chk("USDA detail fills grams per ml", pg.input_value('[data-nuf="gml"]'), "0.53")
    chk("tells you to check", "Check the values" in T("#numsg"), True)
    pg.fill('[data-nuf="fat"]', "1,2"); pg.fill('[data-nuf="sat"]', "5"); pg.click("#nusave"); settle(300)
    chk("saturates above fat is refused", "Saturates" in T("#numsg"), True)
    pg.fill('[data-nuf="sat"]', "0.2"); pg.fill('[data-nuf="fat"]', "abc"); pg.click("#nusave"); settle(300)
    chk("text is refused", "isn’t a number" in T("#numsg"), True)
    pg.fill('[data-nuf="fat"]', "1,2"); pg.click("#nusave"); settle(900)
    chk("saved: button marked, editor closed", (pg.locator('[data-nk="mystery"].has').count(), pg.locator(".nup").count()), (1, 0))
    s, d = call("GET", "/ingredients/mystery"); chk("saved on the server with the source", (d["nutrition"]["fat"], d["nutrition"]["energyKcal"], d["nutrition"]["source"]["database"]), (1.2, 364, "usda"))
    pg.click('[data-nk="mystery"]'); settle(200); pg.click("#nuclear"); settle(900)
    chk("remove nutrition", call("GET", "/ingredients/mystery")[1]["nutrition"], None)
    pg.click('[data-nk="flour"]'); settle(200)
    chk("admin sees database settings", pg.locator("summary:has-text('Database settings')").count(), 1)
    pg.click("summary:has-text('Database settings')"); settle(200)
    chk("key field shows the masked key", pg.input_value("#nukey"), "••••WXYZ")
    pg.click("#nuclose"); settle(100)
    # re-import of prices keeps nutrition: edit the price by hand and check it stays
    pg.fill('[data-pk="flour"][data-pf="price"]', "2.75"); settle(900)
    chk("editing a price keeps nutrition", call("GET", "/ingredients/flour")[1]["nutrition"]["energyKcal"], 364)
    # recipe panel
    pg.click("#rl"); settle(300); pg.click("#list button >> text=Pancakes"); settle(600)
    t = T("#nu")
    chk("recipe nutrition per serving and whole", ("Per serving" in t, "Whole recipe (4 servings)" in t, str(round(kc / 4)) + " kcal" in t, str(round(kc)) + " kcal" in t), (True, True, True, True))
    chk("says what was not counted", "Mystery (no nutrition data)" in t, True)
    chk("star on partial values", "*" in t, True)
    pg.fill("#tg", "8"); settle(400)
    chk("scaling to 8 servings changes the whole-recipe column only", (str(round(kc / 4)) + " kcal" in T("#nu"), str(round(kc * 2)) + " kcal" in T("#nu")), (True, True))
    # menu panel
    pg.click("#ml"); settle(500); pg.click(f'[data-mid="{mid}"]'); settle(500)
    chk("menu item nutrition per portion", str(round(kc / 4 * 2 + 71.5)) + " kcal" in T("#mnu"), True)
    chk("menu item says what was not counted", "Pancakes: Mystery" in T("#mnu"), True)
    # phone
    pg.set_viewport_size({"width": 390, "height": 800}); pg.click("#rl"); settle(300); pg.click("#list button >> text=Pancakes"); settle(500)
    chk("no sideways scroll on a phone", pg.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"), True)
    pg.locator("#nu").scroll_into_view_if_needed(); pg.screenshot(path=os.environ.get("SHOT_DIR", tempfile.gettempdir()) + "/nu-phone.png")
    pg.set_viewport_size({"width": 1280, "height": 1000}); pg.click("#pl"); settle(300); pg.click('[data-nk="flour"]'); settle(500)
    pg.screenshot(path=os.environ.get("SHOT_DIR", tempfile.gettempdir()) + "/nu-editor.png")
    pg.click("#rl"); settle(300); pg.click("#list button >> text=Pancakes"); settle(500); pg.locator("#nu").scroll_into_view_if_needed()
    pg.screenshot(path=os.environ.get("SHOT_DIR", tempfile.gettempdir()) + "/nu-recipe.png")
    # viewer and cook UI
    vp = vv.new_page(); vp.goto(B + "/"); vp.wait_for_selector("#ed"); vp.wait_for_timeout(700); vp.click("#list button >> text=Pancakes"); vp.wait_for_timeout(500)
    chk("viewer sees recipe nutrition", "Per serving" in vp.inner_text("#nu"), True)
    cp = cc.new_page(); cp.goto(B + "/"); cp.wait_for_selector("#ed"); cp.wait_for_timeout(700); cp.click("#list button >> text=Pancakes"); cp.wait_for_timeout(500)
    chk("cook sees recipe nutrition without prices", ("Per serving" in cp.inner_text("#nu"), cp.is_hidden("#t1")), (True, True))
    chk("no page errors", errs, [])
    br.close()
print("FAILED: %d" % bad if bad else "ALL PASSED"); sys.exit(1 if bad else 0)
