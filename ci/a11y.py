"""Accessibility scan (axe-core, WCAG 2 A/AA + best practice) of the login page and every main tab, light and dark.
Usage: python3 ci/a11y.py http://127.0.0.1:3222 ADMIN_USER ADMIN_PASSWORD   (axe from AXE_JS or /tmp/axe/node_modules/axe-core/axe.min.js; npm i axe-core --prefix /tmp/axe)
Fails on serious or critical findings; moderate and minor ones are listed only."""
import sys, os
from playwright.sync_api import sync_playwright
B, AU, AP = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
axe = open(os.environ.get("AXE_JS", "/tmp/axe/node_modules/axe-core/axe.min.js")).read()
bad = 0
JS = "async()=>{const r=await axe.run(document,{runOnly:['wcag2a','wcag2aa','best-practice']});return r.violations.map(v=>({id:v.id,impact:v.impact,n:v.nodes.length,ex:v.nodes.slice(0,2).map(n=>n.target.join(' '))}))}"
def scan(pg, name):
    global bad
    pg.add_script_tag(content=axe)
    v = pg.evaluate(JS)
    hard = [x for x in v if x["impact"] in ("serious", "critical")]
    bad += len(hard)
    for x in v: print(("FAIL " if x in hard else "note ") + f"{name}: {x['id']} ({x['impact']}, {x['n']}) {x['ex']}")
    if not v: print(f"PASS {name}: no findings")
with sync_playwright() as p:
    br = p.chromium.launch()
    for scheme in ("light", "dark"):
        ctx = br.new_context(viewport={"width": 1280, "height": 900}, color_scheme=scheme); pg = ctx.new_page()
        pg.goto(B + "/login"); scan(pg, f"login ({scheme})")
        pg.fill("#u", AU); pg.fill("#p", AP); pg.click("#b"); pg.wait_for_url(B + "/"); pg.wait_for_selector("#ed"); pg.wait_for_timeout(800)
        for t in pg.evaluate("[...document.querySelectorAll('nav button')].map(b=>b.id).filter(Boolean)"):
            pg.click("#" + t); pg.wait_for_timeout(400); scan(pg, f"tab {t} ({scheme})")
        ctx.close()
print("FAILURES:", bad)
sys.exit(1 if bad else 0)
