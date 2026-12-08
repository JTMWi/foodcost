/* init: render now, then load saved recipes */
recipes=[];renderList();renderEd();
(async()=>{
  try{me=await window.ME;applyRole()}catch(e){}
  let saved=[];
  try{
    const c=window.claude;
    const [u,db]=c?await Promise.race([Promise.all([c.use("user"),c.use("db")]),new Promise(res=>setTimeout(()=>res([null,null]),10000))]):[null,null];
    const id=u?await u.id():null;
    if(db&&id){
      coll=db.collection("data/users/"+id);
      const snap=await Promise.race([coll.get(),new Promise((_,rej)=>setTimeout(()=>rej(new Error("t")),10000))]);
      snap.docs.forEach(d=>{if(d.id==="_prices"){const x=d.data()||{};book=x.book||{};groups=x.groups||{}}else if(d.id==="_vendors")vendors=(d.data()||{}).list||{};else if(d.id==="_menu"){const x=d.data()||{};menu=x.list||{};if(x.target)tgt=String(x.target);if(x.vat!=null)vatDef=String(x.vat)}else saved.push(d.data())});
    }
  }catch(e){coll=null}
  if(!coll){try{saved=JSON.parse(localStorage.getItem("rc:recipes")||"[]")}catch(e){saved=[]}}
  if(!coll){try{book=JSON.parse(localStorage.getItem("rc:prices")||"{}")}catch(e){book={}}try{groups=JSON.parse(localStorage.getItem("rc:groups")||"{}")}catch(e){groups={}}try{vendors=JSON.parse(localStorage.getItem("rc:vendors")||"{}")}catch(e){vendors={}}try{menu=JSON.parse(localStorage.getItem("rc:menu")||"{}")}catch(e){menu={}}try{tgt=localStorage.getItem("rc:mtgt")||tgt;vatDef=localStorage.getItem("rc:mvat")||vatDef}catch(e){}}
  snapPrices();fixGroups();renderDl();
  saved=saved.filter(r=>r&&r.id&&Array.isArray(r.items)).sort((a,b)=>(b.updated||0)-(a.updated||0));
  status(coll?"Saved to the server":"Saved on this device");
  recipes=cur&&!cur.updated?[cur,...saved]:[...recipes,...saved];renderList();
})();
