"""Two-step sign-in in the browser: Account setup, recovery codes, the login page asking for a code, turning it off.
Usage: python3 ci/twofa.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD  (needs Node to compute codes: uses ci/twofa_code.js)"""
import sys, subprocess, time
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want; bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
code = lambda secret, ahead=0: subprocess.check_output(["node", "-e", "console.log(require('./twofactor.js').codeAt(process.argv[1],Date.now()+Number(process.argv[2])*1000))", secret, str(ahead)], cwd=__file__.rsplit("/ci/", 1)[0]).decode().strip()
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(800)
    pg.click("#ul")
    pg.wait_for_selector("#tfa"); pg.wait_for_timeout(300)
    chk("Account shows the setup", pg.locator("#tfastart").count(), 1)
    pg.fill("#tfapw", AP); pg.click("#tfastart"); pg.wait_for_selector("#tfakey")
    secret = pg.inner_text("#tfakey").replace(" ", "")
    chk("a key of 32 characters is shown", len(secret), 32)
    pg.fill("#tfacode", "000000"); pg.click("#tfaon"); pg.wait_for_timeout(400)
    chk("a wrong code is explained", "wrong" in pg.inner_text("#tfamsg"), True)
    pg.fill("#tfacode", code(secret)); pg.click("#tfaon"); pg.wait_for_selector("#tfacodes")
    rec = pg.inner_text("#tfacodes").split()
    chk("ten recovery codes are shown once", len(rec), 10)
    pg.click("#tfadone"); pg.wait_for_timeout(300)
    chk("then the page says it is on", "is on" in pg.inner_text("#tfa"), True)
    # sign in again in a fresh context: the login page asks for the code
    c2 = br.new_context(); l = c2.new_page(); l.goto(B + "/login"); l.fill("#u", AU); l.fill("#p", AP); l.click("#b"); l.wait_for_timeout(600)
    chk("the code box appears, still on the login page", (l.locator("#c").is_visible(), l.url.rstrip("/").endswith("/login")), (True, True))
    l.fill("#c", "111111"); l.click("#b"); l.wait_for_timeout(600)
    chk("a wrong code is refused", "wrong" in l.inner_text("#e"), True)
    l.fill("#c", rec[0]); l.click("#b"); l.wait_for_url(B + "/")
    chk("a recovery code signs in", l.url.rstrip("/") == B, True)
    # turn it off from the first session (its session was kept when it was enabled)
    pg.reload(); pg.wait_for_selector("#ed"); pg.click("#ul"); pg.wait_for_selector("#tfaoff")
    pg.fill("#tfapw", AP); pg.fill("#tfacode", rec[1]); pg.click("#tfaoff"); pg.wait_for_timeout(600)
    chk("turned off again", pg.locator("#tfastart").count(), 1)
    chk("no page errors", errs, [])
    br.close()
sys.exit(1 if bad else 0)
