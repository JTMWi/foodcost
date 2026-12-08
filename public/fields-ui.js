/* ---------- group dropdown on recipe and menu ingredient fields ---------- */
let ddT=null;
function ddClose(){const d=$("#dd");if(d)d.remove();ddT=null}
function ddPlace(){
  const d=$("#dd");if(!d||!ddT)return;
  if(!document.contains(ddT)){ddClose();return}
  const r=ddT.getBoundingClientRect(),w=Math.min(Math.max(r.width,310),innerWidth-16),x=Math.min(Math.max(8,r.left),innerWidth-w-8);
  const below=innerHeight-r.bottom-10,above=r.top-10,up=below<220&&above>below;
  d.style.left=x+"px";d.style.width=w+"px";
  d.style.maxHeight=Math.max(140,Math.min(360,up?above:below))+"px";
  if(up){d.style.top="auto";d.style.bottom=(innerHeight-r.top+4)+"px"}else{d.style.bottom="auto";d.style.top=(r.bottom+4)+"px"}
}
function ddOpen(inp){
  if(!me||me.role==="cook"||me.role==="viewer"||inp.disabled||inp.readOnly)return;
  const id=grpOf(inp.value);
  if(!id){ddClose();return}
  const g=groups[id],ref=eff(inp.value),rp=ref?ppu(ref):null,sk=key(inp.value),dk=g.def;
  const mem=Object.entries(book).filter(([k,b])=>b.gp===id).map(([k,b])=>({k,b,p:ppu(b)}));
  mem.sort((a,b)=>(a.p?a.p.v:1e18)-(b.p?b.p.v:1e18)||String(a.b.n).localeCompare(String(b.b.n)));
  const cmp=p=>{
    if(!rp||!p||p.t!==rp.t)return{c:"",t:""};
    const d=(p.v-rp.v)/rp.v,a=Math.abs(d*100);
    if(a<0.05)return{c:"",t:""};
    return{c:d<0?"cheap":"dear",t:a.toFixed(a>=10?0:1)+"%"};
  };
  const price=p=>p?money(p.v)+" / "+p.l:"no price";
  const row=(val,main,tag,sub,p,on,withCmp)=>{const c=withCmp?cmp(p):{c:"",t:""};return `<div class="ddi${on?" on":""}" role="option" aria-selected="${!!on}" data-pick="${esc(val)}"><span class="ddm"><b>${esc(main)}</b>${tag}<small>${esc(sub)}</small></span><span class="ddp ${c.c}">${price(p)}${c.t?`<small>${(c.c==="cheap"?"cheaper ":"dearer ")+c.t}</small>`:""}</span></div>`};
  const dB=book[dk],dP=dB?ppu(dB):null;
  let h=`<div class="ddh">Group · ${esc(g.n)}</div>`
    +row(g.n,g.n,`<span class="ddt">Group</span>`,"Follows the default: "+(dB?dB.n+(dB.vendor?" · "+dB.vendor:""):"none"),dP,isGrp(inp.value),false);
  h+=mem.map(m=>row(m.b.n,m.b.n,m.k===dk?`<span class="ddt">★ default</span>`:"",(m.b.vendor||"No vendor")+(m.b.sku?" · "+m.b.sku:""),m.p,m.k===sk&&!!book[sk],true)).join("");
  h+=`<div class="ddh">Green is cheaper and red is dearer than ${ref?esc(ref.n):"the current choice"}.</div>`;
  let d=$("#dd");if(!d){d=document.createElement("div");d.id="dd";d.setAttribute("role","listbox");document.body.appendChild(d)}
  d.innerHTML=h;ddT=inp;ddPlace();
}
function ddPick(name){
  const inp=ddT;if(!inp)return;
  inp.value=name;
  inp.dispatchEvent(new Event("input",{bubbles:true}));
  if(inp.dataset.k==="n"&&cur){
    const it=cur.items[+inp.dataset.i],b=eff(name),tr=inp.closest("tr");
    if(it&&b&&tr){it.price=b.price;it.pq=b.pq;it.pu=b.pu;["price","pq","pu"].forEach(f=>{const el=tr.querySelector(`[data-k="${f}"]`);if(el)el.value=it[f]});calc();queueSave()}
  }
  ddClose();
}
const ddIs=t=>t&&t.matches&&(t.matches('#ed [data-k="n"]')||t.matches('#mn [data-mf="n"]'));
document.addEventListener("focusin",e=>{if(ddIs(e.target))ddOpen(e.target);else if(!e.target.closest||!e.target.closest("#dd"))ddClose()});
document.addEventListener("click",e=>{
  const t=e.target;
  if(ddIs(t)){if(!$("#dd"))ddOpen(t);return}
  const i=t.closest&&t.closest(".ddi");if(i){ddPick(i.dataset.pick);return}
});
document.addEventListener("pointerdown",e=>{const t=e.target;if(t.closest&&t.closest("#dd")){e.preventDefault();return}if(t!==ddT)ddClose()});
document.addEventListener("input",e=>{if(ddIs(e.target))ddClose()});
document.addEventListener("keydown",e=>{if(e.key==="Escape"||e.key==="Tab")ddClose()});
window.addEventListener("scroll",e=>{const t=e.target;if(t&&t.closest&&t.closest("#dd"))return;ddPlace()},true);
window.addEventListener("resize",ddPlace);

