/* Data tab: cost report as CSV or a printed sheet. The numbers come from /api/v1/reports/costs (the server's cost maths). */
const RP = { of: "recipes", msg: "", bad: false };
const rpMoney = v => v == null ? "–" : money(Number(v));
function rpHtml() {
  return `<div class="dset" id="rp"><h3>Cost report</h3><div class="note" style="margin:0">One row per recipe or menu item with cost, margin, food cost % and allergens. Download it for Excel, or print it as a sheet.</div>
<div class="row"><label>Report on<select id="rpof"><option value="recipes"${RP.of === "recipes" ? " selected" : ""}>Recipes</option><option value="menu"${RP.of === "menu" ? " selected" : ""}>Menu items</option></select></label>
<button id="rpcsv">Download (.csv)</button><button id="rpprint">🖨 Print sheet</button></div>
<div id="rpmsg" class="${RP.bad ? "warn" : "note"}" role="status" style="margin-top:8px">${esc(RP.msg)}</div></div>`;
}
function rpSay(t, bad) { RP.msg = t; RP.bad = !!bad; const el = $("#rpmsg"); if (el) { el.textContent = t; el.className = bad ? "warn" : "note" } }
async function rpGet(fmt, extra) {
  const r = await fetch("/api/v1/reports/costs?of=" + RP.of + "&format=" + fmt + (extra || ""), { credentials: "same-origin", headers: { "X-Requested-With": "recipe-app" } });
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out") }
  if (!r.ok) { let m = "HTTP " + r.status; try { m = (await r.json()).error || m } catch (x) { } throw new Error(m) }
  return r;
}
function rpTable(rows) {
  const menu = RP.of === "menu", pct = v => v == null ? "–" : (Math.round(v * 10) / 10) + " %";
  const head = menu ? ["Menu item", "Category", "Net price", "Cost", "Food cost", "Margin", "Contains", "May contain"] : ["Recipe", "Servings", "Total cost", "Per serving", "Contains", "May contain"];
  const body = rows.map(x => "<tr>" + (menu
    ? `<td>${esc(x.name)}${x.incomplete ? " ⚠" : ""}</td><td>${esc(x.category)}</td><td class="n">${rpMoney(x.netPrice)}</td><td class="n">${rpMoney(x.totalCost)}</td><td class="n">${pct(x.foodCostPercent)}</td><td class="n">${rpMoney(x.margin)}</td>`
    : `<td>${esc(x.name)}${x.incomplete ? " ⚠" : ""}</td><td class="n">${x.servings == null ? "–" : x.servings}</td><td class="n">${rpMoney(x.totalCost)}</td><td class="n">${rpMoney(x.costPerServing)}</td>`)
    + `<td>${esc(x.contains)}${x.unknownIngredients ? " (+" + x.unknownIngredients + " unchecked)" : ""}</td><td>${esc(x.mayContain)}</td></tr>`).join("");
  return `<table class="alt"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
}
onRender("renderDT", () => {
  if (!me || me.role === "cook") return;
  const host = $("#dt"); if (host && !$("#rp")) host.insertAdjacentHTML("beforeend", rpHtml());
});
document.addEventListener("change", e => { if (e.target.id === "rpof") { RP.of = e.target.value === "menu" ? "menu" : "recipes"; RP.msg = "" } });
document.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || (b.id !== "rpcsv" && b.id !== "rpprint")) return;
  try {
    if (b.id === "rpcsv") {
      const r = await rpGet("csv", localStorage.getItem("fc:sep") === "semi" ? "&sep=semi" : "");
      const cd = r.headers.get("Content-Disposition") || "", name = (/filename="([^"]+)"/.exec(cd) || [])[1] || "cost-report.csv";
      dDownload(await r.blob(), name); rpSay("Downloaded " + name + ".");
    } else {
      const j = await (await rpGet("json")).json();
      let pr = document.getElementById("iprint"); if (!pr) { pr = document.createElement("div"); pr.id = "iprint"; document.body.appendChild(pr) }
      pr.innerHTML = `<h2>${RP.of === "menu" ? "Menu" : "Recipe"} cost report · ${esc(new Date().toISOString().slice(0, 10))}</h2>${rpTable(j.data)}<p style="font-size:11px">⚠ = some ingredients have no price, so the cost is incomplete.</p>`;
      document.body.classList.add("pr-on"); setTimeout(() => { window.print(); setTimeout(() => document.body.classList.remove("pr-on"), 500) }, 50);
      rpSay(j.count + " row" + (j.count === 1 ? "" : "s") + " sent to the printer dialog.");
    }
  } catch (x) { rpSay("Couldn’t create the report: " + (x.message || x), true) }
});
