/* ---------- import / export of ingredients, recipes and menu items ---------- */
const DSET={
  ing:{t:"Ingredients and prices",f:"foodcost-ingredients",num:[1,2],
    h:["Name","Price","Pack size","Unit","Category","Vendor","SKU","Group","Default"],
    ex:[["Flour",2.4,1,"kg","Dry goods","Metro","FL100","Plain flour","yes"],["Flour (bulk)",18,10,"kg","Dry goods","Aldi","","Plain flour",""],["Milk",1.1,1,"l","Dairy","Aldi","","",""],["Eggs",3,12,"each","Dairy","Aldi","","",""]],
    info:["One row per ingredient. An ingredient that already exists (same name) is updated.","Name, Price, Pack size and Unit are required. Price is what you pay for one pack.","Unit is one of: g, kg, oz, lb, ml, l, tsp, tbsp, fl oz, cup, pt, qt, gal, each.","Category, Vendor and SKU are optional. New vendors are added to the Vendors tab.","Group is optional. Ingredients with the same Group name belong together (for example two brands of flour). Put yes in Default on the one that recipes should be costed with.","Delete the example rows before you import."],
    d:"Name, price per pack, pack size, unit, category, vendor and SKU. This is the price list every recipe uses."},
  rec:{t:"Recipes",f:"foodcost-recipes",num:[1,3],
    h:["Recipe","Servings","Ingredient","Amount","Unit"],
    ex:[["Pancakes",4,"Flour",200,"g"],["Pancakes",4,"Milk",300,"ml"],["Pancakes",4,"Eggs",2,"each"]],
    info:["One row per ingredient line. Repeat the recipe name on every line, or leave it empty to continue the recipe above.","Recipe, Ingredient, Amount and Unit are required for a line. Servings is optional (default 4).","Unit is one of: g, kg, oz, lb, ml, l, tsp, tbsp, fl oz, cup, pt, qt, gal, each.","Prices are not part of this file. They come from the price list by ingredient name, so import ingredients first.","A recipe with the same name is replaced.","Delete the example rows before you import."],
    d:"One row per ingredient line: recipe, servings, ingredient, amount and unit. Prices come from the price list."},
  men:{t:"Menu items",f:"foodcost-menu",num:[2,3,4,5,8],
    h:["Menu item","Category","Net price","Gross price","VAT %","Target food cost %","Type","Component","Amount","Unit"],
    ex:[["Pancake plate","Desserts",8,"",6,30,"Recipe","Pancakes",1,""],["Pancake plate","Desserts",8,"",6,30,"Ingredient","Eggs",1,"each"]],
    info:["One row per component of a dish. Repeat the menu item and its details on every row, or leave them empty to continue the item above.","Menu item, Type, Component and Amount are required for a component. Type is Ingredient or Recipe.","Give either Net price (excluding VAT) or Gross price (including VAT). If both are given, Net price is used.","VAT % and Target food cost % are optional; when empty, the defaults from the Menu tab apply.","For a Recipe component, Amount is the number of servings used and Unit stays empty. Import recipes first.","A menu item with the same name is replaced.","Delete the example rows before you import."],
    d:"One row per component: menu item, category, prices, VAT, target food cost, then ingredient or recipe components."}
};
function nUnit(v){const x=String(v).trim().toLowerCase().replace(/\.$/,"");return U[x]?x:ALIAS[x]||(x==="floz"?"fl oz":"")}
function cols(rows,spec){
  const ks=Object.keys(rows[0]||{}),low=ks.map(k=>String(k).trim().toLowerCase().replace(/\s+/g," ")),c={};
  for(const [f,names] of Object.entries(spec)){const i=low.findIndex(h=>names.includes(h));if(i>=0)c[f]=ks[i]}
  return c;
}
const sepNow=()=>{try{return localStorage.getItem("fc:sep")==="semi"?"semi":"comma"}catch(e){return"comma"}};
function dRows(k){
  if(k==="ing")return Object.values(book).sort((a,b)=>String(a.n).localeCompare(String(b.n))).map(b=>[b.n,b.price,b.pq,b.pu,b.cat||"",b.vendor||"",b.sku||"",b.gp&&groups[b.gp]?groups[b.gp].n:"",b.gp&&groups[b.gp]&&groups[b.gp].def===key(b.n)?"yes":""]);
  if(k==="rec"){
    const out=[];
    recipes.filter(r=>String(r.name||"").trim()).sort((a,b)=>a.name.localeCompare(b.name)).forEach(r=>{
      const its=r.items.filter(i=>String(i.n||"").trim());
      if(!its.length)out.push([r.name,r.servings,"","",""]);
      its.forEach(i=>out.push([r.name,r.servings,i.n,i.q,i.u]));
    });
    return out;
  }
  const out=[];
  Object.values(menu).filter(m=>String(m.name||"").trim()).sort((a,b)=>a.name.localeCompare(b.name)).forEach(m=>{
    const head=[m.name,m.cat||"",m.price||"",m.gross||"",m.vat||"",m.tg||""];
    const its=m.items.filter(c=>c.t==="r"?c.rid:String(c.n||"").trim());
    if(!its.length)out.push([...head,"","","",""]);
    its.forEach(c=>{
      if(c.t==="r"){const r=recipes.find(x=>x.id===c.rid);out.push([...head,"Recipe",r?r.name:"",c.q,""])}
      else out.push([...head,"Ingredient",c.n,c.q,c.u]);
    });
  });
  return out;
}
function dCell(v,isNum,semi){
  if(v===""||v==null)return "";
  if(isNum&&/^-?\d+([.,]\d+)?$/.test(String(v).trim())){const n=num(v);return n}
  return v;
}
function dSheet(k,rows,csvSemi){
  const d=DSET[k];
  const aoa=[d.h,...rows.map(r=>r.map((v,i)=>dCell(v,d.num.includes(i))))];
  const ws=XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"]=d.h.map((h,i)=>({wch:Math.max(h.length+2,i===0||/Component|Ingredient/.test(h)?24:12)}));
  return ws;
}
function dDownload(blob,name){
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);
}
async function dFile(k,mode,fmt){
  await loadLib();
  const d=DSET[k],tpl=mode==="tpl",rows=tpl?d.ex:dRows(k),ws=dSheet(k,rows),semi=sepNow()==="semi",stamp=new Date().toISOString().slice(0,10);
  const name=d.f+(tpl?"-template":"-"+stamp)+"."+fmt;
  if(fmt==="xlsx"){
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Data");
    if(tpl){
      const ins=XLSX.utils.aoa_to_sheet([["How to fill in this file"],[""],...d.info.map(x=>[x])]);ins["!cols"]=[{wch:120}];
      XLSX.utils.book_append_sheet(wb,ins,"Instructions");
    }
    dDownload(new Blob([XLSX.write(wb,{bookType:"xlsx",type:"array"})],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),name);
  }else{
    let csv=XLSX.utils.sheet_to_csv(ws,{FS:semi?";":",",RS:"\r\n"});
    if(semi){ // Excel with a comma decimal separator (for example in Belgium) expects 2,4 and a semicolon between fields
      csv=csv.split("\r\n").map((ln,i)=>i?ln.replace(/(^|;)(-?\d+)\.(\d+)(?=;|$)/g,"$1$2,$3"):ln).join("\r\n");
    }
    dDownload(new Blob(["﻿"+csv],{type:"text/csv;charset=utf-8"}),name);
  }
  return {name,count:tpl?0:rows.length};
}
function renderDT(){
  const semi=sepNow()==="semi";
  $("#dt").innerHTML=`<h2 style="font-size:16px;margin-bottom:4px">Import and export</h2>
<div class="note" style="margin:0 0 10px">Download a template to see the exact layout, fill it in with Excel, and import it. Exports use the same layout, so an exported file can be edited and imported again. Imports show a preview first, and nothing is changed until you confirm.</div>
<div class="row"><label>CSV format<select id="dsep"><option value="comma"${semi?"":" selected"}>Comma separated (1,234.50)</option><option value="semi"${semi?" selected":""}>Semicolon separated (1.234,50) for Excel in Europe</option></select></label></div>
${Object.entries(DSET).map(([k,d])=>`<div class="dset" id="ds-${k}"><h3>${d.t}</h3><div class="note" style="margin:0">${d.d}</div>
<div class="row"><button data-dx="tpl" data-ds="${k}" data-fmt="xlsx">Template (.xlsx)</button><button data-dx="tpl" data-ds="${k}" data-fmt="csv">Template (.csv)</button><button data-dx="exp" data-ds="${k}" data-fmt="xlsx">Export (.xlsx)</button><button data-dx="exp" data-ds="${k}" data-fmt="csv">Export (.csv)</button><button class="pri imp" data-dimp="${k}">Import file…</button></div>
<div id="dm-${k}"></div>
<details style="margin-top:8px"><summary class="badge" style="cursor:pointer">How to fill in the file</summary><ul>${d.info.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></details></div>`).join("")}
<input type="file" id="df" accept=".xlsx,.xls,.csv" hidden>`;
}
function dmsg(k,html,warn){const el=$("#dm-"+k);if(el)el.innerHTML=html?`<div class="${warn?"warn":"note"}" style="margin-top:8px">${html}</div>`:""}
const dList=(a,n=8)=>a.slice(0,n).map(esc).join("; ")+(a.length>n?"; and "+(a.length-n)+" more":"");
function parseRec(rows){
  if(!rows.length)return{err:"No rows found in the first sheet."};
  const c=cols(rows,{r:["recipe","recipe name","name","dish"],s:["servings","makes","serves","portions","yield"],i:["ingredient","item","product"],q:["amount","quantity","qty"],u:["unit"]});
  const need=[["r","Recipe"],["i","Ingredient"],["q","Amount"],["u","Unit"]].filter(([f])=>!c[f]).map(x=>x[1]);
  if(need.length)return{err:"Couldn’t find column(s): "+need.join(", ")+". Columns in the file: "+Object.keys(rows[0]).join(", ")+". Download the template to see the layout."};
  const map=new Map(),warn=[],miss=new Set();let last="",lines=0;
  rows.forEach((r,ix)=>{
    let n=String(r[c.r]).trim();if(!n)n=last;else last=n;
    const ing=String(r[c.i]).trim();
    if(!n&&!ing)return;
    if(!n){warn.push("row "+(ix+2)+" has no recipe name");return}
    const k=key(n);let o=map.get(k);if(!o){o={name:n,servings:"",items:[]};map.set(k,o)}
    if(c.s&&!o.servings&&num(r[c.s])>0)o.servings=String(num(r[c.s]));
    if(!ing)return;
    const q=num(r[c.q]),u=nUnit(r[c.u]);
    if(!(q>0)){warn.push(n+" · "+ing+": amount is missing");return}
    if(!u){warn.push(n+" · "+ing+": unit “"+r[c.u]+"” isn’t recognised");return}
    o.items.push({n:ing,q:String(q),u});lines++;
    if(!eff(ing))miss.add(ing);
  });
  const list=[...map.values()];list.forEach(o=>{if(!o.servings)o.servings="4"});
  return{list,warn,lines,miss:[...miss]};
}
function parseMen(rows){
  if(!rows.length)return{err:"No rows found in the first sheet."};
  const c=cols(rows,{m:["menu item","menu item name","dish","name","item"],g:["category","dish category"],n:["net price","net price (excl. vat)","net","price"],gr:["gross price","gross price (incl. vat)","price incl. vat","gross"],v:["vat %","vat","vat%"],t:["target food cost %","target food cost","target %","target","food cost %"],y:["type","component type"],k:["component","ingredient or recipe","ingredient/recipe"],q:["amount","quantity","qty"],u:["unit"]});
  const need=[["m","Menu item"],["k","Component"],["q","Amount"]].filter(([f])=>!c[f]).map(x=>x[1]);
  if(need.length)return{err:"Couldn’t find column(s): "+need.join(", ")+". Columns in the file: "+Object.keys(rows[0]).join(", ")+". Download the template to see the layout."};
  const map=new Map(),warn=[],miss=new Set();let last="",lines=0;
  const pc=x=>{const n=pn(x);return n>0?String(n):""};
  rows.forEach((r,ix)=>{
    let n=String(r[c.m]).trim();if(!n)n=last;else last=n;
    const comp=String(r[c.k]).trim();
    if(!n&&!comp)return;
    if(!n){warn.push("row "+(ix+2)+" has no menu item name");return}
    const k=key(n);let o=map.get(k);if(!o){o={name:n,cat:"",net:"",gross:"",vat:"",tg:"",items:[]};map.set(k,o)}
    if(c.g&&!o.cat)o.cat=String(r[c.g]).trim();
    if(c.n&&!o.net)o.net=pc(r[c.n]);
    if(c.gr&&!o.gross)o.gross=pc(r[c.gr]);
    if(c.v&&!o.vat&&String(r[c.v]).trim()!=="")o.vat=String(pn(r[c.v]));
    if(c.t&&!o.tg)o.tg=pc(r[c.t]);
    if(!comp)return;
    const q=num(r[c.q]);if(!(q>0)){warn.push(n+" · "+comp+": amount is missing");return}
    let ty=c.y?String(r[c.y]).trim().toLowerCase():"";
    const rec=recipes.find(x=>key(x.name)===key(comp));
    if(!ty)ty=rec&&!eff(comp)?"recipe":"ingredient";
    if(/^r/.test(ty)){
      if(!rec){miss.add(comp);warn.push(n+" · "+comp+": no recipe with that name (import recipes first)");return}
      o.items.push({t:"r",n:"",rid:rec.id,q:String(q),u:"g"});lines++;
    }else{
      const u=nUnit(c.u?r[c.u]:"");
      if(!u){warn.push(n+" · "+comp+": unit “"+(c.u?r[c.u]:"")+"” isn’t recognised");return}
      o.items.push({t:"i",n:comp,rid:"",q:String(q),u});lines++;
      if(!eff(comp))miss.add(comp);
    }
  });
  return{list:[...map.values()],warn,lines,miss:[...miss]};
}
let dpend=null,dkind=null;
function dPreview(k,res,name){
  if(res.err){dpend=null;dmsg(k,esc(res.err),1);return}
  const ex=k==="rec"?n=>recipes.some(r=>key(r.name)===key(n)):n=>Object.values(menu).some(m=>key(m.name)===key(n));
  const rep=res.list.filter(o=>ex(o.name)).length,add=res.list.length-rep,what=k==="rec"?"recipe":"menu item";
  dpend={k,res};
  dmsg(k,`<b>${esc(name)}</b>: ${res.list.length} ${what}${res.list.length===1?"":"s"}, ${res.lines} line${res.lines===1?"":"s"}. New: ${add}. Same name as an existing ${what}, will be replaced: ${rep}.`
   +(res.miss.length?`<br>${k==="rec"?"Not in the price list yet (these have no cost until you add a price)":"Not found"}: ${dList(res.miss)}.`:"")
   +(res.warn.length?`<br><b>${res.warn.length} line${res.warn.length===1?"":"s"} will be skipped:</b> ${dList(res.warn)}.`:"")
   +`<div class="row imp" style="margin-top:8px"><button class="pri" data-dok="${k}"${res.list.length?"":" disabled"}>Import</button><button data-dno="${k}">Cancel</button></div>`);
}
async function dSaveRec(r){
  r.updated=Date.now();
  if(coll)await coll.doc(r.id).set(JSON.parse(JSON.stringify(r)));
  else localStorage.setItem("rc:recipes",JSON.stringify(recipes.filter(x=>x.updated)));
}
async function dApply(k){
  const {res}=dpend;let add=0,rep=0;
  if(k==="rec"){
    recipes=recipes.filter(r=>r.updated||String(r.name||"").trim());   // drop the empty placeholder recipe
    const touched=[];
    res.list.forEach(o=>{
      let r=recipes.find(x=>key(x.name)===key(o.name));
      if(r){rep++;r.name=o.name;r.servings=o.servings;r.items=o.items.map(i=>({...i,price:"",pq:"",pu:"kg"}))}
      else{add++;r={id:uid(),name:o.name,servings:o.servings,items:o.items.map(i=>({...i,price:"",pq:"",pu:"kg"})),updated:Date.now()};recipes.unshift(r)}
      if(!r.items.length)r.items.push({n:"",q:"",u:"g",price:"",pq:"",pu:"kg"});
      applyBook(r);touched.push(r);
    });
    if(cur&&!recipes.includes(cur)){cur=null;renderEd()}
    for(const r of touched)await dSaveRec(r);
    renderList();status(coll?"Saved to the server":"Saved on this device");
  }else{
    res.list.forEach(o=>{
      let m=Object.values(menu).find(x=>key(x.name)===key(o.name));
      if(m)rep++;else{m={id:uid()};menu[m.id]=m;add++}
      Object.assign(m,{name:o.name,cat:o.cat,vat:o.vat,tg:o.tg,price:o.net,gross:o.net?"":o.gross,items:o.items.length?o.items:[{t:"i",n:"",rid:"",q:"",u:"g"}],updated:Date.now()});
      m.basis="";syncPx(m,o.net?"n":"g");
    });
    saveMenu();
  }
  dpend=null;
  dmsg(k,`Imported ${add} new and replaced ${rep}.`);
}
document.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="dl"){if(pv!=="dt")showView("dt");return}
  if(b.dataset.dx){
    const k=b.dataset.ds;
    try{const r=await dFile(k,b.dataset.dx,b.dataset.fmt);dmsg(k,b.dataset.dx==="tpl"?`Downloaded ${esc(r.name)}.`:`Exported ${r.count} row${r.count===1?"":"s"} to ${esc(r.name)}.`)}
    catch(x){dmsg(k,"Couldn’t create the file.",1)}
  }else if(b.dataset.dimp){
    const k=b.dataset.dimp;
    if(k==="ing"){showView("pb");$("#pf").click();return}
    dkind=k;$("#df").click();
  }else if(b.dataset.dok){try{await dApply(b.dataset.dok)}catch(x){dmsg(b.dataset.dok,"Couldn’t save the import: "+esc(x.message||x),1)}}
  else if(b.dataset.dno){dpend=null;dmsg(b.dataset.dno,"")}
});
document.addEventListener("change",async e=>{
  const t=e.target;
  if(t.id==="dsep"){try{localStorage.setItem("fc:sep",t.value)}catch(x){}return}
  if(t.id!=="df"||!t.files[0])return;
  const f=t.files[0],k=dkind;dmsg(k,"Reading…");
  try{const rows=await readFile(f);dPreview(k,k==="rec"?parseRec(rows):parseMen(rows),f.name)}
  catch(x){dmsg(k,"Couldn’t read that file.",1)}
  t.value="";
});

