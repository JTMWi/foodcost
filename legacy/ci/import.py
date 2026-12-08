"""Recipe import screen: choose from the Mealie list, review matches, choose a picture from thumbnails, import.
Usage: python3 ci/import.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)
No outside server is contacted: the Mealie list and the preview answer are stubbed in the browser (the server side is
covered by ci/import_test.js); pictures are real ones uploaded here, and the final import goes to the real server."""
import sys, json, base64
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
def png(rgb):
    # a valid 1x1 PNG in the given colour
    import zlib, struct
    def ch(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    raw = b"\x00" + bytes(rgb)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={"width": 1280, "height": 1000})
    pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    def settle(ms=400): pg.wait_for_timeout(ms)
    H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
    def call(method, path, body=None):
        r = ctx.request.fetch(B + "/api/v1" + path, method=method, headers=H, data=json.dumps(body) if body is not None else None)
        try: d = r.json()
        except Exception: d = None
        return r.status, d
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b")
    pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()

    # price list and pictures
    call("POST", "/ingredients", {"name": "Flour", "price": 2, "packSize": 1, "unit": "kg"})
    call("POST", "/ingredients", {"name": "Egg", "price": 3, "packSize": 12, "unit": "each"})
    ids = []
    for rgb in [(200, 40, 40), (40, 40, 200)]:
        r = ctx.request.post(B + "/api/images", headers={"X-Requested-With": "recipe-app", "Content-Type": "image/png"}, data=png(rgb))
        ids.append(r.json()["id"])
    chk("two pictures uploaded", len(ids), 2)

    line = lambda text, q, u, n, match, cands=(), **kw: {"text": text, "q": q, "u": u, "n": n, "create": match == "none", "match": match, "score": 1 if match == "exact" else 0,
                                                         "candidates": [{"name": c, "kind": "ingredient", "score": 0.5} for c in cands], "note": "", "approx": False, "noQty": q == "", **kw}
    DRAFTS = [
        {"ref": "id-pancakes", "type": "mealie", "url": "http://mealie.test/g/home/r/pancakes", "name": "Pancakes", "servings": 4, "servingsGuessed": False, "description": "",
         "lines": [line("200 g flour", 200, "g", "Flour", "exact"), line("2 eggs", 2, "each", "Eggs", "none", ["Egg"]), line("300 ml oat milk", 300, "ml", "Oat milk", "none"), line("salt to taste", "", "g", "Salt", "none")],
         "steps": ["Whisk everything.", "Fry."], "nutrition": {"kcal": 310, "fat": 9, "sat": 3, "carb": 45, "sugar": 8, "fiber": 2, "protein": 8, "salt": 0.5},
         "images": [{"id": ids[0], "from": "example.com"}, {"id": ids[1], "from": "cdn.example.com"}], "image": None, "needsImage": True, "alreadyImported": ""},
        {"ref": "id-bread", "type": "mealie", "url": "", "name": "Plain bread", "servings": None, "servingsGuessed": True, "description": "",
         "lines": [line("500 g flour", 500, "g", "Flour", "exact")], "steps": ["Bake."], "nutrition": None, "images": [], "image": None, "needsImage": False, "alreadyImported": ""},
    ]
    def stub(route):
        u = route.request.url
        if u.endswith("/import/settings"):
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"mealie": {"url": "http://192.168.1.9:9925", "token": "••••abcd", "tokenSet": True, "configured": True}, "editable": True}))
        if u.endswith("/import/mealie/recipes"):
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"total": 3, "data": [
                {"id": "id-pancakes", "slug": "pancakes", "name": "Pancakes", "tags": ["breakfast"], "categories": [], "imported": False},
                {"id": "id-bread", "slug": "plain-bread", "name": "Plain bread", "tags": [], "categories": [], "imported": False},
                {"id": "id-soup", "slug": "tomato-soup", "name": "Tomato soup", "tags": ["soup"], "categories": [], "imported": True}]}))
        if u.endswith("/import/preview"):
            sent = json.loads(route.request.post_data or "{}")
            chk("preview asked for the two selected recipes", sorted(sent.get("mealie", [])), ["pancakes", "plain-bread"])
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"drafts": DRAFTS, "errors": [{"ref": "broken-one", "error": "Recipe broken-one wasn't found on that Mealie server."}]}))
        route.continue_()
    pg.route("**/api/v1/import/**", stub)

    # ---------- open the importer
    chk("import button visible to an admin", pg.is_visible("#imp"), True)
    pg.click("#imp"); settle(600)
    chk("importer opens", pg.is_visible("#im"), True)
    chk("list shows three Mealie recipes", pg.locator("#im .imrow").count(), 3)
    chk("already-imported tag shown", "imported before" in T("#im .imlist"), True)
    pg.fill("#imq", "soup"); settle(); chk("search filters the list", pg.locator("#im .imrow").count(), 1)
    pg.fill("#imq", ""); settle()
    for slug in ["pancakes", "plain-bread"]: pg.check(f'#im input[data-v="{slug}"]')
    chk("button shows the count", "Review 2 recipes" in T('#im [data-imx="read"]'), True)
    pg.click('#im [data-imx="read"]'); settle(800)

    # ---------- review
    chk("review step", "Review 2 recipes" in T("#im h2"), True)
    chk("preview error is shown", "broken-one" in T("#im .warn"), True)
    chk("two drafts", pg.locator("#im .imd").count(), 2)
    chk("picture tiles: two candidates plus none", pg.locator("#im .imd >> nth=0 >> .impic").count(), 3)
    chk("tiles load as real images", pg.evaluate("(()=>[...document.querySelectorAll('#im .impic img')].every(i=>i.complete&&i.naturalWidth>0))()"), True)
    chk("an undecided picture is marked", pg.locator("#im .impic.need").count(), 3)
    chk("flour line is in the price list", T("#imb-0-0"), "in price list")
    chk("eggs line is new until fixed", T("#imb-0-1"), "new, no price yet")
    chk("Egg offered as a close match", "Egg" in T('#im .imc'), True)
    pg.click('#im [data-imx="cand"][data-v="Egg"]'); settle()
    chk("choosing the close match links the line", (pg.input_value('input[data-imd="n"][data-i="0"][data-j="1"]'), T("#imb-0-1")), ("Egg", "in price list"))
    pg.fill('input[data-imd="n"][data-i="0"][data-j="2"]', "Flour"); settle()
    chk("typing an existing name updates the badge as you type", T("#imb-0-2"), "in price list")
    pg.fill('input[data-imd="n"][data-i="0"][data-j="2"]', "Oat milk"); settle()
    chk("a new name is flagged again", T("#imb-0-2"), "new, no price yet")
    pg.fill('input[data-imd="q"][data-i="0"][data-j="0"]', "250"); settle()
    pg.click('#im [data-imx="del"][data-i="0"][data-j="3"]'); settle()
    chk("a line can be removed", pg.locator('#im .imd >> nth=0 >> .imln').count(), 3)
    pg.locator("#im .imd >> nth=1 >> summary .imtag").first.click(); settle()
    chk("guessed servings are called out", "doesn’t say how many servings" in T("#im .imd >> nth=1"), True)
    chk("bread servings field is prefilled with a default", pg.input_value('input[data-imd="servings"][data-i="1"]'), "4")
    pg.fill('input[data-imd="servings"][data-i="1"]', "8")
    # the phone layout must not scroll sideways
    pg.set_viewport_size({"width": 390, "height": 800}); settle(300)
    chk("review fits a phone", pg.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    pg.set_viewport_size({"width": 1280, "height": 1000}); settle(300)
    # importing without choosing a picture is refused
    pg.uncheck("#imauto")
    pg.click('#im [data-imx="commit"]'); settle()
    chk("must choose a picture first", "Choose a picture" in T("#immsg"), True)
    chk("nothing was imported yet", len(call("GET", "/recipes")[1]["data"]), 0)
    pg.click(f'#im .impic[data-v="{ids[1]}"]'); settle()
    chk("the second thumbnail is chosen", (pg.locator("#im .impic.on").count(), pg.locator("#im .impic.need").count()), (1, 0))
    pg.click('#im [data-imx="commit"]'); settle(1500)

    # ---------- result
    chk("result step", "Imported 2 recipes" in T("#im h2"), True)
    chk("new ingredients listed", "Oat milk" in T("#im"), True)
    s, d = call("GET", "/recipes?limit=50")
    byname = {r["name"]: r for r in d["data"]}
    chk("both recipes saved", sorted(byname), ["Pancakes", "Plain bread"])
    pc = byname["Pancakes"]
    chk("chosen picture attached", pc["photos"], [ids[1]])
    chk("edited quantity and linked ingredient saved", [(i["ingredient"], i["quantity"], i["unit"]) for i in pc["items"]], [("Flour", 250.0, "g"), ("Egg", 2.0, "each"), ("Oat milk", 300.0, "ml")])
    chk("steps saved", [s["text"] for s in pc["steps"]], ["Whisk everything.", "Fry."])
    chk("edited servings saved", byname["Plain bread"]["servings"], 8.0)
    s, d = call("GET", "/ingredients/oat%20milk"); chk("new ingredient exists", s, 200)
    s, d = call("GET", "/recipes/" + pc["id"] + "/cost"); chk("cost counts the priced lines and flags the rest", (d["incomplete"], d["lines"][0]["cost"]), (True, 0.5))
    s, d = call("GET", "/recipes/" + pc["id"] + "/nutrition"); chk("reference nutrition kept", d["reference"]["perServing"]["energyKcal"], 310)
    # the page's own copies were refreshed (the page writes the whole price list back when it saves)
    chk("page knows the new ingredient", pg.evaluate("(()=>'oat milk' in book)()"), True)
    chk("page lists the imported recipes", pg.evaluate("(()=>recipes.filter(r=>r.name==='Pancakes'||r.name==='Plain bread').length)()"), 2)
    pg.click('#im [data-imx="open"]:has-text("Pancakes")'); settle(800)
    chk("recipe opens with the reference nutrition note", "according to the recipe page" in T("#nu") or "according to Mealie" in T("#nu"), True)
    pg.click("#pl"); settle()
    chk("price list shows the new ingredient without a price", (pg.locator('input[data-pk="oat milk"][data-pf="n"]').count(), pg.input_value('input[data-pk="oat milk"][data-pf="price"]')), (1, ""))
    # editing the price list afterwards must not lose the imported ingredient
    pg.fill('input[data-pk="oat milk"][data-pf="price"]', "1.2"); settle(900)
    s, d = call("GET", "/ingredients/oat%20milk"); chk("price edited in the page is saved and the ingredient survived", s, 200)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
