document.addEventListener("change",e=>{if(e.target.id==="mcat")renderMN()});
function renderMN(){
  const ms=Object.values(menu).sort((a,b)=>String(a.name).localeCompare(String(b.name)));
  if(!mcur||!menu[mcur])mcur=ms[0]?ms[0].id:null;
  $("#mn").innerHTML=`<h2 style="font-size:16px;margin-bottom:4px">Menu items</h2>
<div class="note" style="margin:0 0 10px">Build a dish from ingredients and recipes. Costs come from your price list and your recipes.</div>
<div class="row"><label>Preferred food cost %<input id="mtgt" class="sm" inputmode="decimal" value="${esc(tgt)}"></label><label>Default VAT %<input id="mvd" class="sm" inputmode="decimal" value="${esc(vatDef)}"></label><button class="pri" id="mnew">+ New menu item</button></div>
${mlist(ms)}
<div id="mnb"></div>`;
  renderMB();
}
function mrow(c,i,rs){
  const d=`data-mi="${i}"`;
  const pick=c.t==="r"?`<select aria-label="Recipe" ${d} data-mf="rid"><option value="">Choose recipe…</option>${rs.map(r=>`<option value="${esc(r.id)}"${r.id===c.rid?" selected":""}>${esc(r.name)}</option>`).join("")}</select>`:`<input aria-label="Ingredient" ${d} data-mf="n" list="ik" value="${esc(c.n)}" placeholder="Ingredient">`;
  const unit=c.t==="r"?`<span class="badge">portion(s)</span>`:`<select aria-label="Unit" ${d} data-mf="u">${opts(c.u)}</select>`;
  return `<tr><td><select aria-label="Type" ${d} data-mf="t"><option value="i"${c.t!=="r"?" selected":""}>Ingredient</option><option value="r"${c.t==="r"?" selected":""}>Recipe</option></select></td><td>${pick}</td><td><input aria-label="Amount" class="q" ${d} data-mf="q" inputmode="decimal" value="${esc(c.q)}"></td><td>${unit}</td><td class="out" id="mc${i}"></td><td><button class="del" data-mdel="${i}" title="Remove" aria-label="Remove line">×</button></td></tr>`;
}
function renderMB(){
  const m=menu[mcur],el=$("#mnb");if(m)syncPx(m,"v");
  if(!m){el.innerHTML=`<div class="note">No menu items yet. Press “+ New menu item”.</div>`;return}
  const rs=recipes.filter(r=>String(r.name||"").trim());
  const cs=[...new Set(Object.values(menu).map(x=>String(x.cat||"").trim()).filter(Boolean))].sort();
  el.innerHTML=`<input class="big" id="mname" value="${esc(m.name)}" placeholder="Menu item name">
<datalist id="mck">${cs.map(c=>`<option value="${esc(c)}">`).join("")}</datalist>
<div class="row"><label>Category<input id="mcat" list="mck" value="${esc(m.cat)}" placeholder="e.g. Starters"></label><label>Gross price (incl. VAT)<input id="mgross" class="sm" inputmode="decimal" value="${esc(m.gross)}"></label><label>VAT %<input id="mvat" class="sm" inputmode="decimal" value="${esc(m.vat)}" placeholder="${esc(vatDef)}"></label><label>Net price (excl. VAT)<input id="mprice" class="sm" inputmode="decimal" value="${esc(m.price)}"></label><label>Target food cost % (optional)<input id="mtg" class="sm" inputmode="decimal" value="${esc(m.tg)}" placeholder="${esc(tgt)}"></label></div>
<div class="scroll"><table style="min-width:680px"><thead><tr><th>Type</th><th>Ingredient or recipe</th><th>Amount</th><th>Unit</th><th>Cost</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${m.items.map((c,i)=>mrow(c,i,rs)).join("")}</tbody></table></div>
<div class="row"><button id="madd">+ Add component</button><button id="mdr" class="del">Delete menu item</button></div>
<div class="tot"><div><b id="mt1">–</b><span>Cost per portion</span></div><div><b id="mt2">–</b><span>Food cost %</span></div><div><b id="mt3">–</b><span>Margin per portion</span></div><div><b id="mt4">–</b><span id="mt4l">Suggested price</span></div><div><b id="mt5">–</b><span>Suggested price incl. VAT</span></div></div>
<div class="warn" id="mwn"></div>
<div id="mnu"></div>
<div id="mal"></div>
<div class="note" id="msg"></div>
<div class="note">For a recipe, the amount is the number of servings used. Recipe costs use current prices from the price list.</div>`;
  mcalc();
}
function mcalc(){
  const m=menu[mcur];if(!m)return;
  let tot=0,issues=0;
  m.items.forEach((c,i)=>{
    const r=ccost(c),el=$("#mc"+i);if(!el)return;
    el.textContent=r.v!=null?money(r.v):(r.note||"–");
    if(r.v!=null){tot+=r.v;if(r.w)issues++}else if(r.note)issues++;
  });
  const p=num(m.price);
  $("#mt1").textContent=tot?money(tot):"–";
  $("#mt2").textContent=tot&&p?fmt(tot/p*100)+"%":"–";
  $("#mt3").textContent=tot&&p?money(p-tot):"–";
  const te=num(m.tg)||num(tgt),ok=te>0&&te<100,tp=tot&&ok?tot/(te/100):0;
  $("#mt4").textContent=tp?money(tp):"–";
  $("#mt5").textContent=tp?money(tp*(1+vr(m)/100)):"–";
  $("#mt4l").textContent="Suggested price at "+(ok?fmt(te):"?")+"% food cost (excl. VAT)";
  $("#msg").textContent=!tp||!p?"":p<tp-0.005?"Your net price is "+money(tp-p)+" below the suggestion (food cost "+fmt(tot/p*100)+"% against a target of "+fmt(te)+"%).":"Your net price meets the target food cost.";
  $("#mwn").textContent=issues?"Some components have no usable price, so this cost may be incomplete.":"";
  if(window.renderMNU)renderMNU();
  if(window.renderMAL)renderMAL();
}
document.addEventListener("input",e=>{
  const t=e.target,m=menu[mcur];if(!m||!t.closest("#mn"))return;
  if(t.id==="mname"){m.name=t.value;const bt=document.querySelector(`[data-mid="${m.id}"]`);if(bt)bt.textContent=m.name||"Untitled"}
  else if(t.id==="mprice"){m.price=t.value;syncPx(m,"n");$("#mgross").value=m.gross}
  else if(t.id==="mgross"){m.gross=t.value;syncPx(m,"g");$("#mprice").value=m.price}
  else if(t.id==="mvat"){m.vat=t.value;syncPx(m,"v");$("#mgross").value=m.gross;$("#mprice").value=m.price}
  else if(t.id==="mcat")m.cat=t.value;
  else if(t.id==="mtg")m.tg=t.value;
  else if(t.dataset.mf!=null){
    const c=m.items[+t.dataset.mi],f=t.dataset.mf;c[f]=t.value;
    if(f==="t"){c.n="";c.rid="";c.u="g";renderMB();saveMenu();return}
  }else return;
  mcalc();saveMenu();
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  const m=menu[mcur],blank=()=>({t:"i",n:"",rid:"",q:"",u:"g"});
  if(b.id==="ml"){if(pv!=="mn")showView("mn")}
  else if(b.id==="mnew"){const x={id:uid(),name:"",price:"",items:[blank()],updated:Date.now()};menu[x.id]=x;mcur=x.id;saveMenu();renderMN()}
  else if(b.dataset.mid){mcur=b.dataset.mid;renderMN()}
  else if(!m)return;
  else if(b.id==="madd"){m.items.push(blank());renderMB();saveMenu()}
  else if(b.dataset.mdel!=null){m.items.splice(+b.dataset.mdel,1);if(!m.items.length)m.items.push(blank());renderMB();saveMenu()}
  else if(b.id==="mdr"){
    if(pArm!=="m"+mcur){pArm="m"+mcur;b.textContent="Tap again to confirm";return}
    delete menu[mcur];pArm=null;mcur=null;saveMenu();renderMN();
  }
});
const flt={q:"",v:"",c:"",s:"n",g:false,gp:"",np:false,nn:false};
const PSEL=new Set();
const alSum=b=>!(window.ALG&&ALG.has(b))?"":(b.al.length||(b.am||[]).length)?b.al.map(a=>ALG.NAME[a]).concat((b.am||[]).map(a=>ALG.NAME[a]+" (traces)")).join(", "):"None";
const alBtn=(k,b)=>{const sm=alSum(b);return sm?`<button data-ak="${esc(k)}" class="nbtn has" title="Allergens: ${esc(sm)}. Edit" aria-label="Allergens of ${esc(b.n)}: ${esc(sm)}">${esc(sm.length>22?sm.slice(0,20)+"…":sm)}</button>`:`<button data-ak="${esc(k)}" class="nbtn lnk" title="Add allergens for ${esc(b.n)}">Add allergens</button>`};
const nuHas=b=>!!(window.NU&&NU.has(b.nu));
const noPrice=b=>!(num(b.price)>0&&num(b.pq)>0);
let gmOpen=false;
function pbList(){
  const q=flt.q.trim().toLowerCase(),c=flt.c.toLowerCase();
  const es=Object.entries(book).filter(([k,b])=>{
    if(q&&!(String(b.n).toLowerCase().includes(q)||String(b.sku||"").toLowerCase().includes(q)))return false;
    const hv=key(b.vendor);
    if(flt.v==="-"){if(hv)return false}else if(flt.v&&hv!==flt.v)return false;
    if(c&&String(b.cat||"").trim().toLowerCase()!==c)return false;
    if(flt.np&&!noPrice(b))return false;
    if(flt.nn&&nuHas(b))return false;
    if(flt.gp==="-"){if(b.gp&&groups[b.gp])return false}else if(flt.gp&&b.gp!==flt.gp)return false;
    return true;
  });
  const s=flt.g?"v":flt.s,val=b=>String(s==="v"?(b.vendor||""):s==="c"?(b.cat||""):b.n).trim().toLowerCase();
  es.sort((a,b)=>{const x=val(a[1]),y=val(b[1]);if(!x!==!y)return x?-1:1;return x.localeCompare(y)||String(a[1].n).localeCompare(String(b[1].n))});
  return es;
}
function grp(es,i){
  if(!flt.g)return"";const b=es[i][1];
  if(i&&key(es[i-1][1].vendor)===key(b.vendor))return"";
  return `<tr><td colspan="9" class="badge gr" style="padding-top:12px"><b>${esc(b.vendor||"No vendor")}</b></td></tr>`;
}
function filterBar(){
  const vo=Object.entries(vendors).sort((a,b)=>a[1].n.localeCompare(b[1].n)).map(([k,v])=>`<option value="${esc(k)}"${flt.v===k?" selected":""}>${esc(v.n)}</option>`).join("");
  const m=new Map();Object.values(book).forEach(b=>{const t=String(b.cat||"").trim();if(t&&!m.has(t.toLowerCase()))m.set(t.toLowerCase(),t)});
  const co=[...m.values()].sort((a,b)=>a.localeCompare(b)).map(c=>`<option${flt.c===c?" selected":""}>${esc(c)}</option>`).join("");
  const so=[["n","Name"],["v","Vendor"],["c","Category"]].map(([v,t])=>`<option value="${v}"${flt.s===v?" selected":""}>${t}</option>`).join("");
  return `<div class="row"><label>Search<input id="fq" value="${esc(flt.q)}" placeholder="Name or SKU"></label><label>Vendor<select id="fv"><option value="">All</option><option value="-"${flt.v==="-"?" selected":""}>No vendor</option>${vo}</select></label><label>Category<select id="fc"><option value="">All</option>${co}</select></label>${Object.keys(groups).length?`<label>Group<select id="fgp"><option value="">All</option><option value="-"${flt.gp==="-"?" selected":""}>No group</option>${Object.entries(groups).sort((a,b)=>a[1].n.localeCompare(b[1].n)).map(([id,g])=>`<option value="${esc(id)}"${flt.gp===id?" selected":""}>${esc(g.n)}</option>`).join("")}</select></label>`:""}<label>Sort by<select id="fs"${flt.g?" disabled":""}>${so}</select></label><label style="flex-direction:row;align-items:center;gap:6px;padding-bottom:6px"><input type="checkbox" id="fnp"${flt.np?" checked":""}> No price</label><label style="flex-direction:row;align-items:center;gap:6px;padding-bottom:6px"><input type="checkbox" id="fnn"${flt.nn?" checked":""}> No nutrition</label><label style="flex-direction:row;align-items:center;gap:6px;padding-bottom:6px"><input type="checkbox" id="fg"${flt.g?" checked":""}> Group by vendor</label><div class="badge" style="padding-bottom:8px">${pbList().length} of ${Object.keys(book).length}</div></div>`;
}
document.addEventListener("input",e=>{
  if(e.target.id==="rq"){renderList();return}
  const t=e.target;if(t.id!=="fq")return;
  flt.q=t.value;const p=t.selectionStart;renderPB();
  const el=$("#fq");el.focus();el.setSelectionRange(p,p);
});
document.addEventListener("change",e=>{
  const t=e.target;
  if(t.id==="fv")flt.v=t.value;else if(t.id==="fc")flt.c=t.value;else if(t.id==="fs")flt.s=t.value;else if(t.id==="fgp")flt.gp=t.value;else if(t.id==="fg")flt.g=t.checked;else if(t.id==="fnp")flt.np=t.checked;else if(t.id==="fnn")flt.nn=t.checked;else return;
  renderPB();
});
function addVendor(n){n=String(n||"").trim();const k=key(n);if(!k||vendors[k])return false;vendors[k]={n};return true}
function saveVendors(){
  renderDl();clearTimeout(vt);status("Saving…");
  vt=setTimeout(async()=>{
    try{
      if(coll)await coll.doc("_vendors").set({list:JSON.parse(JSON.stringify(vendors)),updated:Date.now()});
      else localStorage.setItem("rc:vendors",JSON.stringify(vendors));
      status(coll?"Saved to the server":"Saved on this device");
    }catch(e){status("Couldn’t save vendors")}
  },500);
}
function vmsg(t){const m=$("#vm");if(m)m.textContent=t}
