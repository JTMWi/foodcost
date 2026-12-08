/* ui */
function recInfo(r){
  const n=(r.items||[]).filter(i=>String(i.n||"").trim()).length,sv=num(r.servings);
  let t=(sv?fmt(sv)+" serving"+(sv===1?"":"s")+" · ":"")+n+" ingredient"+(n===1?"":"s");
  const tot=COST.recipeTotals(PB(),r,FB).total;
  const cs=tot&&sv?`<span class="cost">${money(tot/sv)} per serving</span>`:"";
  return `<span>${t}</span>${cs}`;
}
function renderList(){
  const q=key($("#rq")?$("#rq").value:"");
  const rs=recipes.filter(r=>!q||key(r.name||"Untitled recipe").includes(q));
  $("#list").innerHTML=rs.map(r=>`<button class="rr ${r===cur?"on":""}" data-id="${esc(r.id)}"><b>${esc(r.name||"Untitled recipe")}</b>${recInfo(r)}</button>`).join("")||`<div class="note" style="margin:4px">${recipes.length?"No recipe matches.":"No recipes yet."}</div>`;
}
function pickMsg(){$("#ed").innerHTML=`<div class="pick"><i>🍽</i>Select a recipe to see its ingredients.</div>`}
function subOpts(sel){const me=cur&&cur.id;return `<option value="">Choose a recipe…</option>`+recipes.filter(x=>x.id&&x.id!==me&&String(x.name||"").trim()&&!COST.wouldLoop(PB(),cur,x.id)).sort((a,b)=>String(a.name).localeCompare(String(b.name))).map(x=>`<option value="${esc(x.id)}"${x.id===sel?" selected":""}>${esc(x.name)}</option>`).join("")}
function row(it,i){
  if(it.t==="r")return `<tr class="subr">
<td><select aria-label="Sub-recipe" data-i="${i}" data-k="rid">${subOpts(it.rid)}</select></td>
<td><input aria-label="Servings used" class="q" data-i="${i}" data-k="q" inputmode="decimal" value="${esc(it.q)}"></td>
<td>servings</td><td class="cost"></td><td class="cost"></td>
<td class="out" id="sc${i}"></td><td class="out cost" id="co${i}"></td>
<td><button class="del" data-del="${i}" title="Remove" aria-label="Remove line">×</button></td></tr>`;
  return `<tr>
<td><input aria-label="Ingredient" data-i="${i}" data-k="n" list="ik" value="${esc(it.n)}" placeholder="Ingredient"></td>
<td><input aria-label="Amount" class="q" data-i="${i}" data-k="q" inputmode="decimal" value="${esc(it.q)}"></td>
<td><select aria-label="Unit" data-i="${i}" data-k="u">${opts(it.u)}</select></td>
<td class="cost"><input aria-label="Yield percent" class="q" data-i="${i}" data-k="y" inputmode="decimal" value="${esc(it.y||"")}" placeholder="100"></td>
<td class="cost"><div class="pr"><input aria-label="Purchase price" data-i="${i}" data-k="price" inputmode="decimal" value="${esc(it.price)}" placeholder="Price"> per <input aria-label="Purchase quantity" data-i="${i}" data-k="pq" inputmode="decimal" value="${esc(it.pq)}" placeholder="Qty" style="width:58px"><select aria-label="Purchase unit" data-i="${i}" data-k="pu">${opts(it.pu)}</select></div></td>
<td class="out" id="sc${i}"></td><td class="out cost" id="co${i}"></td>
<td><button class="del" data-del="${i}" title="Remove" aria-label="Remove line">×</button></td></tr>`;
}
function renderEd(){
  const r=cur;if(!r){pickMsg();return}
  $("#ed").innerHTML=`
<input class="big" id="rn" value="${esc(r.name)}" placeholder="Recipe name">
<div class="tot cost"><div><b id="t1">–</b><span>Total cost (scaled)</span></div><div><b id="t2">–</b><span>Cost per serving</span></div></div>
<div class="warn cost" id="wn"></div>
<div class="row">
  <label>Makes (servings) <input id="bs" class="sm" inputmode="decimal" value="${esc(r.servings)}"></label>
  <label>Scale to (servings) <input id="tg" class="sm" inputmode="decimal" value="${esc(target)}" placeholder="${esc(r.servings)}"></label>
  <div class="badge" id="fx" style="padding-bottom:8px"></div>
</div>
<div class="scroll"><table>
<thead><tr><th>Ingredient</th><th>Amount</th><th>Unit</th><th class="cost" title="Share of the purchased amount that is usable; 80 means 20% is lost in trimming or cooking">Yield %</th><th class="cost">Purchase price</th><th>Scaled amount</th><th class="cost">Cost</th><th><span class="sr">Actions</span></th></tr></thead>
<tbody id="tb">${r.items.map(row).join("")}</tbody></table></div>
<div class="row"><button id="ai">+ Add ingredient</button><button id="as">+ Add sub-recipe</button><button id="dr" class="del">Delete recipe</button></div>
<div class="note cost">Enter what you paid for a pack, such as 2.40 per 500 g. Costs are worked out from the amount you use. Prices are remembered by ingredient name and filled in automatically in every recipe; change one and it updates everywhere.</div>
<div id="nu"></div>
<div id="alr"></div>
<div id="mk"></div>
<h3 class="sec">Photos</h3>
<div class="photos" id="ph"></div>
<div class="row"><button id="phadd">+ Add photos</button><input type="file" id="phf" accept="image/*" multiple hidden></div>
<div class="note" id="phm"></div>
<h3 class="sec">Method</h3>
<ol class="steps" id="sp"></ol>
<div class="row"><button id="spadd">+ Add step</button><input type="file" id="sif" accept="image/*" hidden></div>
<div class="note" id="spm"></div>`;
  r.photos=r.photos||[];r.steps=r.steps||[];
  renderPh();renderSp();
  calc();
  if(window.renderMK)renderMK();
}
function calc(){
  const r=cur,r0=cur,f=factor();let tot=0,bad=0;
  r.items.forEach((it,i)=>{
    if(it.t==="r"){
      const r=COST.subCost(PB(),it,FB,[r0.id]);
      $("#sc"+i).textContent=num(it.q)?fmt(num(it.q)*f)+" servings":"";
      $("#co"+i).textContent=r.cost==null?(num(it.q)?(r.note||"–"):"–"):money(r.cost*f);
      if(r.cost!=null)tot+=r.cost*f;else if(num(it.q))bad++;
      return;
    }
    $("#sc"+i).textContent=disp(it,f);
    let c=cost(it,f);if(typeof c==="number")c=c/COST.yieldOf(it);
    $("#co"+i).textContent=c==null?"–":c==="x"?"units differ":money(c);
    if(c==="x")bad++;else if(c)tot+=c;
  });
  const t=num(target)||num(r.servings);
  $("#t1").textContent=tot?money(tot):"–";
  $("#t2").textContent=tot&&t?money(tot/t):"–";
  $("#fx").textContent=f!==1?"× "+fmt(f):"";
  $("#wn").textContent=bad?bad+" ingredient"+(bad>1?"s use":" uses")+" a unit type (weight, volume or count) that differs from its purchase unit, so it’s left out of the total.":"";
  if(window.renderNU)renderNU();
  if(window.renderAL)renderAL();
}
function setCur(r){showView(false);cur=r;target="";delArm=null;r.items.forEach(it=>{if(it.t==="r")return;const b=eff(it.n);if(b){it.price=b.price;it.pq=b.pq;it.pu=b.pu}});renderList();renderEd()}

