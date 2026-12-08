function backToRecipe(){if(cur){applyBook(cur);renderEd()}showView(false)}
function renderVD(){
  const cnt={};Object.values(book).forEach(b=>{const k=key(b.vendor);if(k)cnt[k]=(cnt[k]||0)+1});
  const vs=Object.entries(vendors).sort((a,b)=>a[1].n.localeCompare(b[1].n));
  $("#vd").innerHTML=`<h2 style="font-size:16px;margin-bottom:4px">Vendors</h2>
<div class="note" style="margin:0 0 10px">Add vendors one by one, in bulk, or from a spreadsheet. Vendors you choose in the price list or import are added here automatically.</div>
<div class="row"><label>Name<input id="vn"></label><label>Contact (optional)<input id="vc"></label><button id="va" class="pri">Add</button></div>
<div class="row"><label style="flex:1;min-width:240px">Add several, one per line<textarea id="vb" rows="3"></textarea></label><button id="vba">Add all</button></div>
<div class="row"><button id="vi">Import from Excel or CSV…</button><input type="file" id="vf" accept=".xlsx,.xls,.csv" hidden></div>
<div class="note" id="vm"></div>
${vs.length?`<div class="scroll"><table style="min-width:480px"><thead><tr><th>Vendor</th><th>Contact</th><th>Items</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${vs.map(([k,v])=>`<tr><td><input aria-label="Vendor name" data-vk="${esc(k)}" data-vf="n" value="${esc(v.n)}"></td><td><input aria-label="Contact" data-vk="${esc(k)}" data-vf="contact" value="${esc(v.contact)}"></td><td class="out">${cnt[k]||0}</td><td><button class="del" data-vdel="${esc(k)}" aria-label="Delete vendor ${esc(v.n)}">×</button></td></tr>`).join("")}</tbody></table></div>`:`<div class="note">No vendors yet.</div>`}`;
}
document.addEventListener("input",e=>{
  const t=e.target,k=t.dataset.vk;
  if(!k||!vendors[k]||t.dataset.vf==="n")return;
  vendors[k][t.dataset.vf]=t.value;saveVendors();
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="vl"){if(pv!=="vd")showView("vd")}
  else if(b.id==="va"){
    const n=$("#vn").value.trim();if(!n)return;
    if(!addVendor(n)){vmsg("That vendor already exists.");return}
    vendors[key(n)].contact=$("#vc").value.trim();saveVendors();renderVD();vmsg("Added "+n+".");
  }else if(b.id==="vba"){
    const ls=$("#vb").value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);let a=0;
    ls.forEach(l=>{if(addVendor(l))a++});saveVendors();renderVD();vmsg("Added "+a+" of "+ls.length+" (duplicates skipped).");
  }else if(b.id==="vi")$("#vf").click();
  else if(b.dataset.vdel!=null){
    const k=b.dataset.vdel;
    if(pArm!==k){pArm=k;b.textContent="Sure?";return}
    Object.values(book).forEach(x=>{if(key(x.vendor)===k)x.vendor=""});
    delete vendors[k];pArm=null;saveVendors();saveBook();renderVD();
  }
});
document.addEventListener("change",async e=>{
  const t=e.target,k=t.dataset.vk;
  if(t.dataset.pf==="vendor"&&addVendor(t.value))saveVendors();
  if(k&&vendors[k]&&t.dataset.vf==="n"){
    const n=t.value.trim(),nk=key(n);
    if(!nk||(nk!==k&&vendors[nk])){t.value=vendors[k].n;return}
    const v=vendors[k];v.n=n;
    Object.values(book).forEach(b=>{if(key(b.vendor)===k)b.vendor=n});
    if(nk!==k){delete vendors[k];vendors[nk]=v;const tr=t.closest("tr");tr.querySelectorAll("[data-vk]").forEach(el=>{el.dataset.vk=nk});tr.querySelector("[data-vdel]").dataset.vdel=nk}
    saveVendors();saveBook();
  }
  if(t.id==="vf"&&t.files[0]){
    const f=t.files[0];vmsg("Reading…");
    try{
      const rows=await readFile(f);
      const ks=Object.keys(rows[0]||{}),cn=findCol(ks,["vendor","supplier","name","company"]),cc=findCol(ks,["contact","email","e-mail","phone","telephone"]);
      if(cn===undefined){vmsg("Couldn’t find a Vendor, Supplier or Name column. Columns in the file: "+ks.join(", ")+".");t.value="";return}
      let a=0;const seen=new Set();
      rows.forEach(r=>{const n=String(r[cn]).trim();if(!n)return;seen.add(key(n));if(addVendor(n)){a++;if(cc!==undefined&&r[cc])vendors[key(n)].contact=String(r[cc]).trim()}});
      saveVendors();renderVD();vmsg("Found "+seen.size+" vendors in "+f.name+"; added "+a+" new.");
    }catch(x){vmsg("Couldn’t read that file.")}
    t.value="";
  }
});
const CODES={"9":"ml","10":"l","11":"g","12":"kg","13":"each","14":"each"};
const ALIAS={gram:"g",grams:"g",gr:"g",kgs:"kg",kilo:"kg",kilogram:"kg",liter:"l",litre:"l",liters:"l",litres:"l",lt:"l",milliliter:"ml",millilitre:"ml",piece:"each",pieces:"each",pc:"each",pcs:"each",ea:"each",unit:"each",units:"each",slice:"each",slices:"each",pound:"lb",pounds:"lb",lbs:"lb",ounce:"oz",ounces:"oz",gallon:"gal",quart:"qt",pint:"pt",cups:"cup",tablespoon:"tbsp",teaspoon:"tsp"};
let imp=null,umap={};
try{umap=JSON.parse(localStorage.getItem("rc:umap")||"{}")}catch(e){}
function guessUnit(v){const s=String(v).trim().toLowerCase();return umap[s]||(U[s]?s:ALIAS[s]||CODES[s]||"")}
const pn=x=>num(String(x).replace(/[^\d.,-]/g,""));
function loadLib(){return window.XLSX?Promise.resolve():new Promise((ok,no)=>{const s=document.createElement("script");s.src="/vendor/xlsx.full.min.js";s.onload=ok;s.onerror=()=>no(new Error("lib"));document.head.appendChild(s)})}
async function readFile(f){
  await loadLib();
  const wb=/\.csv$/i.test(f.name)?XLSX.read(await f.text(),{type:"string",raw:true}):XLSX.read(await f.arrayBuffer(),{type:"array"});
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:"",raw:true});
}
function findCol(k,names){return k.find(h=>names.includes(String(h).trim().toLowerCase()))}
function analyze(rows){
  if(!rows.length)return{err:"No rows found in the first sheet."};
  const k=Object.keys(rows[0]);
  const c={n:findCol(k,["name","ingredient","item","product"]),p:findCol(k,["price","cost","case price","pack price"]),u:findCol(k,["unit","uom","unit of measure"]),q:findCol(k,["case qty","qty","quantity","pack size","size","case quantity"]),v:findCol(k,["vendor","supplier"]),g:findCol(k,["category"]),gp:findCol(k,["group","ingredient group"]),df:findCol(k,["default","default for group"]),s:findCol(k,["sku","item code","article number","code"])};
  const miss=Object.entries({Name:c.n,Price:c.p,Unit:c.u,"Case Qty":c.q}).filter(([,v])=>v===undefined).map(([a])=>a);
  if(miss.length)return{err:"Couldn’t find column(s): "+miss.join(", ")+". Columns in the file: "+k.join(", ")+"."};
  const units=[...new Set(rows.map(r=>String(r[c.u]).trim().toLowerCase()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  return{rows,c,units};
}
function showImp(){
  if(imp.err){$("#im").innerHTML=`<div class="warn">${esc(imp.err)}</div>`;return}
  const {rows,c,units}=imp;
  $("#im").innerHTML=`<div class="note" style="margin-bottom:8px"><b>${esc(imp.name)}</b>: ${rows.length} rows. Choose what each unit value in your file means:</div>
<div class="row">${units.map(u=>{const ex=rows.filter(r=>String(r[c.u]).trim().toLowerCase()===u).slice(0,3).map(r=>r[c.n]).join(", ");return `<label>${esc(u)} · ${esc(ex)}<select data-um="${esc(u)}"><option value="">skip these</option>${opts(guessUnit(u))}</select></label>`}).join("")}</div>
<div class="row"><button class="pri" id="ia">Import</button><button id="ic">Cancel</button></div>`;
}
function doImport(){
  const {rows,c}=imp,map={};
  document.querySelectorAll("[data-um]").forEach(s=>{map[s.dataset.um]=s.value});
  umap={...umap,...map};try{localStorage.setItem("rc:umap",JSON.stringify(umap))}catch(e){}
  let add=0,upd=0;const skip=[],gl=[];
  rows.forEach(r=>{
    const n=String(r[c.n]).trim(),p=pn(r[c.p]),q=pn(r[c.q]),u=map[String(r[c.u]).trim().toLowerCase()];
    if(!n)return;
    if(!(p>0)||!(q>0)||!u){skip.push(n+(!(p>0)?" (no price)":!(q>0)?" (no pack size)":" (unit skipped)"));return}
    const k=key(n);book[k]?upd++:add++;
    const o={n,price:String(p),pq:String(q),pu:u},g=x=>x===undefined?"":String(r[x]).trim(),ex=book[k]||{};
    if(ex.gp)o.gp=ex.gp;if(ex.nu)o.nu=ex.nu;if(ex.al){o.al=ex.al;o.am=ex.am||[];o.dt=ex.dt||[]}
    o.cat=g(c.g)||ex.cat||"";o.vendor=g(c.v)||ex.vendor||"";o.sku=g(c.s)||ex.sku||"";
    if(o.vendor)addVendor(o.vendor);book[k]=o;gl.push([k,g(c.gp),g(c.df)]);
  });
  gl.forEach(([k,gn,d])=>{if(!gn)return;if(!setGroup(k,gn)){skip.push(book[k].n+" (group name is also an ingredient)");return}if(/^(y|yes|1|true|x|default|★)$/i.test(d)&&book[k].gp)groups[book[k].gp].def=k});
  saveBook();saveVendors();renderPB();
  $("#im").innerHTML=`<div class="note">Imported ${add} new and updated ${upd}.${skip.length?` Skipped ${skip.length}: ${esc(skip.join(", "))}.`:""}</div>`;
}
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="pi")$("#pf").click();
  else if(b.id==="ia")doImport();
  else if(b.id==="ic"){$("#im").innerHTML="";imp=null}
});
document.addEventListener("change",async e=>{
  const t=e.target;if(t.id!=="pf"||!t.files[0])return;
  const f=t.files[0];$("#im").innerHTML=`<div class="note">Reading…</div>`;
  try{imp=analyze(await readFile(f));imp.name=f.name;showImp()}
  catch(x){$("#im").innerHTML=`<div class="warn">Couldn’t read that file.</div>`}
  t.value="";
});
function applyBook(r){r.items.forEach(it=>{if(it.t==="r")return;const b=eff(it.n);if(b){it.price=b.price;it.pq=b.pq;it.pu=b.pu}})}
function showView(v){ddClose();
  if(v===true)v="pb";pv=v||false;
  $("#pb").hidden=v!=="pb";$("#vd").hidden=v!=="vd";$("#mn").hidden=v!=="mn";$("#us").hidden=v!=="us";$("#iv").hidden=v!=="iv";$("#im").hidden=v!=="im";$("#dt").hidden=v!=="dt";$("#hs").hidden=v!=="hs";$("#ed").hidden=!!v;
  const on={pb:"pl",vd:"vl",mn:"ml",dt:"dl",us:"ul",iv:"il",hs:"hl"}[v]||"rl";
  ["rl","pl","vl","ml","il","hl","dl","ul"].forEach(i=>$("#"+i).classList.toggle("on",i===on));
  document.body.classList.toggle("alt",!!v);document.body.classList.toggle("wide",v==="pb");
  const cv=document.querySelector(".conv");if(cv)cv.hidden=!(!v||v==="mn");   // the unit converter belongs to recipes and the menu
  if(v)window.scrollTo({top:0});
  if(v==="pb")renderPB();if(v==="vd")renderVD();if(v==="mn")renderMN();if(v==="us")renderUS();if(v==="dt")renderDT();if(v==="iv"&&window.renderIV)renderIV();if(v==="im"&&window.renderIM)renderIM();if(v==="hs"&&window.renderHS)renderHS();
}
function gmHtml(){
  const ids=Object.keys(groups).sort((a,b)=>groups[a].n.localeCompare(groups[b].n));
  if(!ids.length)return`<div class="note" style="margin:0 0 8px">Type the same Group name on similar ingredients to group them. The ★ marks the one used for costing.</div>`;
  const rows=ids.map(id=>{
    const g=groups[id],mem=Object.entries(book).filter(([k,b])=>b.gp===id).sort((a,b)=>String(a[1].n).localeCompare(b[1].n));
    return `<div class="gm"><input data-gn="${esc(id)}" value="${esc(g.n)}" aria-label="Group name"><label>Costed with<select data-gd="${esc(id)}">${mem.map(([k,b])=>`<option value="${esc(k)}"${g.def===k?" selected":""}>${esc(b.n)}${b.vendor?" · "+esc(b.vendor):""}</option>`).join("")}</select></label><span class="badge">${mem.length} item${mem.length===1?"":"s"}</span><button data-guse="${esc(id)}" title="Replace the member names in recipes and menu items by the group name, so they follow the default">Use in recipes and menus</button><button class="del" data-gdel="${esc(id)}" title="Remove the group (the ingredients stay)">×</button></div>`;
  }).join("");
  return `<details id="gm"${gmOpen?" open":""}><summary>Groups (${ids.length})</summary>${rows}<div class="note" style="margin:6px 0 0">A recipe line that names the group is costed with the “Costed with” ingredient. A line that names a single ingredient keeps that ingredient.</div></details>`;
}
