/* Actions on the selected ingredients. Add an entry here to add an action to the bar:
   {id, label, danger?, confirm?(n) -> text for a second click, run(keys) -> void} */
const PACTIONS=[
  {id:"del",label:"Delete",danger:true,confirm:n=>"Sure? Delete "+n,run(keys){keys.forEach(k=>{delete book[k]});saveBook()}}
];
let pbArm=null;
/* Bulk edit of the selected ingredients: one action = one save = one History entry */
const PBF={f:"vendor",v:""};
const BULK=[["vendor","Set vendor"],["cat","Set category"],["gp","Set group"],["pu","Set pack unit (price stays the same)"],["noprice","Mark as having no price"]];
function bulkInput(){
  if(PBF.f==="noprice")return"";
  if(PBF.f==="pu")return`<select id="pbv" aria-label="New pack unit">${opts(PBF.v||"kg")}</select>`;
  const list=PBF.f==="vendor"?"vk":PBF.f==="gp"?"gk":"pbcl",cats=[...new Set(Object.values(book).map(b=>String(b.cat||"").trim()).filter(Boolean))].sort();
  return`<input id="pbv" aria-label="New value" list="${list}" value="${esc(PBF.v)}" placeholder="${PBF.f==="gp"?"Group name (empty removes the group)":"Value (empty clears it)"}" style="min-width:170px">`+(PBF.f==="cat"?`<datalist id="pbcl">${cats.map(c=>`<option value="${esc(c)}">`).join("")}</datalist>`:"");
}
function bulkApply(){
  const keys=[...PSEL].filter(k=>book[k]),n=keys.length,v=String(PBF.v||"").trim(),pe=$("#pe");
  if(!n)return;
  let msg="";
  if(PBF.f==="vendor"){keys.forEach(k=>{book[k].vendor=v});if(v&&addVendor(v))saveVendors();msg=v?`Vendor “${v}” set on ${n} ingredient${n===1?"":"s"}.`:`Vendor cleared on ${n} ingredient${n===1?"":"s"}.`}
  else if(PBF.f==="cat"){keys.forEach(k=>{book[k].cat=v});msg=v?`Category “${v}” set on ${n} ingredient${n===1?"":"s"}.`:`Category cleared on ${n} ingredient${n===1?"":"s"}.`}
  else if(PBF.f==="gp"){
    if(v&&book[key(v)]){pe.textContent="“"+v+"” is already an ingredient name, so it can’t be a group name.";pe.className="warn";return}
    keys.forEach(k=>{setGroup(k,v)});msg=v?`${n} ingredient${n===1?"":"s"} put in the group “${v}”.`:`${n} ingredient${n===1?"":"s"} taken out of their groups.`;
  }
  else if(PBF.f==="pu"){const u=PBF.v||"kg";keys.forEach(k=>{book[k].pu=u});msg=`Pack unit set to ${u} on ${n} ingredient${n===1?"":"s"}. Check the prices.`}
  else if(PBF.f==="noprice"){keys.forEach(k=>{book[k].price="";book[k].pq=""});msg=`${n} ingredient${n===1?"":"s"} marked as having no price.`}
  saveBook();renderPB();
  const e=$("#pe");if(e){e.textContent=msg;e.className="note"}
}
function selBar(){
  const n=PSEL.size;
  return `<b>${n} selected</b>`+PACTIONS.map(a=>`<button data-pact="${a.id}"${a.danger?' class="del"':""}>${pbArm===a.id?esc(a.confirm(n)):esc(a.label)}</button>`).join("")+`<span class="pbk"><select id="pbf" aria-label="What to change on the selected ingredients">${BULK.map(([id,l])=>`<option value="${id}"${PBF.f===id?" selected":""}>${esc(l)}</option>`).join("")}</select>${bulkInput()}<button data-pact="_apply" class="pri">Apply to ${n}</button></span><button data-pact="_clear">Clear selection</button>`;
}
function pbSelUpdate(){
  pbArm=null;
  const bar=$("#selbar");if(bar){bar.hidden=!PSEL.size;bar.innerHTML=selBar()}
  const es=pbList(),sa=$("#psall");if(sa){sa.checked=!!es.length&&PSEL.size===es.length;sa.indeterminate=!!PSEL.size&&!sa.checked}
}
document.addEventListener("input",e=>{if(e.target.id==="pbv")PBF.v=e.target.value});
document.addEventListener("change",e=>{
  const t=e.target;
  if(t.id==="pbf"){PBF.f=t.value;PBF.v="";const bar=$("#selbar");if(bar){bar.innerHTML=selBar();const f=$("#pbf");if(f)f.focus()}return}
  if(t.id==="pbv"){PBF.v=t.value;return}
  if(t.id==="psall"){const es=pbList();PSEL.clear();if(t.checked)es.forEach(x=>PSEL.add(x[0]));document.querySelectorAll("#pb [data-psel]").forEach(c=>{c.checked=PSEL.has(c.dataset.psel)});pbSelUpdate();return}
  if(t.dataset&&t.dataset.psel!=null){t.checked?PSEL.add(t.dataset.psel):PSEL.delete(t.dataset.psel);pbSelUpdate()}
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button[data-pact]");if(!b)return;
  const id=b.dataset.pact;
  if(id==="_clear"){PSEL.clear();renderPB();return}
  if(id==="_apply"){bulkApply();return}
  const a=PACTIONS.find(x=>x.id===id);if(!a||!PSEL.size)return;
  if(a.confirm&&pbArm!==id){pbArm=id;$("#selbar").innerHTML=selBar();return}
  const keys=[...PSEL];PSEL.clear();pbArm=null;a.run(keys);renderPB();
});
/* the "Add or import" form: open on a desktop, closed on a phone once the price list has ingredients (a person's own choice is kept) */
let PBA=null;
const pbaOpen=()=>PBA!==null?PBA:!(window.matchMedia&&window.matchMedia("(max-width:640px)").matches&&Object.keys(book).length>0);
document.addEventListener("click",e=>{const s=e.target.closest&&e.target.closest(".pbadd>summary");if(s)PBA=!s.parentNode.open});   // state before the click toggles it
function renderPB(){
  const es=pbList();
  for(const k of [...PSEL])if(!es.some(e=>e[0]===k))PSEL.delete(k);
  const rows=es.map(([k,b],i)=>grp(es,i)+`<tr${noPrice(b)?` class="nop"`:""}><td class="sel"><input type="checkbox" data-psel="${esc(k)}" aria-label="Select ${esc(b.n)}"${PSEL.has(k)?" checked":""}></td><td class="nm"><input aria-label="Ingredient name: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="n" value="${esc(b.n)}"></td><td><div class="pr"><input aria-label="Price: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="price" inputmode="decimal" value="${esc(b.price)}"> per <input aria-label="Pack size: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="pq" inputmode="decimal" value="${esc(b.pq)}" style="width:58px"><select aria-label="Pack unit: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="pu">${opts(b.pu||"kg")}</select></div></td><td class="pbo"><input aria-label="Category: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="cat" value="${esc(b.cat)}"></td><td class="pbo"><input aria-label="Vendor: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="vendor" list="vk" value="${esc(b.vendor)}"></td><td class="pbo"><input aria-label="SKU: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="sku" value="${esc(b.sku)}"></td><td class="pbo"><div class="gc"><input aria-label="Group: ${esc(b.n)}" data-pk="${esc(k)}" data-pf="gp" list="gk" placeholder="No group" value="${esc(b.gp&&groups[b.gp]?groups[b.gp].n:"")}">${b.gp&&groups[b.gp]?`<button class="star${groups[b.gp].def===k?" on":""}" data-pdef="${esc(k)}" title="${groups[b.gp].def===k?"This item is used to cost the group":"Use this item to cost the group"}" aria-pressed="${groups[b.gp].def===k}">★</button>`:""}</div></td><td class="pbo">${alBtn(k,b)}</td><td class="pbo${nuHas(b)?"":" non"}">${nuHas(b)?`<button data-nk="${esc(k)}" class="nbtn has" title="Nutrition values are set. Edit them" aria-label="Nutrition of ${esc(b.n)}: set, edit">✓</button>`:`<button data-nk="${esc(k)}" class="nbtn lnk" title="Add nutrition values for ${esc(b.n)}">Add nutrition</button>`}</td><td class="pbb"><span class="pbg ${noPrice(b)?"bad":"ok"}">${noPrice(b)?"No price":"Priced"}</span><span class="pbg ${nuHas(b)?"ok":"mute"}">${nuHas(b)?"Nutrition set":"No nutrition"}</span><button class="pbx" data-pbx aria-expanded="false" aria-label="Show details of ${esc(b.n)}">Details</button></td><td><button class="del" data-pdel="${esc(k)}" title="Delete" aria-label="Delete ${esc(b.n)}">×</button></td></tr>`).join("");
  const nsel=PSEL.size,allOn=es.length&&nsel===es.length;
  $("#pb").innerHTML=`<h2 style="font-size:16px;margin-bottom:4px">Price list</h2>
<div class="note" style="margin:0 0 10px">Prices are shared by every recipe. Changes show up when you open a recipe.</div>
<details class="pbadd"${pbaOpen()?" open":""}><summary><h3>Add or import ingredients</h3></summary>
<div class="row"><label>Ingredient<input id="pn"></label><label>Price<input id="pp" class="sm" inputmode="decimal"></label><label>Pack size<input id="pq2" class="sm" inputmode="decimal"></label><label>Unit<select id="pu2">${opts("kg")}</select></label><label>Category<input id="pc2"></label><label>Vendor<input id="pv2" list="vk"></label><label>SKU<input id="ps2" class="sm"></label><label>Group<input id="pg2" list="gk" placeholder="Optional"></label><button id="pa" class="pri">Add</button></div>
<div class="row" style="margin-top:0"><button id="pi">Import from Excel or CSV…</button><input type="file" id="pf" accept=".xlsx,.xls,.csv" hidden></div>
<div id="im"></div></details>
<div id="np"></div>
<div id="ap"></div>
<section class="pblist"><h3>Your ingredients</h3>
${filterBar()}
${gmHtml()}
<div class="warn" id="pe"></div>
<div class="selbar" id="selbar"${nsel?"":" hidden"}>${selBar()}</div>
${es.length?`<div class="scroll"><table class="pbt" style="min-width:980px"><thead><tr><th class="sel"><input type="checkbox" id="psall" aria-label="Select all shown"${allOn?" checked":""}></th><th>Ingredient</th><th>Price</th><th>Category</th><th>Vendor</th><th>SKU</th><th>Group</th><th>Allergens</th><th>Nutrition</th><th class="pbb"><span class="sr">Status</span></th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`:`<div class="note">Nothing to show. Add a price above, import a file, or clear the filters.</div>`}</section>`;
  const sa=$("#psall");if(sa)sa.indeterminate=!!nsel&&!allOn;
  if(window.renderNP)renderNP();
  if(window.renderAP)renderAP();
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-pbx]");if(!b)return;
  const tr=b.closest("tr"),on=tr.classList.toggle("open");b.setAttribute("aria-expanded",on);b.textContent=on?"Hide details":"Details";
});
document.addEventListener("input",e=>{
  const t=e.target,k=t.dataset.pk,f=t.dataset.pf;
  if(!k||!book[k]||f==="n"||f==="gp")return;
  book[k][f]=t.value;saveBook();
  if(f==="price"||f==="pq"){const tr=t.closest("tr");if(tr){const np=noPrice(book[k]);tr.classList.toggle("nop",np);const g=tr.querySelector(".pbg");if(g){g.className="pbg "+(np?"bad":"ok");g.textContent=np?"No price":"Priced"}}}
});
document.addEventListener("change",e=>{
  const t=e.target,k=t.dataset.pk;
  if(!k||!book[k])return;
  if(t.dataset.pf==="gp"){
    if(!setGroup(k,t.value)){$("#pe").textContent="“"+t.value.trim()+"” is already an ingredient name, so it can’t be a group name.";t.value=book[k].gp&&groups[book[k].gp]?groups[book[k].gp].n:"";return}
    saveBook();renderPB();return;
  }
  if(t.dataset.pf!=="n")return;
  const nk=key(t.value),n=t.value.trim();
  if(!nk||(nk!==k&&(book[nk]||gidx[nk]))){t.value=book[k].n;return}
  const b=book[k];b.n=n;
  if(nk!==k&&window.invRename)invRename(k,nk);
  if(nk!==k){if(b.gp&&groups[b.gp]&&groups[b.gp].def===k)groups[b.gp].def=nk;delete book[k];book[nk]=b;if(PSEL.delete(k))PSEL.add(nk);t.closest("tr").querySelectorAll("[data-pk]").forEach(el=>{el.dataset.pk=nk});t.closest("tr").querySelector("[data-pdel]").dataset.pdel=nk}
  saveBook();
});
async function useGroup(id,btn){
  const g=groups[id];if(!g)return;let n=0;
  const mine=name=>{const k=key(name);return book[k]&&book[k].gp===id};
  const touched=[];
  recipes.forEach(r=>{let ch=false;r.items.forEach(it=>{if(it.t!=="r"&&it.n&&mine(it.n)){it.n=g.n;ch=true;n++}});if(ch)touched.push(r)});
  let mch=false;Object.values(menu).forEach(m=>m.items.forEach(c=>{if(c.t!=="r"&&c.n&&mine(c.n)){c.n=g.n;mch=true;n++}}));
  try{for(const r of touched){applyBook(r);await dSaveRec(r)}if(mch)saveMenu()}catch(e){$("#pe").textContent="Couldn’t save the changes.";return}
  if(cur&&touched.includes(cur)){renderEd()}
  $("#pe").textContent=n?`${n} line${n===1?"":"s"} now follow the group “${g.n}”.`:"No recipe or menu lines use these ingredients yet.";
  $("#pe").className=n?"note":"warn";
}
document.addEventListener("toggle",e=>{if(e.target.id==="gm")gmOpen=e.target.open},true);
document.addEventListener("change",e=>{
  const t=e.target;
  if(t.dataset.gn){
    const id=t.dataset.gn,g=groups[id],n=t.value.trim(),nk=key(n);
    if(!g)return;
    if(!nk||book[nk]||(gidx[nk]&&gidx[nk]!==id)){t.value=g.n;return}
    g.n=n;saveBook();renderPB();
  }else if(t.dataset.gd){const g=groups[t.dataset.gd];if(g&&book[t.value]){g.def=t.value;saveBook();renderPB()}}
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="pl"){
    if(pv!=="pb")showView("pb");
    return;
  }
  if(b.id==="pa"){
    const n=$("#pn").value.trim(),k=key(n),p=$("#pp").value,q=$("#pq2").value;
    if(!k||!num(p)||!num(q)){$("#pe").textContent="Enter a name, a price and a pack size.";return}
    if(gidx[k]){$("#pe").textContent="“"+n+"” is already a group name.";return}
    const v=$("#pv2").value.trim();if(v&&addVendor(v))saveVendors();book[k]={n,price:p,pq:q,pu:$("#pu2").value,cat:$("#pc2").value.trim(),vendor:v,sku:$("#ps2").value.trim(),...(book[k]&&book[k].nu?{nu:book[k].nu}:{}),...(book[k]&&book[k].al?{al:book[k].al,am:book[k].am||[],dt:book[k].dt||[]}:{})};if(!setGroup(k,$("#pg2").value)){delete book[k];$("#pe").textContent="That group name is also an ingredient name.";return}saveBook();renderPB();
    return;
  }
  if(b.dataset.pdef){
    const x=book[b.dataset.pdef];if(x&&x.gp&&groups[x.gp]){groups[x.gp].def=b.dataset.pdef;saveBook();renderPB()}
    return;
  }
  if(b.dataset.gdel){
    const id=b.dataset.gdel;
    if(pArm!=="g"+id){pArm="g"+id;b.textContent="Sure?";return}
    Object.values(book).forEach(x=>{if(x.gp===id)delete x.gp});delete groups[id];pArm=null;saveBook();renderPB();return;
  }
  if(b.dataset.guse){useGroup(b.dataset.guse,b);return}
  if(b.dataset.pdel!=null){
    const k=b.dataset.pdel;
    if(pArm!==k){pArm=k;b.textContent="Sure?";return}
    delete book[k];PSEL.delete(k);pArm=null;saveBook();renderPB();
  }
});
document.addEventListener("change",e=>{
  const t=e.target;if(!cur||t.dataset.k!=="n")return;
  const it=cur.items[+t.dataset.i];if(it.t==="r")return;const k=key(it.n);if(!k)return;
  const b=eff(it.n),tr=t.closest("tr");
  if(b&&(!num(it.price)||isGrp(it.n))){
    it.price=b.price;it.pq=b.pq;it.pu=b.pu;
    ["price","pq","pu"].forEach(f=>{tr.querySelector(`[data-k="${f}"]`).value=it[f]});
    calc();queueSave();
  }else if(!b&&!isGrp(it.n)&&(num(it.price)||num(it.pq))){
    book[k]={n:it.n.trim(),price:it.price,pq:it.pq,pu:it.pu};saveBook();
  }
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="new"){const r=blank();recipes.unshift(r);setCur(r);if(pv)showView(false);return}
  if(b.dataset.id){setCur(recipes.find(r=>r.id===b.dataset.id));return}
  if(!cur)return;
  if(b.id==="ai"){cur.items.push({n:"",q:"",u:"g",price:"",pq:"",pu:"kg"});renderEd();queueSave()}
  else if(b.id==="as"){cur.items.push({t:"r",rid:"",n:"",q:"1",u:"each"});renderEd();queueSave()}
  else if(b.dataset.del!=null){cur.items.splice(+b.dataset.del,1);if(!cur.items.length)cur.items.push({n:"",q:"",u:"g",price:"",pq:"",pu:"kg"});renderEd();queueSave()}
  else if(b.id==="dr"){
    if(delArm!==cur.id){delArm=cur.id;b.textContent="Tap again to confirm";return}
    const r=cur;recipes=recipes.filter(x=>x!==r);remove(r);
    cur=null;target="";delArm=null;renderList();renderEd();
  }
});