document.addEventListener("input",e=>{
  const t=e.target;
  if(t.id==="sys"||t.id==="cur"){saveSet();if(cur)calc();return}
  if(t.id==="cv"||t.id==="cf"||t.id==="ct"){conv();return}
  if(!cur)return;
  if(t.id==="rn"){cur.name=t.value;renderListKeep()}
  else if(t.id==="bs"){cur.servings=t.value}
  else if(t.id==="tg"){target=t.value;calc();return}
  else if(t.dataset.k){
    const it=cur.items[+t.dataset.i];it[t.dataset.k]=t.value;
    if(t.dataset.k==="rid"){const x=recipes.find(z=>z.id===t.value);it.n=x?x.name:""}
    if(["price","pq","pu"].includes(t.dataset.k)){
      const k=effK(it.n),g=isGrp(it.n);
      if(k&&g){if(book[k]&&(num(it.price)||num(it.pq))){Object.assign(book[k],{price:it.price,pq:it.pq,pu:it.pu});saveBook()}}
      else if(k){if(!num(it.price)&&!num(it.pq))delete book[k];else book[k]={...book[k],n:it.n.trim(),price:it.price,pq:it.pq,pu:it.pu};saveBook()}
    }
  }
  else return;
  calc();queueSave();
});
function renderListKeep(){renderList()}
let me=null,usr=[];
const RLABEL={admin:"Admin",manager:"Manager",cook:"Cook",viewer:"Viewer"};
const RDESC={admin:"Everything, plus managing users.",manager:"View and edit recipes, prices, vendors and menu items.",cook:"View and edit recipes, but not delete them. Prices, costs, vendors and the menu are hidden.",viewer:"Read-only access to everything, including costs."};
const VIEW_KEEP=new Set(["tg","fq","fv","fc","fs","fg","fgp","fnp","fnn"]);
const VIEW_HIDE=["#pn","#pp","#pq2","#pu2","#pc2","#pv2","#ps2","#pg2","#vn","#vc","#vb"];
function sweepRO(){
  document.querySelectorAll("#ed input,#ed select,#ed textarea,#pb input,#pb select,#vd input,#vd textarea,#mn input,#mn select").forEach(el=>{if(!VIEW_KEEP.has(el.id)&&!el.disabled)el.disabled=true});
  document.querySelectorAll("#ed button,#pb button,#vd button,#mn button").forEach(b=>{if(!b.dataset.mid)b.hidden=true});
  VIEW_HIDE.forEach(q=>{const el=document.querySelector(q),l=el&&el.closest("label");if(l)l.hidden=true});
}

