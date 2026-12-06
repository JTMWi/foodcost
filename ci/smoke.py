"""Smoke test against a running foodcost container. Usage: python3 ci/smoke.py http://localhost:8080 ADMIN_USER ADMIN_PASSWORD [phase]
phase "write" (default) creates data and checks roles; phase "persist" checks the data survived a restart."""
import json, sys, urllib.request, urllib.error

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
    def call(self, method, path, body=None, csrf=True):
        h = {"Content-Type": "application/json"}
        if csrf: h["X-Requested-With"] = "recipe-app"
        if self.sid: h["Cookie"] = "sid=" + self.sid
        req = urllib.request.Request(B + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
        try:
            r = opener.open(req)
        except urllib.error.HTTPError as e:
            r = e
        raw = r.read()
        try: data = json.loads(raw)
        except Exception: data = raw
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

print("FAILURES:", bad)
sys.exit(1 if bad else 0)
