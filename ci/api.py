"""End-to-end test of the public REST API (/api/v1) and API tokens.
Usage: python3 ci/api.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
import sys, json, urllib.request, urllib.error, urllib.parse
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
def near(label, got, want, tol=0.0006):
    ok = got is not None and abs(got - want) <= tol
    global bad
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))

def call(method, path, body=None, token=None, cookie=None, raw=None, ctype=None, csrf=False):
    h = {}
    data = None
    if raw is not None: data = raw; h["Content-Type"] = ctype or "application/octet-stream"
    elif body is not None: data = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    if token: h["Authorization"] = "Bearer " + token
    if cookie: h["Cookie"] = cookie
    if csrf: h["X-Requested-With"] = "recipe-app"
    req = urllib.request.Request(B + path, data=data, method=method, headers=h)
    try:
        r = urllib.request.urlopen(req)
        status, hd, payload = r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        status, hd, payload = e.code, e.headers, e.read()
    try: js = json.loads(payload) if payload else None
    except Exception: js = payload
    return status, js, hd

def session(user, pw):
    req = urllib.request.Request(B + "/api/login", data=json.dumps({"username": user, "password": pw}).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-Requested-With": "recipe-app"})
    r = urllib.request.urlopen(req)
    return r.headers["Set-Cookie"].split(";")[0]
def mktoken(cookie, name, scope, days=None):
    s, d, _ = call("POST", "/api/tokens", {"name": name, "scope": scope, "expiresInDays": days}, cookie=cookie, csrf=True)
    assert s == 201, (s, d)
    return d["token"], d["id"]

# ---------- accounts and tokens
adm = session(AU, AP)
for u, role in [("manny", "manager"), ("cookie", "cook"), ("vera", "viewer")]:
    s, d, _ = call("POST", "/api/users", {"username": u, "name": u.title(), "role": role, "password": "api-pass-123"}, cookie=adm, csrf=True)
    assert s in (200, 201, 204), (s, d)
T, tid = mktoken(adm, "ci admin", "write", 30)
TR, trid = mktoken(adm, "ci read", "read")
TM, _ = mktoken(session("manny", "api-pass-123"), "mgr", "write")
TC, _ = mktoken(session("cookie", "api-pass-123"), "cook", "write")
TV, _ = mktoken(session("vera", "api-pass-123"), "viewer", "write")
A = lambda m, p, b=None, **k: call(m, "/api/v1" + p, b, token=T, **k)

print("-- tokens and access")
s, d, _ = call("GET", "/api/tokens", cookie=adm)
chk("token list never contains the secret", all("token" not in t and "hash" not in t for t in d) and len(d) == 2, True)
chk("token shape", sorted(d[0].keys()), sorted(["id", "name", "scope", "prefix", "created_at", "last_used", "expires_at"]))
chk("token prefix", d[0]["prefix"].startswith("fc_"), True)
s, d, h = call("GET", "/api/v1/me")
chk("no token is refused (no cookie)", s, 401)
s, d, h = call("GET", "/api/v1/me", token="fc_" + "x" * 32)
chk("unknown token is refused", (s, h.get("WWW-Authenticate")), (401, 'Bearer realm="foodcost"'))
s, d, _ = A("GET", "/me")
chk("/me with a token", (s, d["username"], d["role"], d["scope"], d["token"]), (200, AU, "admin", "write", "ci admin"))
s, d, _ = call("GET", "/api/users", token=T)
chk("a token can't reach the app's own endpoints", s, 401)
s, d, _ = call("POST", "/api/tokens", {"name": "x", "scope": "read"}, token=T, csrf=True)
chk("a token can't create tokens", s, 401)
s, d, _ = call("GET", "/api/v1/me", cookie=adm)
chk("browser session works on /api/v1", s, 200)
s, d, _ = call("POST", "/api/v1/vendors", {"name": "Csrf"}, cookie=adm)
chk("session without the CSRF header is refused", s, 403)
s, d, _ = call("POST", "/api/tokens", {"name": "", "scope": "read"}, cookie=adm, csrf=True)
chk("token needs a name", s, 400)
s, d, _ = call("POST", "/api/tokens", {"name": "x", "scope": "admin"}, cookie=adm, csrf=True)
chk("token scope is checked", s, 400)
s, d, _ = call("POST", "/api/v1/ingredients", {"name": "X", "price": 1, "packSize": 1, "unit": "kg"}, token=TR)
chk("read-only token can't write", (s, d["error"]), (403, "This token is read-only."))
s, d, _ = call("GET", "/api/v1/ingredients", token=TR)
chk("read-only token can read", s, 200)
s, spec, _ = call("GET", "/api/v1/openapi.json")
chk("OpenAPI description is public", (s, spec["openapi"]), (200, "3.0.3"))
chk("OpenAPI covers every resource", all(any(p.startswith(x) for p in spec["paths"]) for x in ["/ingredients", "/groups", "/vendors", "/recipes", "/menu-items", "/cost", "/export", "/images", "/me"]), True)
chk("every $ref resolves", all(r in spec["components"]["schemas"] for r in __import__("re").findall(r'#/components/schemas/(\w+)', json.dumps(spec))), True)
chk("every operation has responses and a tag", all(o["responses"] and o["tags"] for p in spec["paths"].values() for o in p.values()), True)
s, d, h = call("GET", "/api-docs")
chk("docs page is public", (s, "foodcost API" in d.decode() if isinstance(d, bytes) else "foodcost API" in str(d)), (200, True))

print("-- ingredients")
ING = {"name": "Tomato Roma", "price": 2, "packSize": 1, "unit": "kg", "category": "Vegetables", "vendor": "Metro", "sku": "TR-1"}
s, d, h = A("POST", "/ingredients", ING)
chk("create ingredient", (s, d["id"], d["unitPrice"], d["group"], d["isDefault"]), (201, "tomato roma", {"value": 2, "per": "kg"}, None, False))
chk("Location header", h["Location"], "/api/v1/ingredients/tomato%20roma")
chk("duplicate name is a conflict", A("POST", "/ingredients", ING)[0], 409)
chk("same name in another case is a conflict", A("POST", "/ingredients", {**ING, "name": "TOMATO roma"})[0], 409)
for bad_body, what in [({**ING, "unit": "stone"}, "unknown unit"), ({**ING, "price": -1}, "negative price"), ({**ING, "price": "abc"}, "text price"), ({**ING, "packSize": 0}, "zero pack"), ({k: v for k, v in ING.items() if k != "name"}, "missing name"), ({**ING, "name": "x" * 200}, "long name")]:
    chk("rejects " + what, A("POST", "/ingredients", bad_body)[0], 400)
chk("price as comma-decimal text is accepted", A("POST", "/ingredients", {"name": "Tomato Cherry", "price": "3,00", "packSize": "1", "unit": "kg", "vendor": "Aldi", "category": "Vegetables"})[0], 201)
chk("tinned: pack in grams", A("POST", "/ingredients", {"name": "Tomato tin", "price": 1.2, "packSize": 400, "unit": "g", "vendor": "Aldi"})[0], 201)
chk("ungrouped salt", A("POST", "/ingredients", {"name": "Salt", "price": 1, "packSize": 1, "unit": "kg"})[0], 201)
s, d, _ = A("GET", "/ingredients/Tomato%20Roma")
chk("get by encoded id, any case", (s, d["vendor"], d["sku"]), (200, "Metro", "TR-1"))
s, d, _ = A("GET", "/ingredients?limit=2&offset=1")
chk("paging", (s, d["total"], d["limit"], d["offset"], [i["id"] for i in d["data"]]), (200, 4, 2, 1, ["tomato cherry", "tomato roma"]))
chk("search q", [i["id"] for i in A("GET", "/ingredients?q=tin")[1]["data"]], ["tomato tin"])
chk("search in SKU", [i["id"] for i in A("GET", "/ingredients?q=tr-1")[1]["data"]], ["tomato roma"])
chk("filter vendor", [i["id"] for i in A("GET", "/ingredients?vendor=aldi")[1]["data"]], ["tomato cherry", "tomato tin"])
chk("filter no vendor", [i["id"] for i in A("GET", "/ingredients?vendor=-")[1]["data"]], ["salt"])
chk("sort by price (cheapest per kg first)", [i["id"] for i in A("GET", "/ingredients?sort=price")[1]["data"]], ["salt", "tomato roma", "tomato cherry", "tomato tin"])
chk("limit out of range", A("GET", "/ingredients?limit=0")[0], 400)
chk("limit too large", A("GET", "/ingredients?limit=500")[0], 400)
chk("bad sort", A("GET", "/ingredients?sort=colour")[0], 400)
s, d, _ = A("PATCH", "/ingredients/tomato%20roma", {"price": 2.5})
chk("patch keeps other fields", (s, d["price"], d["vendor"], d["sku"]), (200, 2.5, "Metro", "TR-1"))
A("PATCH", "/ingredients/tomato%20roma", {"price": 2})
s, d, _ = A("PUT", "/ingredients/salt", {"name": "Salt", "price": 1.1, "packSize": 1, "unit": "kg"})
chk("put replaces", (s, d["price"]), (200, 1.1))
s, d, _ = A("PUT", "/ingredients/pepper", {"name": "Black pepper", "price": 10, "packSize": 100, "unit": "g"})
chk("put with a mismatching id is refused", s, 400)
s, d, _ = A("PUT", "/ingredients/pepper", {"name": "Pepper", "price": 10, "packSize": 100, "unit": "g"})
chk("put creates when the id is free", (s, d["id"]), (201, "pepper"))
chk("patch on a missing id", A("PATCH", "/ingredients/nothing", {"price": 1})[0], 404)
s, d, _ = A("POST", "/ingredients/bulk", {"ingredients": [{"name": "Salt", "price": 1.3}, {"name": "Sugar", "price": 2, "packSize": 1, "unit": "kg"}, {"name": "Bad", "price": 1, "packSize": 1, "unit": "stone"}, {"name": "Flour", "price": 2.4, "packSize": 1, "unit": "kg", "vendor": "Metro"}]})
chk("bulk upsert", (s, d["created"], d["updated"], d["failed"], d["errors"][0]["index"], d["errors"][0]["name"]), (200, 2, 1, 1, 2, "Bad"))
chk("bulk update only touched the sent fields", A("GET", "/ingredients/salt")[1]["packSize"], 1)
chk("bulk rejects empty list", A("POST", "/ingredients/bulk", {"ingredients": []})[0], 400)

print("-- vendors")
s, d, _ = A("GET", "/vendors")
chk("vendors were created from ingredients", [v["id"] for v in d["data"]], ["aldi", "metro"])
chk("vendor ingredient count", {v["id"]: v["ingredientCount"] for v in d["data"]}, {"aldi": 2, "metro": 2})
s, d, h = A("POST", "/vendors", {"name": "Van Zon", "contact": "orders@vanzon.example"})
chk("create vendor", (s, d["id"], d["contact"]), (201, "van zon", "orders@vanzon.example"))
chk("duplicate vendor", A("POST", "/vendors", {"name": "VAN ZON"})[0], 409)
s, d, _ = A("PATCH", "/vendors/aldi", {"name": "Aldi Nord"})
chk("rename vendor", (s, d["id"], d["ingredientCount"]), (200, "aldi nord", 2))
chk("rename cascades to ingredients", A("GET", "/ingredients/tomato%20tin")[1]["vendor"], "Aldi Nord")
chk("put vendor", A("PUT", "/vendors/van%20zon", {"name": "Van Zon", "contact": ""})[1]["contact"], "")
chk("delete vendor", A("DELETE", "/vendors/aldi%20nord")[0], 204)
chk("delete vendor clears it on ingredients", A("GET", "/ingredients/tomato%20tin")[1]["vendor"], "")
chk("missing vendor", A("GET", "/vendors/aldi%20nord")[0], 404)

print("-- groups")
s, d, h = A("POST", "/groups", {"name": "Tomato", "members": ["tomato roma", "tomato cherry", "tomato tin"], "defaultIngredient": "tomato cherry"})
chk("create group", (s, d["name"], d["defaultIngredient"], d["members"]), (201, "Tomato", "tomato cherry", ["tomato cherry", "tomato roma", "tomato tin"]))
gid = d["id"]
chk("Location", h["Location"], "/api/v1/groups/" + gid)
i = A("GET", "/ingredients/tomato%20cherry")[1]
chk("ingredient reflects its group", (i["group"], i["groupId"], i["isDefault"], A("GET", "/ingredients/tomato%20roma")[1]["isDefault"]), ("Tomato", gid, True, False))
chk("filter by group", [x["id"] for x in A("GET", "/ingredients?group=tomato")[1]["data"]], ["tomato cherry", "tomato roma", "tomato tin"])
chk("filter without group", sorted(x["id"] for x in A("GET", "/ingredients?group=-")[1]["data"]), ["flour", "pepper", "salt", "sugar"])
chk("group name can't equal an ingredient", A("POST", "/groups", {"name": "Salt", "members": ["salt"]})[0], 409)
chk("ingredient can't take a group's name", A("POST", "/ingredients", {"name": "tomato", "price": 1, "packSize": 1, "unit": "kg"})[0], 409)
chk("unknown member", A("POST", "/groups", {"name": "G2", "members": ["nope"]})[0], 400)
chk("default must be a member", A("PATCH", "/groups/" + gid, {"defaultIngredient": "salt"})[0], 400)
s, d, _ = A("POST", "/ingredients", {"name": "Tomato plum", "price": 2.2, "packSize": 1, "unit": "kg", "group": "tomato"})
chk("new ingredient joins an existing group by name", (s, d["group"], d["groupId"], d["isDefault"]), (201, "Tomato", gid, False))
s, d, _ = A("PATCH", "/ingredients/tomato%20plum", {"group": None})
chk("group: null leaves the group", (d["group"], d["groupId"]), (None, None))
chk("delete a default ingredient hands the default on", (A("POST", "/ingredients", {"name": "Tomato extra", "price": 9, "packSize": 1, "unit": "kg", "group": "Tomato", "isDefault": True})[1]["isDefault"], A("DELETE", "/ingredients/tomato%20extra")[0], A("GET", "/groups/" + gid)[1]["defaultIngredient"]), (True, 204, "tomato cherry"))

print("-- recipes and costing")
REC = {"name": "Tomato sauce", "servings": 4, "items": [{"ingredient": "Tomato", "quantity": 800, "unit": "g"}, {"ingredient": "Salt", "quantity": 8, "unit": "g"}, {"ingredient": "Mystery", "quantity": 1, "unit": "each"}],
       "steps": [{"text": "Chop."}, {"text": "Simmer for 20 minutes."}]}
s, d, h = A("POST", "/recipes", REC)
chk("create recipe", (s, d["name"], d["servings"], len(d["items"]), [x["text"] for x in d["steps"]], d["photos"]), (201, "Tomato sauce", 4, 3, ["Chop.", "Simmer for 20 minutes."], []))
rid = d["id"]
chk("Location", h["Location"], "/api/v1/recipes/" + rid)
s, d, _ = A("GET", f"/recipes/{rid}/cost")
chk("costing shape", (s, d["name"], d["targetServings"], d["incomplete"]), (200, "Tomato sauce", 4, True))
l = d["lines"]
chk("group line is costed with the default (Cherry, 3 per kg)", (l[0]["group"], l[0]["costedWith"], l[0]["cost"]), ("Tomato", "Tomato Cherry", 2.4))
chk("plain line", (l[1]["group"], l[1]["costedWith"], l[1]["cost"]), (None, "Salt", 0.0104))
chk("missing price is reported", (l[2]["cost"], l[2]["note"]), (None, "no price"))
near("total", d["totalCost"], 2.4104); near("per serving", d["costPerServing"], 0.6026)
s, d, _ = A("GET", f"/recipes/{rid}/cost?servings=8")
near("scaled to 8 servings", d["totalCost"], 4.8208); near("per serving unchanged", d["costPerServing"], 0.6026); chk("factor", d["factor"], 2)
chk("bad servings", A("GET", f"/recipes/{rid}/cost?servings=0")[0], 400)
A("PATCH", "/groups/" + gid, {"defaultIngredient": "tomato roma"})
near("changing the default re-prices group lines", A("GET", f"/recipes/{rid}/cost")[1]["lines"][0]["cost"], 1.6)
chk("recipe keeps priced lines for the app", [(x["price"], x["pq"], x["pu"]) for x in json.loads(json.dumps([r["data"] for r in call("GET", "/api/docs", cookie=adm)[1] if r["id"] == rid][0]["items"]))][0], ("3", "1", "kg"))
s, d, _ = A("POST", "/recipes", {"name": "Bad", "items": [{"ingredient": "Salt", "quantity": 1, "unit": "stone"}]})
chk("rejects an unknown unit", s, 400)
chk("rejects a missing quantity", A("POST", "/recipes", {"name": "Bad", "items": [{"ingredient": "Salt", "unit": "g"}]})[0], 400)
chk("rejects no name", A("POST", "/recipes", {"items": []})[0], 400)
chk("rejects a bad picture id", A("POST", "/recipes", {"name": "Bad", "items": [], "photos": ["nope"]})[0], 400)
chk("rejects a picture that wasn't uploaded", A("POST", "/recipes", {"name": "Bad", "items": [], "photos": ["a" * 24]})[0], 400)
s, d, _ = A("PATCH", f"/recipes/{rid}", {"steps": [{"text": "Only step"}]})
chk("patch steps only", (s, d["name"], len(d["items"]), [x["text"] for x in d["steps"]]), (200, "Tomato sauce", 3, ["Only step"]))
s, d, _ = A("PUT", "/recipes/rimport1", {"name": "Imported", "servings": 2, "items": [{"ingredient": "Salt", "quantity": 5, "unit": "g"}]})
chk("put creates a recipe with the id you give", (s, d["id"]), (201, "rimport1"))
chk("search recipes", [r["id"] for r in A("GET", "/recipes?q=import")[1]["data"]], ["rimport1"])
chk("filter recipes by ingredient", [r["id"] for r in A("GET", "/recipes?ingredient=tomato")[1]["data"]], [rid])
chk("reserved ids are not recipes", A("GET", "/recipes/_prices")[0], 404)
chk("missing recipe", A("GET", "/recipes/rnone")[0], 404)

print("-- pictures")
JPG = bytes([0xff, 0xd8, 0xff, 0xe0]) + b"\x00" * 40
s, d, _ = call("POST", "/api/v1/images", raw=JPG, ctype="image/jpeg", token=T)
chk("upload picture", (s, d["mime"], d["size"]), (201, "image/jpeg", len(JPG)))
pic = d["id"]
chk("not a picture", call("POST", "/api/v1/images", raw=b"hello world, not an image", token=T)[0], 400)
s, d, _ = A("PATCH", f"/recipes/{rid}", {"photos": [pic], "steps": [{"text": "With photo", "imageId": pic}]})
chk("attach picture to photos and a step", (s, d["photos"], d["steps"][0]["imageId"]), (200, [pic], pic))
s, d, h = call("GET", "/api/v1/images/" + pic, token=T)
chk("download picture", (s, h["Content-Type"], d), (200, "image/jpeg", JPG) if isinstance(d, bytes) else (200, "image/jpeg", None))

print("-- menu items")
s, d, _ = A("PUT", "/menu-settings", {"defaultVatPercent": 6, "defaultTargetFoodCostPercent": 30})
chk("menu settings", (s, d), (200, {"defaultVatPercent": 6, "defaultTargetFoodCostPercent": 30}))
chk("target must be below 100", A("PUT", "/menu-settings", {"defaultTargetFoodCostPercent": 100})[0], 400)
M = {"name": "Pasta pomodoro", "category": "Mains", "grossPrice": 10, "components": [{"type": "ingredient", "ingredient": "Tomato", "quantity": 150, "unit": "g"}, {"type": "recipe", "recipeId": rid, "quantity": 1}]}
s, d, h = A("POST", "/menu-items", M)
chk("create menu item (VAT default applies)", (s, d["name"], d["grossPrice"], d["netPrice"], d["vatPercent"]), (201, "Pasta pomodoro", 10, 9.434, None))
mid = d["id"]
chk("components echoed", [c["type"] for c in d["components"]] + [d["components"][1]["recipe"]], ["ingredient", "recipe", "Tomato sauce"])
s, d, _ = A("GET", f"/menu-items/{mid}/cost")
chk("menu costing", (s, d["incomplete"], d["vatPercent"]), (200, True, 6))
near("ingredient component uses the group default (Roma 2/kg): 0.15 kg", d["components"][0]["cost"], 0.3)
near("recipe component = cost per serving x 1 (Mystery has no price, so incomplete)", d["components"][1]["cost"], 0.4026)
near("total cost per portion", d["totalCost"], 0.7026)
near("food cost %", d["foodCostPercent"], 0.7026 / 9.434 * 100, 0.01); near("margin", d["margin"], 9.434 - 0.7026)
near("suggested net price at the 30% target", d["suggestedNetPrice"], 0.7026 / 0.3, 0.01); chk("meets target", d["meetsTarget"], True)
s, d, _ = A("PATCH", f"/menu-items/{mid}", {"vatPercent": 21})
chk("patch VAT keeps the price you entered (gross), recomputes net", (s, d["netPrice"], d["grossPrice"], d["vatPercent"]), (200, 8.2645, 10, 21))
s, d, _ = A("PATCH", f"/menu-items/{mid}", {"netPrice": 20, "targetFoodCostPercent": 25})
chk("net price wins, gross follows", (d["netPrice"], d["grossPrice"], d["targetFoodCostPercent"]), (20, 24.2, 25))
chk("bad component type", A("POST", "/menu-items", {"name": "B", "components": [{"type": "drink", "quantity": 1}]})[0], 400)
chk("unknown recipe component", A("POST", "/menu-items", {"name": "B", "components": [{"type": "recipe", "recipeId": "rnone", "quantity": 1}]})[0], 400)
chk("search menu", [m["id"] for m in A("GET", "/menu-items?category=mains")[1]["data"]], [mid])
chk("menu item missing", A("GET", "/menu-items/mnone")[0], 404)

print("-- renames follow through")
s, d, _ = A("PATCH", "/groups/" + gid, {"name": "Tomatoes"})
chk("group rename reports updated lines", (s, d["name"], d["updatedReferences"]["lines"] >= 2), (200, "Tomatoes", True))
chk("recipe line now names the new group", A("GET", f"/recipes/{rid}")[1]["items"][0]["ingredient"], "Tomatoes")
s, d, _ = A("PATCH", "/ingredients/salt", {"name": "Sea salt"})
chk("ingredient rename updates recipes and menu items", (s, d["id"], d["updatedReferences"]["recipes"] >= 1), (200, "sea salt", True))
chk("recipe line renamed", A("GET", f"/recipes/{rid}")[1]["items"][1]["ingredient"], "Sea salt")
s, d, _ = A("PATCH", "/ingredients/sea%20salt?updateReferences=false", {"name": "Salt"})
chk("updateReferences=false leaves lines alone", (d["id"], "updatedReferences" in d, A("GET", f"/recipes/{rid}")[1]["items"][1]["ingredient"]), ("salt", False, "Sea salt"))
A("PATCH", "/ingredients/salt", {"name": "Sea salt"})
s, d, _ = A("POST", f"/groups/{gid}/apply")
chk("apply returns counters", (s, sorted(d)), (200, ["updatedLines", "updatedMenuItems", "updatedRecipes"]))
s, d, _ = A("POST", "/cost", {"items": [{"ingredient": "Tomatoes", "quantity": 500, "unit": "g"}, {"ingredient": "Sea salt", "quantity": 5, "unit": "g"}], "servings": 2})
chk("stateless costing", (s, d["incomplete"], d["lines"][0]["group"]), (200, False, "Tomatoes"))
near("stateless: 0.5 kg x 2/kg + 5 g salt at 1.3/kg", d["totalCost"], 1.0065, 0.0002); near("stateless per serving", d["costPerServing"], 0.50325, 0.0002)
chk("a unit of another kind is reported", A("POST", "/cost", {"items": [{"ingredient": "Tomatoes", "quantity": 1, "unit": "l"}]})[1]["lines"][0]["note"], "units differ")

print("-- export")
s, d, _ = A("GET", "/export")
chk("export", (s, d["format"], d["version"], sorted(k for k in d if k not in ("format", "version", "exportedAt"))), (200, "foodcost-export", 1, ["groups", "ingredients", "menuItems", "menuSettings", "recipes", "vendors"]))
chk("export counts", (len(d["recipes"]), len(d["menuItems"]), len(d["groups"])), (2, 1, 1))

print("-- roles")
V = lambda m, p, b=None: call(m, "/api/v1" + p, b, token=TV)
C = lambda m, p, b=None: call(m, "/api/v1" + p, b, token=TC)
MG = lambda m, p, b=None: call(m, "/api/v1" + p, b, token=TM)
chk("viewer can read everything", [V("GET", p)[0] for p in ("/ingredients", "/groups", "/vendors", "/recipes", "/menu-items", "/export", f"/recipes/{rid}/cost", f"/menu-items/{mid}/cost")], [200] * 8)
chk("viewer can't write", [V("POST", "/ingredients", ING)[0], V("POST", "/recipes", REC)[0], V("DELETE", "/recipes/rimport1")[0], V("PUT", "/menu-settings", {"defaultVatPercent": 1})[0]], [403] * 4)
chk("manager can write", (MG("POST", "/vendors", {"name": "Mgr vendor"})[0], MG("DELETE", "/vendors/mgr%20vendor")[0]), (201, 204))
s, d, _ = C("GET", "/ingredients")
chk("cook sees names but no prices or vendors", (s, all("price" not in i and "vendor" not in i and "sku" not in i for i in d["data"]), "name" in d["data"][0]), (200, True, True))
chk("cook can't see costs, vendors, menu or export", [C("GET", p)[0] for p in (f"/recipes/{rid}/cost", "/vendors", "/menu-items", "/export", "/menu-settings")], [403] * 5)
chk("cook can't change prices", C("POST", "/ingredients", ING)[0], 403)
s, d, _ = C("POST", "/recipes", {"name": "Cook recipe", "items": [{"ingredient": "Tomatoes", "quantity": 1, "unit": "kg"}]})
chk("cook can add recipes", s, 201)
crid = d["id"]
chk("cook can't delete recipes", C("DELETE", "/recipes/" + crid)[0], 403)
chk("the cook's recipe was priced by the server", [(x["price"]) for x in [r["data"] for r in call("GET", "/api/docs", cookie=adm)[1] if r["id"] == crid][0]["items"]], ["2"])
chk("manager can delete it", MG("DELETE", "/recipes/" + crid)[0], 204)

print("-- tidy up and revoke")
chk("delete group", A("DELETE", "/groups/" + gid)[0], 204)
chk("ingredients stay after deleting the group", A("GET", "/ingredients/tomato%20roma")[1]["group"], None)
chk("delete menu item", A("DELETE", f"/menu-items/{mid}")[0], 204)
chk("delete recipe", A("DELETE", f"/recipes/{rid}")[0], 204)
chk("deleted recipe is gone", A("GET", f"/recipes/{rid}")[0], 404)
chk("405 on an unsupported method", A("DELETE", "/export")[0], 405)
chk("404 on an unknown path", A("GET", "/nothing")[0], 404)
chk("invalid JSON", call("POST", "/api/v1/vendors", raw=b"{nope", ctype="application/json", token=T)[0], 400)
chk("JSON array body is refused", call("POST", "/api/v1/vendors", raw=b"[1]", ctype="application/json", token=T)[0], 400)
chk("revoke a token", call("DELETE", "/api/tokens/" + trid, cookie=adm, csrf=True)[0], 204)
chk("revoked token stops working", call("GET", "/api/v1/me", token=TR)[0], 401)
vsess = session("vera", "api-pass-123")
users = call("GET", "/api/users", cookie=adm)[1]
vid = [u for u in users if u["username"] == "vera"][0]["id"]
chk("another user's token can't be revoked by a non-admin", call("DELETE", "/api/tokens/" + tid, cookie=vsess, csrf=True)[0], 404)
call("PATCH", "/api/users/" + vid, {"active": False}, cookie=adm, csrf=True)
chk("deactivating a user stops their tokens", call("GET", "/api/v1/me", token=TV)[0], 401)
call("DELETE", "/api/users/" + vid, cookie=adm, csrf=True)
chk("admin lists everyone's tokens", all("owner" in t for t in call("GET", "/api/tokens?all=1", cookie=adm)[1]), True)
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