// Label each table cell with its column heading so tables can turn into cards on phones.
function labelCells(root){
  (root||document).querySelectorAll(".scroll table").forEach(t=>{
    const hs=[...t.querySelectorAll("thead th")].map(h=>h.textContent.trim());
    if(!hs.length)return;
    t.querySelectorAll("tbody tr").forEach(tr=>{
      if(tr._lb===tr.children.length)return;
      [...tr.children].forEach((td,i)=>{if(hs[i]&&td.getAttribute("data-l")!==hs[i])td.setAttribute("data-l",hs[i])});
      tr._lb=tr.children.length;
    });
  });
}
new MutationObserver(()=>labelCells()).observe(document.querySelector(".wrap"),{childList:true,subtree:true});
labelCells();
function applyRole(){
  if(!me)return;
  document.body.classList.add("r-"+me.role);
  $("#who").textContent=(me.open?"Open access":(me.name||me.username))+" · "+(RLABEL[me.role]||me.role);
  if(me.open)$("#sin").hidden=false;
  $("#ul span").textContent=me.role==="admin"?"Users":"Account";
  if(me.role==="cook")["pl","vl","ml","dl"].forEach(i=>{$("#"+i).hidden=true});
  if(me.role==="admin"||me.role==="manager")$("#hl").hidden=false;
  if(me.role==="viewer"){
    $("#new").hidden=true;
    new MutationObserver(sweepRO).observe(document.querySelector(".wrap"),{childList:true,subtree:true});
    sweepRO();
  }
}
function umsg(t,bad){const m=$("#um");if(m){m.textContent=t;m.className=bad?"warn":"note"}}
const roleOpts=sel=>Object.keys(RLABEL).map(r=>`<option value="${r}"${r===sel?" selected":""}>${RLABEL[r]}</option>`).join("");
async function renderUS(){
  if(!me)return;
  const adm=me.role==="admin";
  if(adm){try{usr=await api("GET","/api/users")}catch(e){usr=[]}}
  let st=null;if(adm){try{st=await api("GET","/api/settings")}catch(e){}}
  const rows=usr.map(u=>{const self=u.id===me.id,id=esc(u.id);return `<tr>
<td><input aria-label="Name" data-uid="${id}" data-uf="name" value="${esc(u.name)}"></td>
<td class="out">${esc(u.username)}</td>
<td><input type="email" aria-label="Email" data-uid="${id}" data-uf="email" value="${esc(u.email||"")}" style="min-width:170px"></td>
<td><select aria-label="Role" data-uid="${id}" data-uf="role"${self?" disabled":""}>${roleOpts(u.role)}</select></td>
<td><input type="checkbox" aria-label="Active" data-uid="${id}" data-uf="active"${u.active?" checked":""}${self?" disabled":""}></td>
<td><div class="pr"><input type="text" aria-label="New password" autocomplete="off" data-upw="${id}" style="width:130px"><button data-uset="${id}">Set</button></div></td>
<td class="out">${u.last_login?esc(new Date(u.last_login).toLocaleString()):"never"}</td>
<td>${self?"":`<button class="del" data-udel="${id}" title="Delete user">×</button>`}</td></tr>`}).join("");
  const admin=adm?`${st?`<h2 style="font-size:16px;margin:18px 0 6px">Settings</h2>
<div class="row" style="margin-top:0"><label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="sreq"${st.loginRequired?" checked":""}${st.locked?" disabled":""}> Require sign-in</label><label>If sign-in is off, everyone who opens the app is treated as<select id="srole"${st.locked?" disabled":""}>${roleOpts(st.openRole)}</select></label><button id="sset"${st.locked?" disabled":""}>Save settings</button></div>
<div class="note">${st.locked?"Sign-in is turned off by the DISABLE_LOGIN environment variable, so this can’t be changed here (the role comes from OPEN_ACCESS_ROLE). ":""}Turn sign-in off only when access is controlled elsewhere, for example by Pangolin: anyone who can reach the app gets that role. Admins can still sign in at /login to manage users and settings.</div>`:""}
<h2 style="font-size:16px;margin:18px 0 6px">Add user</h2>
<div class="row" style="margin-top:0"><label>Name<input id="unm"></label><label>Username<input id="uun" autocapitalize="none"></label><label>Email (optional)<input id="uem" type="email" autocomplete="off"></label><label>Role<select id="urs">${roleOpts("cook")}</select></label><label>Initial password (min. 8)<input id="upw" type="text" autocomplete="off"></label><button class="pri" id="uadd">Add user</button></div>
<div class="scroll"><table style="min-width:980px"><thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Role</th><th>Active</th><th>New password</th><th>Last sign-in</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>
<div class="note">Deactivating a user, deleting one or setting a new password signs them out everywhere. You can’t change your own role or remove the last active admin.</div>`:"";
  const top=me.open?`<div class="note" style="margin:0 0 10px">Sign-in is turned off. Everyone who opens this app is treated as <b>${esc(RLABEL[me.role])}</b>. ${esc(RDESC[me.role])}</div>
<div class="row"><button id="usin">Sign in with an account</button></div>
<div class="note" id="um"></div>`:`<div class="note" style="margin:0 0 10px">Signed in as <b>${esc(me.name||me.username)}</b> (${esc(me.username)}${me.email?", "+esc(me.email):""}), role <b>${esc(RLABEL[me.role])}</b>. ${esc(RDESC[me.role])}</div>
<div class="row"><label>Current password<input id="upc" type="password" autocomplete="current-password"></label><label>New password (min. 8)<input id="upn" type="password" autocomplete="new-password"></label><label>Repeat new password<input id="upn2" type="password" autocomplete="new-password"></label><button id="upb">Change password</button><button id="uout">Sign out</button></div>
<div class="note" id="um"></div>`;
  $("#us").innerHTML=`<h2 style="font-size:16px;margin-bottom:4px">${adm?"Users":"Account"}</h2>
${top}
${admin}
${me.open?"":'<div id="tk"></div>'}
<h2 style="font-size:16px;margin:18px 0 6px">Roles</h2>
${Object.keys(RLABEL).map(r=>`<div class="note" style="margin:2px 0"><b>${RLABEL[r]}</b>: ${esc(RDESC[r])}</div>`).join("")}`;
  if(!me.open)renderTk();
  if(window.usTabs)usTabs();if(window.hsMine)hsMine();
}
