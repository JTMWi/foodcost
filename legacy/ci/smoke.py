"""Smoke test against a running foodcost container. Usage: python3 ci/smoke.py http://localhost:8080 ADMIN_USER ADMIN_PASSWORD [phase]
phase "write" (default) creates data and checks roles; phase "persist" checks the data survived a restart."""
import base64, json, sys, urllib.request, urllib.error
TINY_JPEG = base64.b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCtRRRXzh9ef//Z")

B, AU, AP = sys.argv[1], sys.argv[2], sys.argv[3]
PHASE = sys.argv[4] if len(sys.argv) > 4 else "write"
bad = 0

def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))

def docs(c):
    s, d, _ = c.call("GET", "/api/docs")
    return s, {x["id"]: x["data"] for x in d} if s == 200 else {}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
opener = urllib.request.build_opener(NoRedirect)

class Client:
    sid = None
    def call(self, method, path, body=None, csrf=True, raw=None, ctype="application/json"):
        h = {"Content-Type": ctype}
        if csrf: h["X-Requested-With"] = "recipe-app"
        if self.sid: h["Cookie"] = "sid=" + self.sid
        req = urllib.request.Request(B + path, method=method, headers=h, data=raw if raw is not None else (None if body is None else json.dumps(body).encode()))
        try:
            r = opener.open(req)
        except urllib.error.HTTPError as e:
            r = e
        except (ConnectionError, urllib.error.URLError):
            return 0, b"", {}   # the server hung up (it does that on purpose for oversized uploads)
        blob = r.read()
        try: data = json.loads(blob)
        except Exception: data = blob
        return r.status, data, r.headers
    def login(self, u, p):
        s, d, h = self.call("POST", "/api/login", {"username": u, "password": p})
        if s == 200 and h.get("Set-Cookie"): self.sid = h["Set-Cookie"].split(";")[0][4:]
        return s

admin = Client()
chk("admin can sign in", admin.login(AU, AP), 200)

if PHASE == "persist":
    _, d = docs(admin)
    chk("recipe survived restart", d.get("r1", {}).get("name"), "Bread")
    chk("price list survived restart", "flour" in d.get("_prices", {}).get("book", {}), True)
    _, p2 = docs(admin)
    pid = (p2.get("r1", {}).get("photos") or [{}])[0].get("id", "")
    sp, body, _h = admin.call("GET", "/api/images/" + pid)
    chk("picture survived restart", (sp, body == TINY_JPEG), (200, True))
    chk("steps survived restart", len(p2["r1"].get("steps", [])), 3)
    cook = Client(); chk("cook account survived restart", cook.login("cookie", "cook-pass-123"), 200)
    print("FAILURES:", bad); sys.exit(1 if bad else 0)

anon = Client()
chk("healthz is public", anon.call("GET", "/healthz")[0], 200)
chk("index needs sign-in (redirect)", anon.call("GET", "/")[0] in (301, 302, 303), True)
chk("login page is public", anon.call("GET", "/login")[0], 200)
chk("manifest is public", anon.call("GET", "/manifest.webmanifest")[0], 200)
chk("icon is public", anon.call("GET", "/icon-192.png")[0], 200)
chk("anon API is 401", anon.call("GET", "/api/docs")[0], 401)
chk("wrong password is 401", Client().login(AU, "definitely-wrong"), 401)
chk("POST without CSRF header is 403", anon.call("POST", "/api/login", {"username": AU, "password": AP}, csrf=False)[0], 403)
s, me, _ = admin.call("GET", "/api/me")
chk("me reports admin", me.get("role"), "admin")
s, lib, _ = admin.call("GET", "/vendor/xlsx.full.min.js")
chk("Excel library is bundled and served", s == 200 and b"SheetJS" in lib, True)
chk("page loads no scripts from other sites", b"cdnjs" not in admin.call("GET", "/")[1], True)
s, html, _ = admin.call("GET", "/")
chk("app page served after sign-in", s == 200 and b"foodcost" in html, True)

for u, role in [("manny", "manager"), ("cookie", "cook"), ("vera", "viewer")]:
    pw = "cook-pass-123" if role == "cook" else "role-pass-123"
    chk(f"admin creates {role}", admin.call("POST", "/api/users", {"username": u, "name": u.title(), "role": role, "password": pw})[0] in (200, 201, 204), True)

mgr, cook, view = Client(), Client(), Client()
chk("manager signs in", mgr.login("manny", "role-pass-123"), 200)
chk("cook signs in", cook.login("cookie", "cook-pass-123"), 200)
chk("viewer signs in", view.login("vera", "role-pass-123"), 200)

book = {"flour": {"n": "Flour", "price": "7.78", "pq": "5", "pu": "kg"}}
chk("manager writes prices", mgr.call("PUT", "/api/docs/_prices", {"book": book})[0] in (200, 204), True)
rec = {"id": "r1", "name": "Bread", "servings": "4", "items": [{"n": "Flour", "q": "500", "u": "g", "price": "7.78", "pq": "5", "pu": "kg"}]}
chk("manager writes recipe", mgr.call("PUT", "/api/docs/r1", rec)[0] in (200, 204), True)

s, d = docs(cook)
chk("cook reads recipe", d.get("r1", {}).get("name"), "Bread")
chk("cook gets no line prices", all(not i.get("price") for i in d["r1"]["items"]), True)
chk("cook list has no vendors or menu", [k for k in d if k in ("_vendors", "_menu")], [])
chk("cook price list has names only", all(not v.get("price") for v in d.get("_prices", {}).get("book", {}).values()), True)
chk("cook cannot delete", cook.call("DELETE", "/api/docs/r1")[0], 403)
chk("viewer reads recipe", docs(view)[1].get("r1", {}).get("name"), "Bread")
chk("viewer cannot write", view.call("PUT", "/api/docs/r1", rec)[0], 403)
chk("manager cannot manage users", mgr.call("GET", "/api/users")[0], 403)
chk("admin cannot demote self", admin.call("PATCH", f"/api/users/{me['id']}", {"role": "viewer"})[0] in (400, 403, 409), True)

