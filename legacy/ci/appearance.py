"""Appearance: theme button, Appearance tab (mode, colours, logo, icon), sign-in page, roles.
Usage: python3 ci/appearance.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (needs a fresh database)"""
import sys, json, zlib, struct
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
bad = 0
def chk(label, got, want):
    global bad
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + label + ("" if ok else f"  got {got!r} want {want!r}"))
def png(w, h, rgb=(20, 90, 160)):
    def ch(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    raw = (b"\x00" + bytes(rgb) * w) * h
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={"width": 1280, "height": 900}, color_scheme="light")
    pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    T = lambda q: pg.inner_text(q).strip()
    def settle(ms=400): pg.wait_for_timeout(ms)
    css = lambda q, prop: pg.evaluate(f"(()=>getComputedStyle(document.querySelector('{q}')).{prop})()")
    var = lambda n: pg.evaluate(f"(()=>getComputedStyle(document.documentElement).getPropertyValue('{n}').trim())()")
    pg.goto(B + "/login"); pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b")
    pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); settle(600)

    # ---------- mode
    chk("starts automatic (light device)", (pg.evaluate("(()=>document.documentElement.dataset.theme||'')()"), var("--bg")), ("", "#faf7f2"))
    pg.click("#thb"); settle(200)
    chk("button: light", (pg.evaluate("(()=>document.documentElement.dataset.theme)()"), var("--bg")), ("light", "#faf7f2"))
    pg.click("#thb"); settle(200)
    chk("button: dark", (pg.evaluate("(()=>document.documentElement.dataset.theme)()"), var("--bg")), ("dark", "#1c1917"))
    chk("the whole page follows (body colour)", css("body", "backgroundColor"), "rgb(28, 25, 23)")
    pg.reload(); pg.wait_for_selector("#ed"); settle(500)
    chk("choice is remembered after a reload", (pg.evaluate("(()=>document.documentElement.dataset.theme)()"), var("--bg")), ("dark", "#1c1917"))
    pg.click("#thb"); settle(200)
    chk("button: back to automatic", (pg.evaluate("(()=>document.documentElement.dataset.theme||'')()"), var("--bg")), ("", "#faf7f2"))

    # ---------- Appearance tab
    pg.click("#ul"); pg.wait_for_selector('[data-ustab="app"]'); settle(300)
    chk("sub-tabs: account is shown first", (pg.is_visible("#usacc"), pg.is_visible("#usapp")), (True, False))
    pg.click('[data-ustab="app"]'); settle(300)
    chk("Appearance tab opens", (pg.is_visible("#usapp"), pg.is_visible("#usacc")), (True, False))
    chk("mode radio shows automatic", pg.is_checked('input[name="apmode"][value="auto"]'), True)
    pg.check('input[name="apmode"][value="dark"]'); settle(200)
    chk("choosing dark in the tab applies it", var("--bg"), "#1c1917")
    pg.check('input[name="apmode"][value="auto"]'); settle(200)
    chk("admin sees name, logo, icon and colour settings", all(pg.locator(s).count() for s in ["#apname", '[data-apup="logo"]', '[data-apup="icon"]', '[data-apc="light.acc"]', '[data-apc="dark.acc"]', "#apsave"]), True)

    # ---------- colours: live preview, save, persist
    def setcolor(sel, val): pg.evaluate("([s,v])=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [sel, val])
    setcolor('[data-apc="light.acc"]', "#0b6e4f"); settle(200)
    chk("preview changes the page immediately", var("--acc"), "#0b6e4f")
    chk("button text colour follows the accent", var("--onacc"), "#ffffff")
    setcolor('[data-apc="light.acc"]', "#ffe14d"); settle(200)
    chk("light accent gets dark button text", var("--onacc"), "#1a1411")
    chk("poor contrast is called out", pg.is_visible("#apwarn"), True)
    setcolor('[data-apc="light.acc"]', "#0b6e4f"); setcolor('[data-apc="dark.acc"]', "#7ee0b5"); setcolor('[data-apc="light.bg"]', "#eef6f2"); settle(200)
    chk("no warning for a good choice", pg.is_visible("#apwarn"), False)
    pg.click("#ul"); settle(300)
    pg.click("#rl"); settle(300)
    chk("leaving the page without saving drops the preview", var("--acc"), "#b4481f")
    pg.click("#ul"); pg.wait_for_selector('[data-ustab="app"]'); pg.click('[data-ustab="app"]'); settle(300)
    chk("unsaved colours are not kept", pg.input_value('[data-apc="light.acc"]'), "#b4481f")
    setcolor('[data-apc="light.acc"]', "#0b6e4f"); setcolor('[data-apc="light.bg"]', "#eef6f2"); setcolor('[data-apc="dark.acc"]', "#7ee0b5")
    pg.fill("#apname", "Chez Jo"); pg.click("#apsave"); settle(900)
    chk("saved", "Saved" in T("#apmsg"), True)
    chk("header shows the new name and title", (T("#bn"), pg.title()), ("Chez Jo", "Chez Jo"))
    pg.reload(); pg.wait_for_selector("#ed"); settle(700)
    chk("colours survive a reload (light)", (var("--acc"), var("--bg")), ("#0b6e4f", "#eef6f2"))
    chk("new recipe button uses the accent", css("#new", "backgroundColor"), "rgb(11, 110, 79)")
    pg.click("#thb"); pg.click("#thb"); settle(300)
    chk("dark colours apply too", (var("--acc"), var("--bg")), ("#7ee0b5", "#1c1917"))
    pg.click("#thb"); settle(200)

    # ---------- logo and icon
    pg.click("#ul"); pg.wait_for_selector('[data-ustab="app"]'); pg.click('[data-ustab="app"]'); settle(300)
    pg.set_input_files("#apf-logo", {"name": "logo.png", "mimeType": "image/png", "buffer": png(300, 80)}); settle(900)
    chk("logo appears in the header", pg.locator("#bl img").count(), 1)
    chk("logo loads", pg.evaluate("(()=>{const i=document.querySelector('#bl img');return i.complete&&i.naturalWidth===300})()"), True)
    chk("name stays next to the logo by default", pg.is_visible("#bn"), True)
    pg.uncheck("#apshow"); pg.click("#apsave"); settle(800)
    chk("name can be hidden when there is a logo", pg.is_visible("#bn"), False)
    pg.set_input_files("#apf-icon", {"name": "small.png", "mimeType": "image/png", "buffer": png(64, 64)}); settle(700)
    chk("a too-small icon is explained", "192" in T("#apmsg") and pg.locator('[data-aprm="icon"]').count() == 0, True)
    pg.set_input_files("#apf-icon", {"name": "icon.png", "mimeType": "image/png", "buffer": png(256, 256)}); settle(900)
    chk("icon saved and shown", pg.locator('[data-aprm="icon"]').count(), 1)
    chk("browser tab icon points to it", pg.evaluate("(()=>document.querySelector('link[rel=icon]').getAttribute('href'))()").startswith("/brand/icon"), True)
    pg.fill('[data-apurl="logo"]', "http://127.0.0.1:9/nothing"); pg.click('[data-apfetch="logo"]'); settle(1500)
    chk("a failing fetch shows the reason", "Couldn" in T("#apmsg") or "refused" in T("#apmsg").lower() or "fetch" in T("#apmsg").lower(), True)
    pg.click('[data-aprm="logo"]'); settle(700)
    chk("logo can be removed", (pg.locator("#bl img").count(), T("#bl")), (0, "🍲"))

    # ---------- sign-in page uses the same look
    anon = br.new_context(viewport={"width": 390, "height": 800}, color_scheme="dark"); ap = anon.new_page(); ap.goto(B + "/login"); ap.wait_for_timeout(700)
    chk("sign-in page: dark device gets the custom dark colours", ap.evaluate("(()=>getComputedStyle(document.documentElement).getPropertyValue('--acc').trim())()"), "#7ee0b5")
    chk("sign-in page: name", ap.inner_text("#bn").strip(), "Chez Jo")
    chk("sign-in page fits a phone", ap.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    anon.close()

    # ---------- reset
    pg.click('[data-ustab="app"]') if False else None
    pg.click("#apreset"); settle(200); chk("reset asks first", "Sure?" in T("#apreset"), True)
    pg.click("#apreset"); settle(900)
    chk("reset restores the colours", (var("--acc"), T("#bn")), ("#b4481f", "foodcost"))
    pg.set_viewport_size({"width": 390, "height": 800}); settle(300)
    chk("Appearance tab fits a phone", pg.evaluate("(()=>document.documentElement.scrollWidth<=window.innerWidth+1)()"), True)
    pg.set_viewport_size({"width": 1280, "height": 900})

    # ---------- a manager only gets the mode
    r = ctx.request.post(B + "/api/users", headers={"X-Requested-With": "recipe-app", "Content-Type": "application/json"}, data=json.dumps({"username": "mgr", "name": "Mia", "role": "manager", "password": "managerpass1"}))
    mc = br.new_context(viewport={"width": 1280, "height": 900}); mp = mc.new_page()
    mp.goto(B + "/login"); mp.fill("#u", "mgr"); mp.fill("#p", "managerpass1"); mp.click("#b"); mp.wait_for_url(B + "/"); mp.wait_for_selector("#ed"); mp.wait_for_timeout(600)
    mp.click("#ul"); mp.wait_for_selector('[data-ustab="app"]'); mp.click('[data-ustab="app"]'); mp.wait_for_timeout(300)
    chk("manager can pick light or dark", mp.locator('input[name="apmode"]').count(), 3)
    chk("manager can't edit colours, logo or name", (mp.locator("#apsave").count(), mp.locator("#apname").count(), mp.locator('[data-apc]').count()), (0, 0, 0))
    mc.close()
    chk("no page errors", errs, [])
    br.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
