/* ---------- API tokens (Account tab) ---------- */
let tkNew=null;
async function renderTk(){
  const el=$("#tk");if(!el)return;
  let ts=[];try{ts=await api("GET","/api/tokens")}catch(e){}
  const dt=x=>x?esc(new Date(x).toLocaleDateString()):"never";
  el.innerHTML=`<h2 style="font-size:16px;margin:18px 0 6px">API access</h2>
<div class="note" style="margin:0 0 8px">Personal API tokens let scripts and other apps use foodcost with your role (${esc(RLABEL[me.role])}). Read the <a href="/api-docs" target="_blank" rel="noopener">API documentation</a>. Treat a token like a password: it is shown once, and you can revoke it here at any time.</div>
${tkNew?`<div class="note" style="border:1px solid var(--ok);border-radius:10px;padding:10px;margin:0 0 10px"><b>New token “${esc(tkNew.name)}”</b>. Copy it now, it can’t be shown again.<div class="row" style="margin-top:6px"><input id="tkv" readonly value="${esc(tkNew.token)}" style="min-width:260px;flex:1" aria-label="New API token"><button id="tkcp">Copy</button><button id="tkok">Done</button></div></div>`:""}
<div class="row" style="margin-top:0"><label>Name<input id="tkn" placeholder="For example: spreadsheet sync" maxlength="60"></label><label>Access<select id="tks"><option value="read">Read only</option><option value="write">Read and write</option></select></label><label>Expires<select id="tke"><option value="30">in 30 days</option><option value="90">in 90 days</option><option value="365" selected>in 1 year</option><option value="">never</option></select></label><button id="tka" class="pri">Create token</button></div>
<div class="note" id="tkm"></div>
${ts.length?`<div class="scroll"><table style="min-width:620px"><thead><tr><th>Name</th><th>Access</th><th>Token</th><th>Created</th><th>Last used</th><th>Expires</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${ts.map(t=>`<tr><td>${esc(t.name)}</td><td>${t.scope==="write"?"Read and write":"Read only"}</td><td class="out"><code>${esc(t.prefix)}…</code></td><td>${dt(t.created_at)}</td><td>${dt(t.last_used)}</td><td>${t.expires_at&&t.expires_at<Date.now()?"expired":dt(t.expires_at)}</td><td><button class="del" data-tkdel="${esc(t.id)}" title="Revoke this token">×</button></td></tr>`).join("")}</tbody></table></div>`:`<div class="note">No tokens yet.</div>`}`;
}
document.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b||!b.closest("#tk"))return;
  const msg=t=>{const m=$("#tkm");if(m){m.textContent=t;m.className="warn"}};
  try{
    if(b.id==="tka"){
      const name=$("#tkn").value.trim();if(!name){msg("Give the token a name.");return}
      tkNew=await api("POST","/api/tokens",{name,scope:$("#tks").value,expiresInDays:$("#tke").value||null});renderTk();
    }else if(b.id==="tkok"){tkNew=null;renderTk()}
    else if(b.id==="tkcp"){
      const i=$("#tkv");i.select();
      try{await navigator.clipboard.writeText(i.value);b.textContent="Copied"}catch(x){document.execCommand&&document.execCommand("copy");b.textContent="Copied"}
    }else if(b.dataset.tkdel){
      if(pArm!=="t"+b.dataset.tkdel){pArm="t"+b.dataset.tkdel;b.textContent="Sure?";return}
      pArm=null;await api("DELETE","/api/tokens/"+b.dataset.tkdel);renderTk();
    }
  }catch(x){msg(x.message||"Something went wrong.")}
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");
  if(b&&b.id==="rl"){if(pv)backToRecipe()}
  if(b&&b.id==="ul"){if(pv!=="us")showView("us")}
  if(b&&b.id==="sin")location.href="/login";
});
document.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b||!b.closest("#us"))return;
  try{
    if(b.id==="uout"){await api("POST","/api/logout");location.href="/login"}
    else if(b.id==="upb"){
      const n=$("#upn").value;
      if(n!==$("#upn2").value){umsg("The new passwords don’t match.",1);return}
      await api("POST","/api/me/password",{current:$("#upc").value,next:n});
      ["#upc","#upn","#upn2"].forEach(q=>{$(q).value=""});umsg("Password changed. Your other devices were signed out.");
    }else if(b.id==="usin")location.href="/login";
    else if(b.id==="sset"){
      await api("PUT","/api/settings",{loginRequired:$("#sreq").checked,openRole:$("#srole").value});
      umsg("Settings saved. They apply to everyone immediately.");
    }else if(b.id==="uadd"){
      await api("POST","/api/users",{name:$("#unm").value,username:$("#uun").value,email:$("#uem").value,role:$("#urs").value,password:$("#upw").value});
      await renderUS();umsg("User added.");
    }else if(b.dataset.uset){
      const i=document.querySelector(`[data-upw="${b.dataset.uset}"]`);
      await api("PATCH","/api/users/"+b.dataset.uset,{password:i.value});i.value="";umsg("Password set. That user was signed out.");
    }else if(b.dataset.udel){
      if(pArm!=="u"+b.dataset.udel){pArm="u"+b.dataset.udel;b.textContent="Sure?";return}
      pArm=null;await api("DELETE","/api/users/"+b.dataset.udel);await renderUS();umsg("User deleted.");
    }
  }catch(x){umsg(x.message,1)}
});
document.addEventListener("change",async e=>{
  const t=e.target;if(!t.dataset||!t.dataset.uid)return;
  const f=t.dataset.uf;
  try{await api("PATCH","/api/users/"+t.dataset.uid,{[f]:f==="active"?t.checked:t.value});umsg("Saved.")}
  catch(x){await renderUS();umsg(x.message,1)}
});
let pv=false,pArm=null,vendors={},vt=null,menu={},mcur=null,mtm=null,tgt="30",vatDef="0";
function saveMenu(){
  clearTimeout(mtm);status("Saving…");
  mtm=setTimeout(async()=>{
    try{
      if(coll)await coll.doc("_menu").set({list:JSON.parse(JSON.stringify(menu)),target:tgt,vat:vatDef,updated:Date.now()});
      else{localStorage.setItem("rc:menu",JSON.stringify(menu));localStorage.setItem("rc:mtgt",tgt);localStorage.setItem("rc:mvat",vatDef)}
      status(coll?"Saved to the server":"Saved on this device");
    }catch(e){status("Couldn’t save menu")}
  },500);
}
const FB={fallback:true};/* the page also costs a line from the price saved on it when the ingredient is not in the price list (the REST API does not) */
function recPer(r){const t=COST.recipeTotals(PB(),r,FB);return{per:t.per,bad:t.bad}}
function ccost(c){return COST.compCost(PB(),c,recipes,FB)}
const vr=m=>{const s=m.vat!=null&&String(m.vat).trim()!==""?num(m.vat):num(vatDef);return s>0?s:0};
function syncPx(m,f){
  if(f==="n"||f==="g")m.basis=f;else if(!m.basis)m.basis=num(m.price)?"n":"g";
  const r=1+vr(m)/100;
  if(m.basis==="n")m.gross=num(m.price)?String(+(num(m.price)*r).toFixed(2)):"";
  else m.price=num(m.gross)?String(+(num(m.gross)/r).toFixed(4)):"";
}
function mlist(ms){
  const g=new Map();
  ms.forEach(m=>{const c=String(m.cat||"").trim();if(!g.has(c))g.set(c,[]);g.get(c).push(m)});
  const ks=[...g.keys()].sort((a,b)=>!a!==!b?(a?-1:1):a.localeCompare(b));
  return ks.map(c=>`<div class="badge" style="margin-top:8px">${esc(c||"No category")}</div><div class="row" style="margin:4px 0">${g.get(c).map(m=>`<button data-mid="${esc(m.id)}" class="${m.id===mcur?"pri":""}">${esc(m.name||"Untitled")}</button>`).join("")}</div>`).join("");
}
document.addEventListener("input",e=>{
  if(e.target.id==="mvd"){vatDef=e.target.value;const m=menu[mcur];if(m){syncPx(m,"v");const g=$("#mgross"),p=$("#mprice");if(g)g.value=m.gross;if(p)p.value=m.price;mcalc()}saveMenu();return}
  if(e.target.id!=="mtgt")return;
  tgt=e.target.value;mcalc();saveMenu();
});