# ---- pictures and steps
s, d, _ = mgr.call("POST", "/api/images", raw=TINY_JPEG, ctype="image/jpeg")
chk("manager uploads a picture", s, 201)
pic = d.get("id", "") if isinstance(d, dict) else ""
chk("picture id is 24 hex characters", len(pic) == 24 and all(c in "0123456789abcdef" for c in pic), True)
s, body, h = admin.call("GET", "/api/images/" + pic)
chk("picture comes back byte for byte", (s, body == TINY_JPEG, h.get("Content-Type")), (200, True, "image/jpeg"))
chk("picture is cached privately", "private" in (h.get("Cache-Control") or ""), True)
chk("anonymous cannot load a picture", anon.call("GET", "/api/images/" + pic)[0], 401)
chk("viewer can load a picture", view.call("GET", "/api/images/" + pic)[0], 200)
chk("cook can load a picture", cook.call("GET", "/api/images/" + pic)[0], 200)
chk("viewer cannot upload", view.call("POST", "/api/images", raw=TINY_JPEG, ctype="image/jpeg")[0], 403)
chk("anonymous cannot upload", anon.call("POST", "/api/images", raw=TINY_JPEG, ctype="image/jpeg")[0], 401)
chk("upload without the CSRF header is refused", mgr.call("POST", "/api/images", raw=TINY_JPEG, ctype="image/jpeg", csrf=False)[0], 403)
chk("cook can upload", cook.call("POST", "/api/images", raw=TINY_JPEG, ctype="image/jpeg")[0], 201)
chk("text is refused", mgr.call("POST", "/api/images", raw=b"hello world, not a picture", ctype="image/jpeg")[0], 400)
chk("SVG is refused", mgr.call("POST", "/api/images", raw=b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", ctype="image/svg+xml")[0], 400)
chk("a lying content type does not get HTML served", mgr.call("POST", "/api/images", raw=b"<html><script>alert(1)</script></html>", ctype="image/jpeg")[0], 400)
chk("oversized upload is refused", mgr.call("POST", "/api/images", raw=b"\xff\xd8\xff" + b"0" * (7 * 1024 * 1024), ctype="image/jpeg")[0] in (413, 400, 0), True)
chk("unknown picture is 404", admin.call("GET", "/api/images/" + "0" * 24)[0], 404)
chk("bad picture id is not found", admin.call("GET", "/api/images/../etc/passwd")[0] in (400, 404), True)
rec2 = dict(rec, photos=[{"id": pic}], steps=[{"t": "Mix the flour and water.", "img": pic}, {"t": "Bake.", "img": ""}])
chk("manager saves photos and steps", mgr.call("PUT", "/api/docs/r1", rec2)[0] in (200, 204), True)
_, d = docs(view)
chk("viewer sees photos and steps", (d["r1"].get("photos"), [x["t"] for x in d["r1"].get("steps", [])]), ([{"id": pic}], ["Mix the flour and water.", "Bake."]))
crec = json.loads(json.dumps(d["r1"])); crec["steps"].append({"t": "Serve warm.", "img": ""})
chk("cook saves a recipe with a new step", cook.call("PUT", "/api/docs/r1", crec)[0] in (200, 204), True)
_, d = docs(cook)
chk("cook's step and the photos are kept", (len(d["r1"]["steps"]), d["r1"]["photos"]), (3, [{"id": pic}]))
chk("cook still gets no prices", all(not i.get("price") for i in d["r1"]["items"]), True)

# ingredient groups: a cook's line that names a group is priced from the group's default, server side
_, d = docs(mgr)
orig_r1 = d["r1"]
gbook = {"flour": {"n": "Flour", "price": "7.78", "pq": "5", "pu": "kg", "gp": "g1", "vendor": "Metro"},
         "flour2": {"n": "Flour bulk", "price": "3", "pq": "5", "pu": "kg", "gp": "g1", "vendor": "Aldi"}}
ggroups = {"g1": {"n": "All flour", "def": "flour2"}}
chk("manager writes groups", mgr.call("PUT", "/api/docs/_prices", {"book": gbook, "groups": ggroups})[0] in (200, 204), True)
_, d = docs(mgr)
chk("groups are stored with the price list", d["_prices"].get("groups", {}).get("g1", {}).get("def"), "flour2")
_, d = docs(cook)
cp = d["_prices"]
chk("cook gets group names but no prices or vendors", (cp["groups"]["g1"]["n"], [v.get("price") for v in cp["book"].values()], [v.get("vendor") for v in cp["book"].values()]), ("All flour", ["", ""], [None, None]))
grec = {"id": "r1", "name": "Bread", "servings": "4", "items": [{"n": "All flour", "q": "1", "u": "kg", "price": "999", "pq": "1", "pu": "kg"}, {"n": "Flour", "q": "1", "u": "kg", "price": "999", "pq": "1", "pu": "kg"}]}
chk("cook saves a line naming the group", cook.call("PUT", "/api/docs/r1", grec)[0] in (200, 204), True)
_, d = docs(mgr)
chk("group line priced from the default, not from the browser", [(i["price"], i["pq"]) for i in d["r1"]["items"]], [("3", "5"), ("7.78", "5")])
mgr.call("PUT", "/api/docs/_prices", {"book": book, "groups": {}})
mgr.call("PUT", "/api/docs/r1", orig_r1)

print("FAILURES:", bad)
sys.exit(1 if bad else 0)
