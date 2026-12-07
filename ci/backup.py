"""Backup screen: back up now, list, restore with per-item choices, replace mode, phone layout.
Usage: python3 ci/backup.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD [docker]  ("docker": the app is in a container and cannot reach a stand-in server on this machine, so the external-location part is skipped)   (needs a fresh database)"""
import sys, json, threading, base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0

# stand-in WebDAV server on this machine
FILES, DIRS = {}, {"/"}
class Dav(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _auth(self):
        if self.headers.get("Authorization") != "Basic " + base64.b64encode(b"bob:davpass").decode():
            self.send_response(401); self.send_header("Content-Length", "0"); self.end_headers(); return False
        return True
    def _body(self):
        n = int(self.headers.get("Content-Length") or 0); return self.rfile.read(n) if n else b""
    def _send(self, code, body=b"", ctype="application/xml"):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_MKCOL(self):
        self._body()
        if self._auth(): DIRS.add(self.path.rstrip("/") + "/"); self._send(201)
    def do_PROPFIND(self):
        self._body()
        if not self._auth(): return
        d = self.path.rstrip("/") + "/"
        if d not in DIRS: return self._send(404)
        kids = [(k, v) for k, v in FILES.items() if k.startswith(d) and "/" not in k[len(d):]] if self.headers.get("Depth") == "1" else []
        x = '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>%s</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>' % d
        for k, v in kids: x += '<d:response><d:href>%s</d:href><d:propstat><d:prop><d:getcontentlength>%d</d:getcontentlength><d:getlastmodified>Tue, 01 Dec 2026 10:00:00 GMT</d:getlastmodified><d:resourcetype/></d:prop></d:propstat></d:response>' % (k, len(v))
        self._send(207, (x + "</d:multistatus>").encode())
    def do_PUT(self):
        b = self._body()
        if not self._auth(): return
        if self.path.rsplit("/", 1)[0] + "/" not in DIRS: return self._send(409)
        FILES[self.path] = b; self._send(201)
    def do_GET(self):
        if not self._auth(): return
        if self.path in FILES: self._send(200, FILES[self.path], "application/octet-stream")
        else: self._send(404)
    def do_DELETE(self):
        if self._auth(): FILES.pop(self.path, None); self._send(204)
srv = ThreadingHTTPServer(("127.0.0.1", 0), Dav); threading.Thread(target=srv.serve_forever, daemon=True).start()
DAV = "http://127.0.0.1:%d/dav/foodcost" % srv.server_address[1]
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    def settle(ms=400): pg.wait_for_timeout(ms)
    H = {"X-Requested-With": "recipe-app", "Content-Type": "application/json"}
    def call(m, path, body=None):
        r = ctx.request.fetch(B + "/api/v1" + path, method=m, headers=H, data=json.dumps(body) if body is not None else None)
        try: d = r.json()
        except Exception: d = None
        return r.status, d
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle()
    call("POST", "/ingredients", {"name": "Flour", "price": 2, "packSize": 1, "unit": "kg"})
    call("POST", "/ingredients", {"name": "Butter", "price": 4, "packSize": 1, "unit": "kg"})
    price = lambda n: call("GET", "/ingredients/" + n.lower())[1]["data"]["price"] if "data" in (call("GET", "/ingredients/" + n.lower())[1] or {}) else call("GET", "/ingredients/" + n.lower())[1]["price"]

    pg.click("#ul"); pg.wait_for_selector('[data-ustab="bk"]'); pg.click('[data-ustab="bk"]'); settle(600)
    chk("Backup tab opens", pg.is_visible("#usbk"), True)
    chk("schedule is explained", "every night" in T("#usbk") or "switched off" in T("#usbk"), True)
    pg.click("#bknow"); settle(1500)
    chk("a backup is listed after Back up now", pg.locator("#usbk tbody tr").count() >= 1 and "Manual" in T("#usbk tbody"), True)
    with pg.expect_download() as dl: pg.click("#usbk tbody tr >> nth=0 >> a")
    chk("download gives a zip file", dl.value.suggested_filename.endswith(".zip"), True)

    call("PATCH", "/ingredients/flour", {"price": 3})
    call("DELETE", "/ingredients/butter")
    pg.click('#usbk [data-bkopen]'); settle(800)
    chk("comparison lists the changed ingredient", "Flour" in T("#usbk") and "price: 3 → 2" in T("#usbk"), True)
    chk("item only in the backup is mentioned", "1 ingredients" in T("#usbk"), True)
    chk("default keeps the current version", pg.is_checked('input[data-bkc="ingredient:flour"][value="current"]'), True)
    pg.click('[data-bkdef="backup"]'); settle(200)
    chk("'use all from backup' selects it", pg.is_checked('input[data-bkc="ingredient:flour"][value="backup"]'), True)
    pg.check('input[data-bkc="ingredient:flour"][value="current"]')
    pg.click("#bkgo"); settle(200); chk("restore asks to confirm", "Sure?" in T("#bkgo"), True)
    pg.click("#bkgo"); settle(1500)
    chk("restore finished screen", "Restore finished" in T("#usbk"), True)
    chk("per-item choice applied: Flour kept at 3, Butter came back", (call("GET", "/ingredients/flour")[1].get("price", call("GET", "/ingredients/flour")[1]), call("GET", "/ingredients/butter")[0]), (3, 200)) if False else None
    s, d = call("GET", "/ingredients?limit=50"); got = {i["name"]: i["price"] for i in d["data"] if i["name"] in ("Flour", "Butter")}
    chk("Flour kept at the current price, Butter restored", got, {"Flour": 3, "Butter": 4})
    pg.click("#bkreload"); pg.wait_for_selector("#ed"); settle(700)
    pg.click("#ul"); pg.wait_for_selector('[data-ustab="bk"]'); pg.click('[data-ustab="bk"]'); settle(700)
    chk("the safety copy of the restore is listed", "Before a restore" in T("#usbk tbody"), True)
    manual = pg.locator('#usbk tbody tr:has-text("Manual") [data-bkopen]').first
    manual.click(); settle(800)
    pg.check('input[name="bkmode"][value="replace"]'); settle(200)
    chk("replace mode warns and hides the per-item list", ("will be replaced" in T("#usbk"), pg.locator("[data-bkc]").count()), (True, 0))
    pg.click("#bkgo"); pg.click("#bkgo"); settle(1500)
    s, d = call("GET", "/ingredients?limit=50"); chk("replace restores exactly the backup", {i["name"]: i["price"] for i in d["data"] if i["name"] in ("Flour", "Butter")}, {"Flour": 2, "Butter": 4})
    pg.reload(); pg.wait_for_selector("#ed"); pg.click("#ul"); pg.wait_for_selector('[data-ustab="bk"]'); pg.click('[data-ustab="bk"]'); settle(700)
    # passphrase encryption
    pg.click("#bkencset"); settle(200)
    pg.fill("#bkpw1", "open sesame 1"); pg.fill("#bkpw2", "open sesame 2"); pg.click("#bkencsave"); settle(500)
    chk("mismatching passphrases are explained", "not the same" in T("#bkmsg"), True)
    pg.fill("#bkpw1", "open sesame 1"); pg.fill("#bkpw2", "open sesame 1"); pg.click("#bkencsave"); settle(800)
    chk("encryption is switched on", "are now encrypted" in T("#bkmsg") and pg.is_visible("#bkencoff"), True)
    pg.click("#bknow"); settle(1500)
    chk("the new backup is marked as locked", "🔒" in T("#usbk tbody tr >> nth=0"), True)
    pg.click('#usbk tr:has-text("🔒") [data-bkopen]'); settle(900)
    chk("an encrypted backup opens (server has the passphrase)", "Restore from foodcost-manual" in T("#usbk"), True)
    pg.click("#bkback"); settle(500)
    pg.click("#bkencoff"); pg.click("#bkencoff"); settle(800)
    chk("encryption can be turned off", pg.is_visible("#bkencset") and not pg.is_visible("#bkencoff"), True)
    # external location (WebDAV stand-in on this machine: only when the app runs here too; in CI the app is in a container, see backup_remote_test.js)
    REMOTE = not (len(sys.argv) > 4 and sys.argv[4] == "docker")
    if REMOTE:
      pass
      pg.click("#bkaddloc"); settle(200)
      pg.select_option("#bkftype", "webdav"); settle(200)
      pg.fill('[data-bkf="name"]', "Test NAS"); pg.fill('[data-bkf="url"]', DAV); pg.fill('[data-bkf="username"]', "bob"); pg.fill('[data-bkf="secret"]', "wrong")
      pg.click("#bkftest"); settle(800)
      chk("a private address is refused until allowed", "private network" in T("#bkmsg"), True)
      pg.check('[data-bkf="allowPrivate"]'); pg.click("#bkftest"); settle(800)
      chk("a wrong password is explained", "refused" in T("#bkmsg"), True)
      pg.fill('[data-bkf="secret"]', "davpass"); pg.click("#bkftest"); settle(800)
      chk("test connection works", "Connection works" in T("#bkmsg"), True)
      pg.click("#bkfsave"); settle(800)
      chk("location is listed", "Test NAS" in T("#usbk") and "Yes" in T("#usbk"), True)
      pg.click("#bknow"); settle(1800)
      chk("a new backup is copied there", "Test NAS ✓" in T("#bkmsg") and len(FILES) == 1, True)
      pg.click("[data-bkbrowse]"); settle(900)
      chk("browsing lists the remote backup", pg.locator("#usbk tbody tr").count() == 1 and "Manual" in T("#usbk tbody"), True)
      pg.click("[data-rmopen]"); settle(900)
      chk("restore from the remote file opens the comparison", "Restore from foodcost-manual" in T("#usbk"), True)
      pg.click("#bkback"); settle(500)
      chk("back from a remote restore returns to the remote list", pg.is_visible("#bkremback"), True)
      pg.click("#bkremback"); settle(300)
      pg.click("[data-bkedit]"); settle(300)
      chk("editing never shows the saved password", pg.input_value('[data-bkf="secret"]') == "" and "saved" in pg.get_attribute('[data-bkf="secret"]', "placeholder"), True)
      pg.click("#bkfdel"); pg.click("#bkfdel"); settle(800)
      chk("location can be removed", "Test NAS" not in T("#usbk"), True)
    pg.set_viewport_size({"width": 390, "height": 800}); settle(300)
    chk("Backup tab fits a phone", pg.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    pg.set_viewport_size({"width": 1280, "height": 900})
    pg.click('#usbk [data-bkdel] >> nth=0'); settle(200); pg.click('#usbk [data-bkdel] >> nth=0'); settle(800)
    chk("a backup can be deleted (two clicks)", "Deleted" in T("#bkmsg"), True)
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
