/* ---------- recipe photos and method steps ---------- */
const IMGID=/^[a-f0-9]{24}$/;
const imgUrl=id=>IMGID.test(String(id||""))?"/api/images/"+id:"";
const MAXPH=12;
async function shrink(file){
  let bmp=null;
  try{bmp=await createImageBitmap(file,{imageOrientation:"from-image"})}catch(e){try{bmp=await createImageBitmap(file)}catch(x){bmp=null}}
  if(!bmp){if(/^image\/(jpeg|png|webp)$/.test(file.type)&&file.size<4*1024*1024)return file;throw new Error("I couldn’t read that picture.")}
  const sc=Math.min(1,1600/Math.max(bmp.width,bmp.height)),w=Math.max(1,Math.round(bmp.width*sc)),h=Math.max(1,Math.round(bmp.height*sc));
  const cv=document.createElement("canvas");cv.width=w;cv.height=h;
  const cx=cv.getContext("2d");cx.fillStyle="#fff";cx.fillRect(0,0,w,h);cx.drawImage(bmp,0,0,w,h);if(bmp.close)bmp.close();
  return await new Promise((ok,no)=>cv.toBlob(b=>b?ok(b):no(new Error("I couldn’t prepare that picture.")),"image/jpeg",0.82));
}
async function upImg(file){
  const blob=await shrink(file);
  const r=await fetch("/api/images",{method:"POST",credentials:"same-origin",headers:{"X-Requested-With":"recipe-app","Content-Type":blob.type||"image/jpeg"},body:blob});
  if(r.status===401){location.href="/login";throw new Error("Signed out")}
  let d=null;try{d=await r.json()}catch(e){}
  if(!r.ok)throw new Error((d&&d.error)||"Upload failed ("+r.status+").");
  return d.id;
}
function grow(el){el.style.height="auto";el.style.height=el.scrollHeight+"px"}
function renderPh(){
  const el=$("#ph");if(!el||!cur)return;
  cur.photos=(cur.photos||[]).filter(p=>p&&IMGID.test(String(p.id)));
  el.innerHTML=cur.photos.map((p,i)=>`<figure class="ph"><img src="${imgUrl(p.id)}" alt="Recipe photo ${i+1}" loading="lazy" data-lb="${p.id}" data-lbs="p"><figcaption>${i?`<button data-phcov="${i}" title="Use as the main photo" aria-label="Use as the main photo">★</button>`:`<span class="badge">Main</span>`}<button class="del" data-phrm="${i}" title="Remove photo" aria-label="Remove photo">×</button></figcaption></figure>`).join("")||`<div class="note" style="margin:0;grid-column:1/-1">No photos yet.</div>`;
}
function stepHtml(st,i,n){
  const im=IMGID.test(String(st.img||""))
    ?`<div class="sim"><img src="${imgUrl(st.img)}" alt="Photo for step ${i+1}" loading="lazy" data-lb="${st.img}" data-lbs="s"><button data-sirm="${i}" title="Remove photo" aria-label="Remove photo">×</button></div>`
    :`<button data-siadd="${i}">📷 Add photo</button>`;
  return `<li><div class="stp"><textarea data-st="${i}" rows="2" placeholder="Describe this step" aria-label="Step ${i+1}">${esc(st.t)}</textarea>${im}<div class="sbt"><button data-sup="${i}" title="Move up" aria-label="Move step up"${i?"":" disabled"}>↑</button><button data-sdn="${i}" title="Move down" aria-label="Move step down"${i<n-1?"":" disabled"}>↓</button><button class="del" data-sdel="${i}" title="Remove step" aria-label="Remove step">×</button></div></div></li>`;
}
function renderSp(){
  const el=$("#sp");if(!el||!cur)return;
  const n=cur.steps.length;
  el.innerHTML=n?cur.steps.map((st,i)=>stepHtml(st,i,n)).join(""):`<li class="none"><div class="note" style="margin:0">No steps yet.</div></li>`;
  el.querySelectorAll("textarea").forEach(grow);
}
const pmsg=(id,t,bad)=>{const m=$("#"+id);if(m){m.textContent=t||"";m.className=bad?"warn":"note"}};
let sfT=null;
document.addEventListener("input",e=>{
  const t=e.target;if(!cur||t.dataset.st==null)return;
  const st=cur.steps[+t.dataset.st];if(!st)return;
  st.t=t.value;grow(t);queueSave();
});
document.addEventListener("click",e=>{
  const i=e.target.closest("img[data-lb]");
  if(i){openLb(i);return}
  const b=e.target.closest("button");if(!b||!cur)return;
  const d=b.dataset;
  if(b.id==="phadd")$("#phf").click();
  else if(d.phrm!=null){cur.photos.splice(+d.phrm,1);renderPh();queueSave()}
  else if(d.phcov!=null){const [p]=cur.photos.splice(+d.phcov,1);cur.photos.unshift(p);renderPh();queueSave()}
  else if(b.id==="spadd"){cur.steps.push({t:"",img:""});renderSp();queueSave();const ts=$("#sp").querySelectorAll("textarea");if(ts.length)ts[ts.length-1].focus()}
  else if(d.sdel!=null){cur.steps.splice(+d.sdel,1);renderSp();queueSave()}
  else if(d.sup!=null||d.sdn!=null){
    const i=+(d.sup!=null?d.sup:d.sdn),j=d.sup!=null?i-1:i+1;
    if(j<0||j>=cur.steps.length)return;
    [cur.steps[i],cur.steps[j]]=[cur.steps[j],cur.steps[i]];renderSp();queueSave();
  }
  else if(d.siadd!=null){sfT=+d.siadd;$("#sif").click()}
  else if(d.sirm!=null){cur.steps[+d.sirm].img="";renderSp();queueSave()}
});
document.addEventListener("change",async e=>{
  const t=e.target;if(!cur||!t.files||!t.files.length)return;
  if(t.id==="phf"){
    const files=[...t.files];t.value="";
    const room=MAXPH-cur.photos.length;
    if(room<=0){pmsg("phm","A recipe can have up to "+MAXPH+" photos.",1);return}
    const rec=cur;let done=0,fail="";
    for(const f of files.slice(0,room)){
      pmsg("phm","Uploading "+(done+1)+" of "+Math.min(files.length,room)+"…");
      try{const id=await upImg(f);rec.photos.push({id});done++;if(rec===cur)renderPh();queueSaveFor(rec)}
      catch(x){fail=x.message||"Upload failed.";break}
    }
    if(files.length>room&&!fail)fail="Only "+room+" more photo"+(room===1?"":"s")+" fit"+(room===1?"s":"")+" on a recipe (the maximum is "+MAXPH+").";
    pmsg("phm",fail||(done?"Added "+done+" photo"+(done===1?"":"s")+".":""),!!fail);
  }else if(t.id==="sif"){
    const f=t.files[0],i=sfT;t.value="";if(i==null||!cur.steps[i])return;
    const rec=cur;pmsg("spm","Uploading…");
    try{const id=await upImg(f);rec.steps[i].img=id;if(rec===cur)renderSp();queueSaveFor(rec);pmsg("spm","")}
    catch(x){pmsg("spm",x.message||"Upload failed.",1)}
  }
});
function queueSaveFor(r){if(r===cur)queueSave();else dSaveRec(r).catch(()=>status("Couldn’t save"))}   // the person may have opened another recipe while a picture was uploading
const lb={ids:[],i:0};
function showLb(){const im=$("#lbi");im.src=imgUrl(lb.ids[lb.i]);$("#lbp").hidden=$("#lbn").hidden=lb.ids.length<2;$("#lb").hidden=false}
function openLb(img){
  lb.ids=img.dataset.lbs==="p"&&cur?cur.photos.map(p=>p.id):[img.dataset.lb];
  lb.i=Math.max(0,lb.ids.indexOf(img.dataset.lb));showLb();
}
function closeLb(){$("#lb").hidden=true;$("#lbi").removeAttribute("src")}
$("#lbx").addEventListener("click",closeLb);
$("#lbp").addEventListener("click",()=>{lb.i=(lb.i+lb.ids.length-1)%lb.ids.length;showLb()});
$("#lbn").addEventListener("click",()=>{lb.i=(lb.i+1)%lb.ids.length;showLb()});
$("#lb").addEventListener("click",e=>{if(e.target.id==="lb")closeLb()});
document.addEventListener("keydown",e=>{
  if($("#lb").hidden)return;
  if(e.key==="Escape")closeLb();
  else if(e.key==="ArrowLeft"&&lb.ids.length>1)$("#lbp").click();
  else if(e.key==="ArrowRight"&&lb.ids.length>1)$("#lbn").click();
});

function conv(){
  const v=num($("#cv").value),f=$("#cf").value,t=$("#ct").value;
  if(U[f][0]!==U[t][0]){$("#cr").textContent="Pick two units of the same type";return}
  $("#cr").textContent="= "+fmt(v*U[f][1]/U[t][1])+" "+t;
}
$("#cf").innerHTML=opts("cup");$("#ct").innerHTML=opts("ml");conv();

