const U=COST.U;
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num=COST.num;
const opts=sel=>Object.keys(U).map(k=>`<option${k===sel?" selected":""}>${k}</option>`).join("");
const fmt=n=>{const d=n>=100?0:n>=10?1:2;return String(+n.toFixed(d))};
const money=n=>($("#cur").value||"")+n.toFixed(2);
const uid=()=>"r"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const blank=()=>({id:uid(),name:"",servings:"4",items:[{n:"",q:"",u:"g",price:"",pq:"",pu:"kg"}],photos:[],steps:[],updated:0});

let recipes=[],cur=null,target="",coll=null,timer=null,delArm=null,fresh=true,book={},groups={},gidx={},bt=null;
const key=COST.key;
/* Render hooks: a feature file adds work after a render function, or takes it over, without wrapping it by hand.
   onRender("renderPB", after, before): `before` runs first and may return true to skip the render; `after` runs once it
   finished (awaited when the render is async). A failing hook is logged and never stops the others. */
const RH={};
function onRender(name,after,before){
  let h=RH[name];
  if(!h){
    const f=window[name]; if(typeof f!=="function")return false;
    h=RH[name]={after:[],before:[]};
    window[name]=function(){
      const a=arguments;
      for(const b of h.before){try{if(b.apply(this,a)===true)return}catch(e){console.error(e)}}
      const r=f.apply(this,a);
      const run=()=>h.after.map(x=>{try{return x.apply(this,a)}catch(e){console.error(e)}});
      if(r&&typeof r.then==="function")return r.then(async v=>{try{await Promise.all(run())}catch(e){console.error(e)}return v});
      run();return r;
    };
  }
  if(before)h.before.push(before);
  if(after)h.after.push(after);
  return true;
}
function renderDl(){$("#ik").innerHTML=Object.values(book).map(b=>`<option value="${esc(b.n)}">`).join("")+Object.values(groups).map(g=>`<option value="${esc(g.n)}">`).join("");$("#gk").innerHTML=Object.values(groups).map(g=>`<option value="${esc(g.n)}">`).join("");$("#vk").innerHTML=Object.values(vendors).map(v=>`<option value="${esc(v.n)}">`).join("")}

/* settings: per-viewer convenience */
try{const s=JSON.parse(localStorage.getItem("rc:set")||"{}");if(s.sys)$("#sys").value=s.sys;if(s.cur!=null)$("#cur").value=s.cur}catch(e){}
function saveSet(){try{localStorage.setItem("rc:set",JSON.stringify({sys:$("#sys").value,cur:$("#cur").value}))}catch(e){}}

/* conversion */
function disp(it,f){
  const q=num(it.q)*f;if(!num(it.q))return "";
  const [d,k]=U[it.u],sys=$("#sys").value;
  if(sys==="orig"||d==="c")return fmt(q)+" "+it.u;
  const b=q*k;
  if(sys==="metric"){
    if(d==="w")return b>=1000?fmt(b/1000)+" kg":fmt(b)+" g";
    return b>=1000?fmt(b/1000)+" l":fmt(b)+" ml";
  }
  if(d==="w"){const o=b/U.oz[1];return o>=16?fmt(b/U.lb[1])+" lb":fmt(o)+" oz"}
  const t=b/U.tsp[1];
  if(t<3)return fmt(t)+" tsp";
  if(t<48)return fmt(b/U.tbsp[1])+" tbsp";
  if(b<16*U.cup[1])return fmt(b/U.cup[1])+" cup";
  return fmt(b/U.gal[1])+" gal";
}
function cost(it,f){/* a line that carries its own price: number, "x" when the units differ, or null */
  const r=COST.packCost(num(it.q)*f,it.u,it.price,it.pq,it.pu);
  return r.cost!=null?r.cost:r.note==="units differ"?"x":null;
}
/* ---------- ingredient groups ---------- */
function fixGroups(){
  Object.values(book).forEach(b=>{if(b.gp&&!groups[b.gp])delete b.gp});
  for(const id of Object.keys(groups)){
    const g=groups[id],mem=Object.entries(book).filter(([k,b])=>b.gp===id);
    if(!g||!String(g.n||"").trim()||!mem.length){mem.forEach(([k,b])=>{delete b.gp});delete groups[id];continue}
    if(!g.def||!book[g.def]||book[g.def].gp!==id)g.def=mem.sort((a,b)=>String(a[1].n).localeCompare(String(b[1].n)))[0][0];
  }
  gidx={};for(const [id,g] of Object.entries(groups))gidx[key(g.n)]=id;
}
const defOf=id=>{const g=groups[id];return g&&book[g.def]?book[g.def]:null};
const PB=()=>{const recs={};recipes.forEach(r=>{if(r.id)recs[r.id]=r});return{book,groups,gidx,recs}};/* the price book as the shared costing code wants it */
function eff(name){return COST.eff(PB(),name)}
function effK(name){const k=key(name);if(book[k])return k;const id=gidx[k];return id&&groups[id]&&book[groups[id].def]?groups[id].def:k}
const isGrp=name=>{const k=key(name);return !!k&&!book[k]&&!!gidx[k]};
function grpOf(name){const k=key(name),b=book[k];if(b&&b.gp&&groups[b.gp])return b.gp;return !b&&gidx[k]?gidx[k]:null}
function setGroup(k,name){
  const b=book[k];if(!b)return true;
  const n=String(name||"").trim(),nk=key(n);
  if(!nk){delete b.gp;return true}
  if(book[nk])return false;
  let id=gidx[nk];
  if(!id){id=uid();groups[id]={n,def:k};gidx[nk]=id}
  b.gp=id;return true;
}
const ppu=COST.ppu;
const factor=()=>{const b=num(cur.servings),t=num(target);return b>0&&t>0?t/b:1};

/* storage */
function status(t){$("#st").textContent=t}
function queueSave(){
  cur.updated=Date.now();clearTimeout(timer);status("Saving…");
  timer=setTimeout(async()=>{
    try{
      if(coll)await coll.doc(cur.id).set(JSON.parse(JSON.stringify(cur)));
      else localStorage.setItem("rc:recipes",JSON.stringify(recipes.filter(r=>r.updated)));
      status(coll?"Saved to the server":"Saved on this device");
    }catch(e){status("Couldn’t save")}
  },500);
}
/* The price list is saved as a patch of what changed since the server last had it (PB0), so two people editing different
   ingredients never clash; the server refuses only the entries someone else changed in the meantime. */
let PB0={book:{},groups:{}};
const clone=o=>JSON.parse(JSON.stringify(o));
const same=(x,y)=>JSON.stringify(canon(x===undefined?null:x))===JSON.stringify(canon(y===undefined?null:y));
function canon(v){if(Array.isArray(v))return v.map(canon);if(v&&typeof v==="object")return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])]));return v}
function snapPrices(){PB0={book:clone(book),groups:clone(groups)}}
function priceDiff(){
  const p={set:{},del:{},gset:{},gdel:{}};let n=0;
  for(const k of Object.keys(book)){if(!same(book[k],PB0.book[k])){p.set[k]={was:PB0.book[k]||null,now:clone(book[k])};n++}}
  for(const k of Object.keys(PB0.book)){if(!(k in book)){p.del[k]=PB0.book[k];n++}}
  for(const id of Object.keys(groups)){if(!same(groups[id],PB0.groups[id])){p.gset[id]={was:PB0.groups[id]||null,now:clone(groups[id])};n++}}
  for(const id of Object.keys(PB0.groups)){if(!(id in groups)){p.gdel[id]=PB0.groups[id];n++}}
  return n?p:null;
}
function saveBook(){
  fixGroups();renderDl();clearTimeout(bt);status("Saving…");
  bt=setTimeout(async()=>{
    try{
      if(coll){
        const p=priceDiff();
        if(p){
          const sent=clone({book,groups}),r=await api("PATCH","/api/docs/_prices",p);
          /* adopt what the server has: other people's changes to ingredients we did not touch since sending */
          const keep=(local,server,sentv)=>{for(const k of new Set([...Object.keys(local),...Object.keys(server)])){if(same(local[k],sentv[k])){if(server[k]===undefined)delete local[k];else local[k]=server[k]}}};
          keep(book,r.book,sent.book);keep(groups,r.groups,sent.groups);
          PB0={book:clone(r.book),groups:clone(r.groups)};
          if(r.v!==undefined)DV._prices=r.v;
          renderDl();
        }
      }else{localStorage.setItem("rc:prices",JSON.stringify(book));localStorage.setItem("rc:groups",JSON.stringify(groups))}
      status(coll?"Saved to the server":"Saved on this device");
    }catch(e){
      if(e.status===409&&e.data&&e.data.conflict&&window.onPriceConflict){window.onPriceConflict(e.data);status("Conflict: not saved")}
      else status("Couldn’t save prices");
    }
  },500);
}
async function remove(r){
  try{if(coll)await coll.doc(r.id).delete();else localStorage.setItem("rc:recipes",JSON.stringify(recipes.filter(x=>x.updated&&x!==r)))}catch(e){}
}

