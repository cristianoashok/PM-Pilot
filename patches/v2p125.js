/* ===== p125: charter reading is done by code only, in every AI mode =====
   The AI never reads the charter. Every charter-reading call (the main read, the table classifier, the prose filler) is answered by code here,
   so full AI, document only and AI off give the same result for the same file. AI comes in only when the PM presses "Fill with AI" (gap fill). */
const P125={used:{},kinds:{}};
function p125CodeRead(input){ const s=String(input||"");
  if(/Classify each table/.test(s)) return {tables:[]};
  const i=s.indexOf("CHARTER TEXT:"); if(i<0) return {};
  const tx=s.slice(i+13).replace(/^\s*\n/,""); let o={};
  try{ o=aoBuildOut(aoFromText(tx).F)||{}; }catch(e){ try{ rlgAdd("error","code read: "+(e&&e.message)); }catch(x){} o={}; }
  Object.keys(o).filter(k=>/^__/.test(k)).forEach(k=>delete o[k]);
  return o; }
/* the lowest AI call: answer charter reading with code, never send it anywhere */
(function(){ const _a=aiAsk; aiAsk=async function(agent,prompt,opts){ if(agent==="charterin"){ const out=p125CodeRead(prompt), text=JSON.stringify(out); return {text,json:out,truncated:false,modelTierApplied:"code",provider:"code",model:"code"}; } return _a.apply(this,arguments); }; })();
/* reading is allowed in every mode, because it is code */
(function(){ const _a=aiAllows; aiAllows=function(key){ if(key==="charterin") return true; return _a.apply(this,arguments); }; })();
/* no saved AI readings: code reads the file fresh every time (fast and the same every time); the "read again / use the earlier read" pop-up still works */
(function(){ const _u=aicUsable; aicUsable=function(key){ if(key==="charterin") return false; return _u.apply(this,arguments); }; })();
try{ AIC_ASK.delete("charterin"); }catch(e){}
/* AI off with no AI host: reading still works (it needs no AI) */
(function(){ const _r=readCharter; readCharter=async function(){ let put=false; if(!sample){ sample=async()=>{ throw new Error("AI is off"); }; sample.__p125=true; put=true; } P125.reading=true;
  try{ return await _r.apply(this,arguments); } finally{ P125.reading=false; if(put&&sample&&sample.__p125) sample=null; } }; })();

/* ===== p125 stage 2: the reader understands more charters (general rules, not one document) ===== */
/* --- dates: the day/month order is decided once for the whole document --- */
P125.order=""; P125.forced=""; P125.ambig=false;
function p125DateOrder(text){ if(P125.forced) return P125.forced; let d=0,m=0,amb=0; String(text||"").replace(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{2}|\d{4})\b/g,(x,a,b)=>{ a=+a; b=+b; if(a>12&&b<=12) d++; else if(b>12&&a<=12) m++; else if(a<=12&&b<=12) amb++; return x; });
  P125.ambig=!d&&!m&&amb>0; return d>m?"dmy":m>d?"mdy":""; }
function p125Year(y){ y=String(y); if(y.length===4) return y; const n=+y; return String(n<70?2000+n:1900+n); }
(function(){ const _d=tbDate; tbDate=function(s){ const t=String(s||"").trim(); const m=t.match(/^(?:[A-Za-z]{3,9},?\s*)?(\d{1,2})[\/.](\d{1,2})[\/.](\d{2}|\d{4})\b/);
  if(m){ const a=+m[1], b=+m[2], y=p125Year(m[3]); let day,mon; const o=P125.order;
    if(a>12&&b<=12){ day=a; mon=b; } else if(b>12&&a<=12){ day=b; mon=a; } else if(o==="dmy"){ day=a; mon=b; } else if(o==="mdy"){ day=b; mon=a; } else return "";
    if(mon<1||mon>12||day<1||day>31) return ""; return y+"-"+String(mon).padStart(2,"0")+"-"+String(day).padStart(2,"0"); }
  return _d.apply(this,arguments); }; })();
(function(){ const _f=tbDateForms; tbDateForms=function(iso){ const r=_f.apply(this,arguments)||[]; const m=String(iso||"").match(/^(\d{4})-(\d{2})-(\d{2})$/); if(!m) return r; const y=m[1], yy=y.slice(2), mo=m[2], d=m[3];
  [d+"/"+mo+"/"+y,d+"/"+mo+"/"+yy,+d+"/"+(+mo)+"/"+yy,d+"."+mo+"."+y,mo+"/"+d+"/"+yy].forEach(x=>{ if(!r.includes(x)) r.push(x); }); return r; }; })();
(function(){ const _e=tbExtract; tbExtract=function(text){ P125.order=p125DateOrder(text); return _e.apply(this,arguments); }; })();

/* --- tables that continue on the next page are one table --- */
function p125Type(v){ v=String(v||"").trim(); if(!v) return "e"; if(/^\d{1,4}$/.test(v)) return "n"; if(/^\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}$|^\d{4}-\d{2}-\d{2}$/.test(v)) return "d"; if(/^[A-Z]{1,3}\d{0,3}$/.test(v)) return "c"; if(/^\$?[\d,.]+%?$/.test(v)) return "m"; return "t"; }
(function(){ const _p=tbParse; tbParse=function(text){ const T=_p.apply(this,arguments); const out=[];
  T.forEach(t=>{ const prev=out[out.length-1];
    if(prev&&t.headers.length===prev.headers.length&&/^Table \d+$/.test(t.name)&&prev.rows.length){
      const same=t.headers.every((h,i)=>tbN(h)===tbN(prev.headers[i]));
      const last=prev.rows[prev.rows.length-1], like=t.headers.filter((h,i)=>p125Type(h)!=="e"&&p125Type(h)===p125Type(last[i])).length;
      const seq=/^\d+$/.test(String(t.headers[0]).trim())&&/^\d+$/.test(String(last[0]||"").trim())&&+t.headers[0]===+last[0]+1;
      if(same){ prev.rows.push(...t.rows); prev.pages=(prev.pages||1)+1; return; }
      if(seq||(like>=Math.max(2,Math.ceil(t.headers.length*0.6))&&!t.headers.some(h=>/[a-z]{3,}/.test(h)&&tbKind([h])))){ prev.rows.push(t.headers.slice(),...t.rows); prev.pages=(prev.pages||1)+1; return; } }
    out.push(t); });
  out.forEach((t,i)=>{ t.index=i; }); return out; }; })();

/* --- which kind a table is: approval/review lists are not the team; resource lists are --- */
(function(){ const _k=tbKind; tbKind=function(H){ const h=H.map(tbN), has=re=>h.some(x=>re.test(x)); let k=_k.apply(this,arguments);
  const nameCol=has(/^(name|names|person|resource|resource name|team member|member|staff|staff member|full name)$/);
  if(k==="people"&&has(/\baction\b|approv|sign(ature|ed| off|-off)?\b|\breview(er|ed)?\b/)&&!has(/responsib/)) return "approvals";
  if(!k&&nameCol&&has(/^(acronym|initials|focus|engagement|allocation|fte|effort|department|unit|organi[sz]ation|email|e-mail|phone|availability|%|percent)$/)) return "people";
  if(!k&&H.length===2&&has(/^(settings?|field|item|attribute|key|property|parameter)$/)&&has(/^(values?|details?|description|information|entry)$/)) return "kv";
  return k; }; })();

/* --- risk columns by what they hold, so garbled or numbered headers still map --- */
const P125_LVL=v=>{ const t=String(v||"").trim().toLowerCase(); if(/^(vh|very high|h|high|major|severe|critical|[45])$/.test(t)) return "High"; if(/^(m|med|medium|moderate|3)$/.test(t)) return "Medium"; if(/^(vl|very low|l|low|minor|[12])$/.test(t)) return "Low"; return ""; };
const P125_STRAT=/^(mitigat\w*|avoid\w*|reduc\w*|accept\w*|transfer\w*|exploit\w*|enhanc\w*|share|sharing|escalat\w*|contingency)$/i;
(function(){ const _r=tbRead; tbRead=function(kind,T){ const out=_r.apply(this,arguments); try{
  if(kind==="people"){ const H=T.headers, hasRole=H.some(x=>ilTcol("people",x)==="role"||/role|position|responsib|title/.test(tbN(x)));
    if(!hasRole){ const fi=H.findIndex(x=>/^(focus|function|area|department|unit)$/.test(tbN(x))); out.forEach(p=>{ const mm=String(p._src||"").match(/row (\d+)$/), row=mm?T.rows[+mm[1]-1]:null; p.role=fi>=0&&row?tbCell(row,fi):""; }); } }
  if(kind==="risks"&&out.length){ const H=T.headers, rows=T.rows.filter(r=>r.some(Boolean)), n=H.length;
    const isLvl=i=>{ const v=rows.map(r=>tbCell(r,i)).filter(Boolean); return v.length>=Math.max(1,rows.length*0.6)&&v.every(x=>P125_LVL(x)); };
    const lv=[]; for(let i=0;i<n;i++) if(isLvl(i)) lv.push(i);
    const only=(re,not)=>H.findIndex((x,i)=>re.test(tbN(x))&&!(not&&not.test(tbN(x)))&&lv.includes(i));
    let li=only(/likelihood|probability/,/impact|severity/), ii=only(/impact|severity/,/likelihood|probability/);
    if(lv.length>=2){ if(li<0&&ii<0){ li=lv[0]; ii=lv[1]; } else if(li<0) li=lv.find(i=>i!==ii); else if(ii<0) ii=lv.find(i=>i!==li&&i>li)??lv.find(i=>i!==li); }
    else if(lv.length===1&&li<0&&ii<0){ li=-1; ii=-1; }
    const avgLen=i=>{ const v=rows.map(r=>tbCell(r,i)).filter(Boolean); return v.length?v.reduce((a,x)=>a+x.length,0)/v.length:0; };
    const strat=i=>{ const v=rows.map(r=>tbCell(r,i)).filter(Boolean); return v.length&&v.every(x=>P125_STRAT.test(x)); };
    const rc=H.findIndex(x=>/^risks?$|risk description|^description$|risk (title|name|event)/.test(tbN(x)));
    const okM=i=>i!==rc&&!strat(i)&&!lv.includes(i)&&avgLen(i)>12;
    let mi=H.findIndex((x,i)=>/mitigation|action|treatment|response plan|contingency/.test(tbN(x))&&okM(i)); if(mi<0) mi=H.findIndex((x,i)=>/details|plan|response/.test(tbN(x))&&okM(i));
    const oi=H.findIndex((x,i)=>/owner|responsible/.test(tbN(x))&&!lv.includes(i));
    const ii0=H.findIndex(x=>/^(id|#|no|ref)$/.test(tbN(x))); P125.used[T.name]=[ii0,rc>=0?rc:(ii0===0?1:0),li,ii,mi,oi].filter(i=>i>=0);
    out.forEach(x=>{ const mm=String(x._src||"").match(/row (\d+)$/), r=mm?T.rows[+mm[1]-1]:null; if(!r) return; if(li>=0) x.probability=P125_LVL(tbCell(r,li)); if(ii>=0) x.impact=P125_LVL(tbCell(r,ii)); if(mi>=0&&tbCell(r,mi)) x.mitigation=tbCell(r,mi); if(oi>=0) x.owner=tbCell(r,oi); }); } }catch(e){ try{ rlgAdd("error","p125 table read: "+(e&&e.message)); }catch(x){} }
  return out; }; })();

/* --- fields from "Label: value" tables and lines, using a charter word list (PMI, PM², PRINCE2, government charter guides) --- */
const P125_VOCAB={
  Project:["project title","project name","name of the project","name of project","project"],
  Sponsor:["project sponsor","sponsor","executive sponsor","project owner","project executive","senior responsible owner","sro"],
  Organization:["organization","organisation","agency","company","client","ministry","institution","department","division"],
  start:["project start date","start date","project start","planned start","planned start date","start"],
  end:["project end date","end date","project end","finish date","completion date","planned end","planned finish","planned end date","end"]};
function p125Labels(tx){ const kv={}; const put=(lab,v,src)=>{ const k=tbN(String(lab).replace(/:\s*$/,"")); v=String(v||"").trim(); if(k&&v&&!kv[k]) kv[k]={v,src}; };
  tbParse(tx).forEach(t=>{ const twoCol=t.headers.length===2, colon=t.rows.filter(r=>/:\s*$/.test(String(r[0]||"").trim())).length;
    if(tbKind(t.headers)==="kv"||(twoCol&&t.rows.length>=2&&colon>=t.rows.length*0.6)){ t.kv=true; t.rows.forEach(r=>put(r[0],r[1],t.name+": "+String(r[0]||"").replace(/:\s*$/,"").trim())); } });
  String(tx||"").split("\n").forEach(l=>{ if(/^TABLE \(columns:|\s\|\s/.test(l)) return; const m=l.match(/^\s*([A-Z][A-Za-z .&\/()’'-]{2,40}?)\s*:\s+(\S.{0,200})$/); if(m) put(m[1],m[2],"Line “"+m[1].trim()+":”"); });
  /* in a scan or photo: a label line ("Project Title:") and the words to its right on the same line, plus the lines under those words until the next label */
  if(P125.ocr&&P125.ocr.lines){ const L=P125.ocr.lines;
    L.forEach(l=>{ if(!/:\s*$/.test(l.text)||l.text.length>45) return; const lab=l.text.replace(/:\s*$/,""), h=l.h||10;
      const right=L.filter(o=>o!==l&&o.page===l.page&&Math.abs((o.y+o.h/2)-(l.y+h/2))<h*0.6&&o.x>l.x+l.w-2).sort((a,b)=>a.x-b.x); if(!right.length) return; const v0=right[0];
      const nextLab=L.filter(o=>o.page===l.page&&o!==l&&/:\s*$/.test(o.text)&&Math.abs(o.x-l.x)<h*2&&o.y>l.y+h*0.5).sort((a,b)=>a.y-b.y)[0], stop=nextLab?nextLab.y-h*0.3:l.y+h*4;
      const below=L.filter(o=>o.page===l.page&&o!==v0&&Math.abs(o.x-v0.x)<h*1.2&&o.y>v0.y+h*0.5&&o.y<stop).sort((a,b)=>a.y-b.y);
      put(lab,[v0,...below].map(o=>o.text).join(" "),"Page "+l.page+": “"+lab+":”"); }); }
  return kv; }
function p125Find(kv,field){ for(const w of P125_VOCAB[field]){ const k=tbN(w); if(kv[k]) return kv[k]; } return null; }
/* the organisation on a cover page: an institution line above the title */
(function(){ const _f=tbPdfFurniture; tbPdfFurniture=function(pages){ const r=_f.apply(this,arguments); try{ P125.cover=""; r.forEach((n,i)=>{ if(n&&n.kind==="cover"&&pages[i]){ P125.cover=tbPdfLines(pages[i].items,pages[i].view).filter(l=>n.ys.some(([y,t])=>Math.abs(l.y-y)<=t)).map(l=>l.text).join("\n"); } }); }catch(e){} return r; }; })();
function p125Cover(tx){ tx=(P125.cover?P125.cover+"\n":"")+String(tx||""); const L=String(tx||"").split("\n").map(x=>x.trim()).filter(Boolean).slice(0,30); const ti=L.findIndex(x=>/^project charter\b/i.test(x)); const top=ti>0?L.slice(0,ti):L.slice(0,8);
  const re=/\b(universit(y|ies|é|à|at|ad|ade|eit)|universidad|college|school|institute|city of|county of|town of|village of|state of|department|ministry|agency|council|authority|hospital|foundation|inc\.?|llc|ltd\.?|limited|corporation|corp\.?|company|gmbh|s\.a\.|plc)\b/i;
  const hit=top.find(x=>x.length<=90&&re.test(x)&&!/:$/.test(x)&&!/^TABLE \(columns:|\s\|\s|^[^:]{1,40}: /.test(x)); return hit||""; }
P125.src={};
(function(){ const _c=p125CodeRead; p125CodeRead=function(input){ const o=_c.apply(this,arguments); try{ const s=String(input||""), i=s.indexOf("CHARTER TEXT:"); if(i<0) return o; const tx=s.slice(i+13).replace(/^\s*\n/,"");
    P125.src={}; P125.vals={}; const ov=o.overview=o.overview||{}; const kv=p125Labels(tx);
    /* a project name is only taken from a label or the cover title, never from whatever line comes first */
    const first=tx.split("\n").map(x=>x.trim()).find(x=>x&&x.length<=120)||""; if(ov.project&&tbN(ov.project)===tbN(first.replace(/^#+\s*/,""))) ov.project="";
    const pr=p125Find(kv,"Project"); if(pr&&!/^project charter$/i.test(pr.v)){ ov.project=pr.v; P125.src.Project=pr.src; }
    if(!ov.project){ const L=tx.split("\n").map(x=>x.trim()).filter(Boolean).slice(0,30), ti=L.findIndex(x=>/^project charter$/i.test(x)); const c=ti>=0?L[ti+1]:""; if(c&&c.length<=160&&!/^(date|version|doc)/i.test(c)&&!/^\d/.test(c)){ ov.project=c; P125.src.Project="Cover page, under “Project Charter”"; } }
    const og=p125Find(kv,"Organization"); if(og){ ov.organization=og.v; P125.src.Organization=og.src; } else if(!ov.organization){ const c=p125Cover(tx); if(c){ ov.organization=c; P125.src.Organization="Cover page"; } }
    const sp=p125Find(kv,"Sponsor"); if(sp){ P125.sponsor={name:sp.v,label:sp.src}; } else P125.sponsor=null;
    P125.order=p125DateOrder(tx);
    const st=p125Find(kv,"start"), en=p125Find(kv,"end");
    if(st){ const d=tbDate(st.v); if(d){ o.project_start=d; P125.src.start=st.src; } }
    if(en){ const d=tbDate(en.v); if(d){ o.project_end=d; P125.src.end=en.src; } }
    if(!o.project_start||!o.project_end){ const ex=tbExtract(tx), M=(ex.lists.milestones||{}).items||[];
      const em=M.find(m=>/^(end|close|closure|completion|finish) of (the )?project$|^project (end|close|closure|completion|finish)$/i.test(String(m.name||"").trim())&&m.due);
      const sm=M.find(m=>/^(start|kick-?off) of (the )?project$|^project (start|kick-?off)( meeting)?$/i.test(String(m.name||"").trim())&&m.due);
      if(!o.project_end&&em){ o.project_end=em.due; P125.src.end=(em._table||"Milestones")+": “"+em.name+"”"; }
      if(!o.project_start&&sm){ o.project_start=sm.due; P125.src.start=(sm._table||"Milestones")+": “"+sm.name+"”"; } }
    Object.keys(P125.src).forEach(k=>{ P125.vals[k]=k==="start"?o.project_start:k==="end"?o.project_end:ov[k.toLowerCase()]; });
  }catch(e){ try{ rlgAdd("error","p125 labels: "+(e&&e.message)); }catch(x){} } return o; }; })();
/* after the tables are merged: mark label-read fields as read from the document, add the sponsor */
(function(){ const _c=callAgent; callAgent=async function(key,stage,input){ const res=await _c.apply(this,arguments);
  try{ if(key!=="charterin"||!res||!res.out||typeof input!=="string"||input.indexOf("CHARTER TEXT:")<0) return res; const o=res.out, A=o.__tb||(o.__tb={tables:[],lists:{},scalars:{},found:false});
    A.scalars=A.scalars||{}; A.scalarSrc=A.scalarSrc||{};
    const ov=o.overview=o.overview||{};
    ["Project","Organization","start","end"].forEach(k=>{ if(P125.src[k]&&P125.vals[k]){ A.scalars[k]="t"; A.scalarSrc[k]=P125.src[k]; if(k==="start") o.project_start=P125.vals[k]; else if(k==="end") o.project_end=P125.vals[k]; else ov[k.toLowerCase()]=P125.vals[k]; } });
    if(P125.sponsor){ const t=o.team=Array.isArray(o.team)?o.team:[]; let nm=P125.sponsor.name, title=""; const m=nm.match(/^([A-Z][\w'’.-]+(?: [A-Z][\w'’.-]+){1,3}),\s*(.+)$/); if(m){ nm=m[1]; title=m[2]; }
      if(!t.some(p=>/sponsor/i.test(p.role||""))&&!t.some(p=>tbN(p.name)===tbN(nm))) t.push({name:nm,role:"Sponsor"+(title?" ("+title+")":""),group:"Leadership",email:"",responsibility:""}); A.scalars.Sponsor="t"; A.scalarSrc.Sponsor=P125.sponsor.label; }
    A.dateOrder=P125.order; A.dateAsk=P125.ambig&&!P125.order;
  }catch(e){ try{ rlgAdd("error","p125 merge: "+(e&&e.message)); }catch(x){} } return res; }; })();
/* never fill a date from today or from a guess: no start in the document means no start */
(function(){ const _b=buildFromCharter; buildFromCharter=function(o,f){ const d=_b.apply(this,arguments); try{ const isD=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||""); if(o&&!isD(o.project_start)&&d.meta){ d.meta.project_start=""; if(d.overview&&d.overview.Timeline) d.overview.Timeline=""; } if(o&&!isD(o.project_end)&&d.meta){ d.meta.project_end=""; if(d.overview&&d.overview.Timeline) d.overview.Timeline=""; } }catch(e){} return d; }; })();
/* the cover page counts as part of the document when checking that a value is in it */
(function(){ const _s=p124Strip; p124Strip=function(out,text){ return _s.call(this,out,(P125.cover?P125.cover+"\n":"")+String(text||"")); }; })();
/* an objective written as a sentence: "The goal/objective/aim/purpose of this project is ..." (copied word for word) */
(function(){ const _c=p125CodeRead; p125CodeRead=function(input){ const o=_c.apply(this,arguments); try{ const s=String(input||""), i=s.indexOf("CHARTER TEXT:"); if(i<0) return o; const tx=s.slice(i+13); const ov=o.overview=o.overview||{};
  if(!String(ov.objective||"").trim()){ const flat=tx.replace(/\r/g,"").split(/\n{2,}/).map(p=>p.replace(/\s*\n\s*/g," ").trim()).join("\n");
    const m=flat.match(/(?:^|[.!?]\s+|\n)((?:The|Our)\s+(?:main\s+|overall\s+|primary\s+)?(?:goal|objective|aim|purpose)\s+of\s+(?:this|the)\s+project\s+is\s+[^.\n]{8,400}\.)/i);
    if(m){ ov.objective=m[1].trim(); P125.src.Objective="Sentence in the document"; P125.vals.Objective=ov.objective; } } }catch(e){} return o; }; })();
(function(){ const _c=callAgent; callAgent=async function(key,stage,input){ const res=await _c.apply(this,arguments); try{ if(key==="charterin"&&res&&res.out&&P125.vals&&P125.vals.Objective&&typeof input==="string"&&input.indexOf("CHARTER TEXT:")>=0){ const o=res.out, ov=o.overview=o.overview||{}; if(!String(ov.objective||"").trim()) ov.objective=P125.vals.Objective; const A=o.__tb; if(A){ A.scalars=A.scalars||{}; A.scalarSrc=A.scalarSrc||{}; A.scalars.Objective="t"; A.scalarSrc.Objective=P125.src.Objective; } } }catch(e){} return res; }; })();
/* a new file starts with no forced date order */
(function(){ const _r=readCharter; readCharter=async function(f){ if(f&&f.name) P125.forced=""; return _r.apply(this,arguments); }; })();

/* ===== review screen wording: everything is read by code now, so say what really happened ===== */
function p125ReviewWords(){ const S=pjUp, ev=document.querySelector("#suBody .surev"); if(!S||S.stage!=="review"||!ev) return; const tb=S.draft&&S.draft.meta&&S.draft.meta.tb;
  ev.querySelectorAll("*").forEach(el=>{ if(el.children.length) return; const t=el.textContent.trim();
    if(t==="Read by AI · not verified") el.textContent="Read from text · check it";
    else if(t==="No table found for this in the charter") el.textContent="Read from the text under the document's headings";
    else if(t==="Not found word for word in the charter text") el.textContent="Not found word for word in the document · check it";
    else if(/^Cover page|^Sentence in the document|^Line “/.test(t)){ const row=el.closest("tr,[role=row],.surow"); const b=row&&[...row.querySelectorAll("*")].find(x=>!x.children.length&&x.textContent.trim()==="Read from table"); if(b) b.textContent="Found in the document"; } });
  if(tb&&tb.dateAsk&&!ev.querySelector(".p125date")){ const bar=document.createElement("div"); bar.className="p125date"; bar.setAttribute("role","group"); bar.setAttribute("aria-label","Date order");
    bar.innerHTML=`<p><b>Which way does this document write dates?</b> Dates like 09/12/2023 could mean either, and the document doesn't show which. Dates stay empty until you choose.</p><div><button type="button" class="pp-btn" data-p125d="dmy">Day first (9 December 2023)</button><button type="button" class="pp-btn" data-p125d="mdy">Month first (September 12, 2023)</button></div>`;
    ev.prepend(bar); bar.querySelectorAll("[data-p125d]").forEach(b=>b.onclick=async()=>{ P125.forced=b.dataset.p125d; const T=S.text, n=S.filename; try{ actLog("chose the date order",b.dataset.p125d==="dmy"?"day first":"month first","setup"); }catch(e){} await readCharter(null,T,n); }); } }
(function(){ const _ru=renderUpload; renderUpload=function(){ const r=_ru.apply(this,arguments); try{ p125ReviewWords(); setTimeout(p125ReviewWords,0); }catch(e){} return r; }; })();

/* ===== p125 stage 3: everything in the document is accounted for ===== */
/* a table the PM points at a kind ("use as team") keeps that kind on every read of this file */
const p125HKey=H=>(H||[]).map(tbN).join("|");
(function(){ const _k=tbKind; tbKind=function(H){ const f=P125.kinds[p125HKey(H)]; if(f) return f==="none"?"":f; return _k.apply(this,arguments); }; })();
const P125_KIND_NAME={people:"team",scope:"in scope",out:"out of scope",milestones:"milestones",budget:"budget lines",risks:"risks",approvals:"approvals",kv:"label table"};
function p125ColsUsed(kind,T){ const H=T.headers||[]; if(P125.used[T.name]) return new Set(P125.used[T.name]); const u=new Set(), m=(re)=>H.forEach((h,i)=>{ if(re.test(tbN(h))) u.add(i); });
  if(kind==="people") m(/name|person|resource|member|role|position|responsib|title|focus|function|email|e mail|group/);
  if(kind==="milestones") m(/^(id|#|no|ref)$|milestone|name|event|date|due|deadline|when|target|owner|responsible|lead|approver|sign/);
  if(kind==="scope"||kind==="out") m(/area|item|name|scope|deliverable|workstream|description|detail|includes?|excluded|reason|owner|lead|date|due/);
  if(kind==="budget") m(/budget|line|item|description|expense|cost|amount|price|estimate|category|basis/);
  if(!u.size) H.forEach((h,i)=>u.add(i)); return u; }
function p125Account(){ const S=pjUp, tb=S&&S.draft&&S.draft.meta&&S.draft.meta.tb, ev=document.querySelector("#suBody .surev"); if(!S||S.stage!=="review"||!tb||!ev||ev.querySelector(".p125acc")) return;
  const all=tbParse(S.text||""), used=new Set(["people","scope","out","milestones","budget","risks","success"]), items=[];
  all.forEach(T=>{ const k=tbKind(T.headers), rows=T.rows.filter(r=>r.some(Boolean)).length, cols=T.headers.join(" · ");
    if(k==="kv"||T.kv||(T.headers.length===2&&T.rows.filter(r=>/:\s*$/.test(String(r[0]||"").trim())).length>=T.rows.length*0.6&&T.rows.length>=2)){
      const usedLabels=Object.values(P125.src||{}).filter(x=>String(x).indexOf(T.name+": ")===0).map(x=>tbN(String(x).slice(T.name.length+2)));
      if(P125.sponsor&&String(P125.sponsor.label).indexOf(T.name+": ")===0) usedLabels.push(tbN(P125.sponsor.label.slice(T.name.length+2)));
      const left=T.rows.filter(r=>r[0]&&!usedLabels.includes(tbN(String(r[0]).replace(/:\s*$/,"")))).map(r=>String(r[0]).replace(/:\s*$/,"").trim()+": "+String(r[1]||"").trim());
      if(left.length) items.push({T,kind:"kv",text:`${left.length} of ${rows} lines not used`,rowsList:left}); return; }
    if(!used.has(k)){ items.push({T,kind:k,text:`${rows} row${rows===1?"":"s"} · columns: ${cols}${k==="approvals"?" · looks like an approval or review list":""}`,pick:true}); return; }
    if(k==="success") return;
    const L=tb.lists&&tb.lists[k], got=L?L.rows.filter(r=>String(r.src||"").indexOf(T.name+",")===0).length:0;
    const cu=p125ColsUsed(k,T), unusedCols=T.headers.filter((h,i)=>!cu.has(i)&&String(h).trim());
    const parts=[]; if(got<rows) parts.push(`${rows-got} of ${rows} rows not read`); if(unusedCols.length) parts.push(`columns not used: ${unusedCols.join(", ")}`);
    if(parts.length) items.push({T,kind:k,text:`read as ${P125_KIND_NAME[k]||k} · ${parts.join(" · ")}`,pick:got<rows}); });
  const box=document.createElement("section"); box.className="p125acc"; box.setAttribute("aria-label","From the document, not used");
  if(!items.length){ box.innerHTML=`<h4>From the document</h4><p class="hint">Every table and every row in the document was used.</p>`; }
  else { box.innerHTML=`<h4>From the document, not used <span class="hint">Nothing here is lost. Check each one, and point a table at what it is if PM Pilot didn't recognise it.</span></h4><ul></ul>`;
    const ul=box.querySelector("ul"); items.forEach((it,i)=>{ const li=document.createElement("li");
      const opts=`<option value="">Choose…</option>`+Object.entries({people:"Team",milestones:"Milestones",risks:"Risks",success:"Success criteria",scope:"In scope",out:"Out of scope",budget:"Budget lines",none:"Leave out"}).map(([v,l])=>`<option value="${v}">${l}</option>`).join("");
      li.innerHTML=`<b>${esc(it.T.name)}</b> <span>${esc(it.text)}</span>${it.rowsList?`<details><summary>See the lines</summary><ul class="p125rows">${it.rowsList.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></details>`:""}${it.pick?`<span class="p125use"><label>Use as <select data-p125k="${i}" aria-label="Use ${esc(it.T.name)} as">${opts}</select></label><button type="button" class="pp-btn pp-btn--sm" data-p125u="${i}">Use</button></span>`:""}`;
      ul.appendChild(li); });
    box.querySelectorAll("[data-p125u]").forEach(b=>b.onclick=async()=>{ const it=items[+b.dataset.p125u], sel=box.querySelector(`[data-p125k="${b.dataset.p125u}"]`); if(!sel.value){ sel.focus(); return; } P125.kinds[p125HKey(it.T.headers)]=sel.value; try{ actLog("pointed a table at a kind",it.T.name+" → "+sel.value,"setup"); }catch(e){} await readCharter(null,S.text,S.filename); }); }
  const after=ev.querySelector(".tbmsgs")||ev.querySelector(".surrows"); if(after) after.insertAdjacentElement("afterend",box); else ev.appendChild(box); }
(function(){ const _ru=renderUpload; renderUpload=function(){ const r=_ru.apply(this,arguments); try{ p125Account(); setTimeout(p125Account,0); }catch(e){ console.error(e); } return r; }; })();
(function(){ const _r=readCharter; readCharter=async function(f){ if(f&&f.name){ P125.kinds={}; P125.used={}; } return _r.apply(this,arguments); }; })();

/* ===== p125 stage 4: built-in text recognition (OCR) for scanned pages, photocopies and photos =====
   PaddleOCR PP-OCRv4 models (Apache-2.0) run in the browser with ONNX Runtime Web (MIT), single-threaded, loaded only when a page has no text.
   Nothing leaves the machine. Every recognised line keeps its confidence; unsure lines are never taken as read (see the review screen). */
const P125_OCR={};
async function p125OcrLoad(){ if(P125_OCR.ready) return P125_OCR; if(P125_OCR.loading) return P125_OCR.loading;
  P125_OCR.loading=(async()=>{ const ort=await import(pmpVendorUrl("ocr/ort.wasm.min.mjs")); ort.env.wasm.wasmPaths=new URL("vendor/ocr/",document.baseURI).href; ort.env.wasm.numThreads=1; ort.env.wasm.proxy=false;
    /* the model files come as .onnx (standalone) or as base64 text (.onnx.b64.txt, for hosts that only serve text and web types) */
    const get=async n=>{ let r=null; try{ r=await fetch(pmpVendorUrl("ocr/"+n)); }catch(e){ r=null; } if(r&&r.ok&&!/text\/html/.test(r.headers.get("content-type")||"")) return new Uint8Array(await r.arrayBuffer());
      if(/\.onnx$/.test(n)){ const b=await fetch(pmpVendorUrl("ocr/"+n+".b64.txt")); if(b.ok){ const t=(await b.text()).replace(/\s+/g,""), bin=atob(t), u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return u; } }
      throw new Error("couldn't load the text recognition files ("+n+")"); };
    const opt={executionProviders:["wasm"],graphOptimizationLevel:"all"};
    P125_OCR.det=await ort.InferenceSession.create(await get("det.onnx"),opt);
    P125_OCR.rec=await ort.InferenceSession.create(await get("rec.onnx"),opt);
    P125_OCR.cls=await ort.InferenceSession.create(await get("cls.onnx"),opt);
    const keys=new TextDecoder().decode(await get("keys.txt")).split(/\r?\n/); while(keys.length&&keys[keys.length-1]==="") keys.pop(); P125_OCR.dict=[...keys," "];
    P125_OCR.ort=ort; P125_OCR.ready=true; return P125_OCR; })();
  try{ return await P125_OCR.loading; }catch(e){ P125_OCR.loading=null; throw e; } }
function p125Canvas(w,h){ const c=document.createElement("canvas"); c.width=Math.max(1,Math.round(w)); c.height=Math.max(1,Math.round(h)); return c; }
/* planar BGR tensor from a canvas region, resized to w x h */
function p125Tensor(src,sx,sy,sw,sh,w,h,mode){ const c=p125Canvas(w,h), g=c.getContext("2d",{willReadFrequently:true}); g.fillStyle="#fff"; g.fillRect(0,0,w,h); g.drawImage(src,sx,sy,sw,sh,0,0,w,h); const d=g.getImageData(0,0,w,h).data, n=w*h, f=new Float32Array(3*n);
  const M=[0.406,0.456,0.485], S=[0.225,0.224,0.229];
  for(let i=0;i<n;i++){ const r=d[i*4]/255, gg=d[i*4+1]/255, b=d[i*4+2]/255;
    if(mode==="det"){ f[i]=(b-M[0])/S[0]; f[n+i]=(gg-M[1])/S[1]; f[2*n+i]=(r-M[2])/S[2]; } else { f[i]=(b-0.5)/0.5; f[n+i]=(gg-0.5)/0.5; f[2*n+i]=(r-0.5)/0.5; } }
  return new P125_OCR.ort.Tensor("float32",f,[1,3,h,w]); }
/* text regions: DB probability map -> connected regions -> boxes (in source pixels) */
async function p125Detect(src,maxSide){ const W=src.width, H=src.height, sc=Math.min(1,(maxSide||1600)/Math.max(W,H)); const w=Math.max(32,Math.ceil(W*sc/32)*32), h=Math.max(32,Math.ceil(H*sc/32)*32);
  const t=p125Tensor(src,0,0,W,H,w,h,"det"), o=await P125_OCR.det.run({[P125_OCR.det.inputNames[0]]:t}), out=o[P125_OCR.det.outputNames[0]], p=out.data, mh=out.dims[2], mw=out.dims[3];
  const lab=new Int32Array(mw*mh), boxes=[], q=new Int32Array(mw*mh); let id=0;
  for(let s=0;s<mw*mh;s++){ if(p[s]<=0.3||lab[s]) continue; id++; let qh=0,qt=0; q[qt++]=s; lab[s]=id; let x0=1e9,y0=1e9,x1=-1,y1=-1,sum=0,cnt=0;
    while(qh<qt){ const k=q[qh++], x=k%mw, y=(k/mw)|0; sum+=p[k]; cnt++; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;
      if(x>0&&!lab[k-1]&&p[k-1]>0.3){ lab[k-1]=id; q[qt++]=k-1; } if(x<mw-1&&!lab[k+1]&&p[k+1]>0.3){ lab[k+1]=id; q[qt++]=k+1; }
      if(y>0&&!lab[k-mw]&&p[k-mw]>0.3){ lab[k-mw]=id; q[qt++]=k-mw; } if(y<mh-1&&!lab[k+mw]&&p[k+mw]>0.3){ lab[k+mw]=id; q[qt++]=k+mw; } }
    const bw=x1-x0+1, bh=y1-y0+1; if(cnt<6||Math.min(bw,bh)<3||sum/cnt<0.55) continue;
    const d=(bw*bh*1.6)/(2*(bw+bh)); const fx=W/w, fy=H/h;
    boxes.push({x:Math.max(0,(x0-d)*fx),y:Math.max(0,(y0-d)*fy),w:Math.min(W,(x1+d+1)*fx)-Math.max(0,(x0-d)*fx),h:Math.min(H,(y1+d+1)*fy)-Math.max(0,(y0-d)*fy),score:sum/cnt}); }
  return boxes; }
/* read one region: CTC greedy decode, with the mean confidence of the kept characters */
/* many regions at once: same height, padded to the widest in the batch (much faster than one by one) */
async function p125RecognizeBatch(src,boxes,onStep){ const out=new Array(boxes.length), idx=boxes.map((b,i)=>i).sort((a,b)=>(boxes[a].w/boxes[a].h)-(boxes[b].w/boxes[b].h)); const N=12;
  for(let s=0;s<idx.length;s+=N){ const part=idx.slice(s,s+N), ws=part.map(i=>Math.max(16,Math.min(1600,Math.round(48*boxes[i].w/Math.max(1,boxes[i].h))))), W=Math.max(...ws), H=48, n=part.length, f=new Float32Array(n*3*H*W);
    part.forEach((bi,k)=>{ const b=boxes[bi], w=ws[k], c=p125Canvas(w,H), g=c.getContext("2d",{willReadFrequently:true}); g.drawImage(src,b.x,b.y,b.w,b.h,0,0,w,H); const d=g.getImageData(0,0,w,H).data, base=k*3*H*W;
      for(let y=0;y<H;y++) for(let x=0;x<w;x++){ const o=(y*w+x)*4, q=y*W+x; f[base+q]=(d[o+2]/255-0.5)/0.5; f[base+H*W+q]=(d[o+1]/255-0.5)/0.5; f[base+2*H*W+q]=(d[o]/255-0.5)/0.5; } });
    const o=await P125_OCR.rec.run({[P125_OCR.rec.inputNames[0]]:new P125_OCR.ort.Tensor("float32",f,[n,3,H,W])}), t=o[P125_OCR.rec.outputNames[0]], T=t.dims[1], C=t.dims[2];
    part.forEach((bi,k)=>{ out[bi]=p125Decode(t.data.subarray(k*T*C,(k+1)*T*C),Math.round(T*ws[k]/W),C); }); if(onStep) onStep(Math.min(idx.length,s+N),idx.length); }
  return out; }
function p125Decode(d,T,C){ const D=P125_OCR.dict; let s="", last=0, cs=0, cn=0; const ch=[];
  for(let i=0;i<T;i++){ let mi=0, mv=-1; for(let c=0;c<C;c++){ const v=d[i*C+c]; if(v>mv){ mv=v; mi=c; } } if(mi!==0&&mi!==last){ ch.push({c:D[mi-1]||"",t:i}); cs+=mv; cn++; } last=mi; }
  const gaps=[]; for(let i=1;i<ch.length;i++) if(ch[i].c!==" "&&ch[i-1].c!==" ") gaps.push(ch[i].t-ch[i-1].t); const med=gaps.length?gaps.slice().sort((a,b)=>a-b)[Math.floor(gaps.length/2)]:0;
  for(let i=0;i<ch.length;i++) s+=ch[i].c; void med;
  return {text:s.replace(/\s+/g," ").trim(),conf:cn?cs/cn:0}; }
/* is a region upside down? (the PaddleOCR direction model) */
async function p125Flipped(src,boxes){ const pick=boxes.filter(b=>b.w>b.h*3).slice(0,12); if(!pick.length) return false; let up=0, down=0;
  for(const b of pick){ const t=p125Tensor(src,b.x,b.y,b.w,b.h,192,48,"rec"); const o=await P125_OCR.cls.run({[P125_OCR.cls.inputNames[0]]:t}), d=o[P125_OCR.cls.outputNames[0]].data; if(d[1]>d[0]) down++; else up++; } return down>up; }
function p125Rotate(src,deg){ const r=deg*Math.PI/180, s=Math.abs(Math.sin(r)), c=Math.abs(Math.cos(r)), W=src.width, H=src.height, nw=Math.round(W*c+H*s), nh=Math.round(W*s+H*c); const cv=p125Canvas(nw,nh), g=cv.getContext("2d");
  g.fillStyle="#fff"; g.fillRect(0,0,nw,nh); g.translate(nw/2,nh/2); g.rotate(r); g.drawImage(src,-W/2,-H/2); return cv; }
/* small tilt: the angle that makes text rows line up best (projection profile on a small copy) */
function p125Skew(src){ const sc=Math.min(1,900/src.width), w=Math.round(src.width*sc), h=Math.round(src.height*sc), c=p125Canvas(w,h), g=c.getContext("2d",{willReadFrequently:true}); g.fillStyle="#fff"; g.fillRect(0,0,w,h); g.drawImage(src,0,0,w,h);
  const d=g.getImageData(0,0,w,h).data, pts=[]; for(let y=0;y<h;y+=1) for(let x=0;x<w;x+=2){ const k=(y*w+x)*4; if(d[k]+d[k+1]+d[k+2]<360) pts.push(x,y); } if(pts.length<200) return 0;
  let best=0, bv=-1; for(let a=-8;a<=8.001;a+=0.25){ const r=a*Math.PI/180, sn=Math.sin(r), cs=Math.cos(r), bins=new Float64Array(h*2+10); for(let i=0;i<pts.length;i+=2){ const yy=Math.round(-pts[i]*sn+pts[i+1]*cs)+h; if(yy>=0&&yy<bins.length) bins[yy]++; } let v=0; for(let i=1;i<bins.length;i++){ const dd=bins[i]-bins[i-1]; v+=dd*dd; } if(v>bv){ bv=v; best=a; } }
  return Math.abs(best)<0.3?0:best; }
/* a phone photo: find the bright page in the picture and flatten it to a rectangle */
function p125Flatten(src){ const sc=Math.min(1,600/Math.max(src.width,src.height)), w=Math.round(src.width*sc), h=Math.round(src.height*sc), c=p125Canvas(w,h), g=c.getContext("2d",{willReadFrequently:true}); g.drawImage(src,0,0,w,h);
  const d=g.getImageData(0,0,w,h).data, L=new Uint8Array(w*h); let sum=0; for(let i=0;i<w*h;i++){ const v=(d[i*4]+d[i*4+1]+d[i*4+2])/3; L[i]=v; sum+=v; }
  const hist=new Array(256).fill(0); L.forEach(v=>hist[v]++); let tot=w*h, sB=0, wB=0, mx=0, th=128; const sAll=hist.reduce((a,v,i)=>a+v*i,0); for(let t=0;t<256;t++){ wB+=hist[t]; if(!wB) continue; const wF=tot-wB; if(!wF) break; sB+=t*hist[t]; const mB=sB/wB, mF=(sAll-sB)/wF, between=wB*wF*(mB-mF)*(mB-mF); if(between>mx){ mx=between; th=t; } }
  const bright=new Uint8Array(w*h); for(let i=0;i<w*h;i++) bright[i]=L[i]>th?1:0;
  const seen=new Uint8Array(w*h); let bestA=0, bestPts=null; const q=new Int32Array(w*h);
  for(let s=0;s<w*h;s++){ if(!bright[s]||seen[s]) continue; let qh=0,qt=0; q[qt++]=s; seen[s]=1; const pts=[]; while(qh<qt){ const k=q[qh++], x=k%w, y=(k/w)|0; pts.push(k); [[x>0,k-1],[x<w-1,k+1],[y>0,k-w],[y<h-1,k+w]].forEach(([ok,n])=>{ if(ok&&bright[n]&&!seen[n]){ seen[n]=1; q[qt++]=n; } }); } if(pts.length>bestA){ bestA=pts.length; bestPts=pts; } }
  if(!bestPts||bestA<w*h*0.2||bestA>w*h*0.97) return null;
  let tl=null,tr=null,br=null,bl=null; bestPts.forEach(k=>{ const x=k%w, y=(k/w)|0; if(!tl||x+y<tl[0]+tl[1]) tl=[x,y]; if(!br||x+y>br[0]+br[1]) br=[x,y]; if(!tr||x-y>tr[0]-tr[1]) tr=[x,y]; if(!bl||y-x>bl[1]-bl[0]) bl=[x,y]; });
  const inv=1/sc, P=[tl,tr,br,bl].map(p=>[p[0]*inv,p[1]*inv]); const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]); const ow=Math.round(Math.max(dist(P[0],P[1]),dist(P[3],P[2]))), oh=Math.round(Math.max(dist(P[0],P[3]),dist(P[1],P[2])));
  if(ow<200||oh<200) return null; const near=P.every((p,i)=>dist(p,[[0,0],[src.width,0],[src.width,src.height],[0,src.height]][i])<Math.max(src.width,src.height)*0.02); if(near) return null;
  /* homography from the output rectangle to the four corners, applied pixel by pixel */
  const A=[], B=[]; const dst=[[0,0],[ow,0],[ow,oh],[0,oh]]; for(let i=0;i<4;i++){ const [x,y]=dst[i], [u,v]=P[i]; A.push([x,y,1,0,0,0,-u*x,-u*y]); B.push(u); A.push([0,0,0,x,y,1,-v*x,-v*y]); B.push(v); }
  const n=8, M=A.map((r,i)=>[...r,B[i]]); for(let i=0;i<n;i++){ let p=i; for(let r=i+1;r<n;r++) if(Math.abs(M[r][i])>Math.abs(M[p][i])) p=r; [M[i],M[p]]=[M[p],M[i]]; const dv=M[i][i]; if(Math.abs(dv)<1e-12) return null; for(let c=i;c<=n;c++) M[i][c]/=dv; for(let r=0;r<n;r++){ if(r===i) continue; const f=M[r][i]; for(let c=i;c<=n;c++) M[r][c]-=f*M[i][c]; } }
  const hm=M.map(r=>r[n]); const sc2=Math.min(1,2400/Math.max(ow,oh)), OW=Math.round(ow*sc2), OH=Math.round(oh*sc2);
  const sg=p125Canvas(src.width,src.height).getContext("2d",{willReadFrequently:true}); sg.drawImage(src,0,0); const sd=sg.getImageData(0,0,src.width,src.height).data;
  const out=p125Canvas(OW,OH), og=out.getContext("2d"), od=og.createImageData(OW,OH);
  for(let y=0;y<OH;y++) for(let x=0;x<OW;x++){ const X=x/sc2, Y=y/sc2, den=hm[6]*X+hm[7]*Y+1, u=Math.round((hm[0]*X+hm[1]*Y+hm[2])/den), v=Math.round((hm[3]*X+hm[4]*Y+hm[5])/den), o=(y*OW+x)*4;
    if(u>=0&&v>=0&&u<src.width&&v<src.height){ const s=(v*src.width+u)*4; od.data[o]=sd[s]; od.data[o+1]=sd[s+1]; od.data[o+2]=sd[s+2]; } else { od.data[o]=od.data[o+1]=od.data[o+2]=255; } od.data[o+3]=255; }
  og.putImageData(od,0,0); return out; }
/* table rules drawn in the picture: long dark horizontal and vertical runs */
function p125Rules(src,textH){ const W=src.width, H=src.height, g=src.getContext("2d",{willReadFrequently:true}), d=g.getImageData(0,0,W,H).data, dark=new Uint8Array(W*H);
  /* light grey table rules count too: "dark" is relative to the paper's own brightness */
  const smp=[]; for(let i=0;i<W*H;i+=97) smp.push((d[i*4]+d[i*4+1]+d[i*4+2])/3); smp.sort((a,b)=>a-b); const paper=smp[Math.floor(smp.length*0.6)]||255, th=Math.min(215,paper-35)*3;
  for(let i=0;i<W*H;i++) dark[i]=(d[i*4]+d[i*4+1]+d[i*4+2])<th?1:0;
  const R=[], minH=Math.max(W*0.08,(textH||20)*5), minV=Math.max(24,(textH||20)*1.8);
  for(let y=0;y<H;y++){ let x=0; while(x<W){ if(!dark[y*W+x]){ x++; continue; } let e=x; while(e<W&&(dark[y*W+e]||(e+1<W&&dark[y*W+e+1])||(e+2<W&&dark[y*W+e+2]))) e++; if(e-x>=minH) R.push({h:1,x0:x,x1:e,y0:y,y1:y+1}); x=e+1; } }
  for(let x=0;x<W;x++){ let y=0; while(y<H){ if(!dark[y*W+x]){ y++; continue; } let e=y; while(e<H&&(dark[e*W+x]||(e+1<H&&dark[(e+1)*W+x])||(e+2<H&&dark[(e+2)*W+x]))) e++; if(e-y>=minV) R.push({h:0,x0:x,x1:x+1,y0:y,y1:e}); y=e+1; } }
  /* merge the rows of one thick line into one thin rule */
  const merged=[]; R.sort((a,b)=>a.h-b.h||(a.h?a.y0-b.y0||a.x0-b.x0:a.x0-b.x0||a.y0-b.y0)).forEach(r=>{ const m=merged.find(q=>q.h===r.h&&(r.h?Math.abs(q.y1-r.y0)<=1&&Math.abs(q.x0-r.x0)<8&&Math.abs(q.x1-r.x1)<8:Math.abs(q.x1-r.x0)<=1&&Math.abs(q.y0-r.y0)<8&&Math.abs(q.y1-r.y1)<8)); if(m){ if(r.h) m.y1=r.y1; else m.x1=r.x1; } else merged.push({...r}); });
  return merged; }
/* OCR one picture into pdf.js-like text items and table rules, in page units (view) */
async function p125OcrPage(img,view,onMsg){ await p125OcrLoad(); let src=img;
  if(!view){ const f=p125Flatten(src); if(f){ src=f; P125.notes.push("flattened a photo"); } }
  let boxes=await p125Detect(src,960); if(!boxes.length) return {items:[],rules:[],lines:[],src};
  const tall=boxes.filter(b=>b.h>b.w*1.6).length, wide=boxes.filter(b=>b.w>b.h*1.6).length; if(tall>wide*1.5&&tall>=5){ src=p125Rotate(src,90); boxes=await p125Detect(src,960); }
  if(await p125Flipped(src,boxes)){ src=p125Rotate(src,180); }
  const sk=p125Skew(src); if(sk) src=p125Rotate(src,-sk);
  boxes=await p125Detect(src,1600);
  if(src===img){ const c=p125Canvas(img.width,img.height); c.getContext("2d").drawImage(img,0,0); src=c; }
  boxes.sort((a,b)=>a.y-b.y||a.x-b.x); const rs=await p125RecognizeBatch(src,boxes,(k,t)=>{ if(onMsg) onMsg(k,t); });
  const lines=[]; boxes.forEach((b,i)=>{ const r=rs[i]; if(r&&r.text) lines.push({...b,text:r.text,conf:r.conf}); });
  const vw=view?view[2]-view[0]:src.width*0.75, vh=view?view[3]-view[1]:src.height*0.75, s=vw/src.width, sy=vh/src.height;
  lines.forEach(l=>{ l.vx=l.x*s; l.vy=l.y*sy; l.vw=l.w*s; l.vh=l.h*sy; });
  const items=lines.map(l=>({str:l.text,transform:[l.h*sy*0.7,0,0,l.h*sy*0.7,l.x*s,vh-(l.y+l.h*0.82)*sy],width:l.w*s,height:l.h*sy*0.7,hasEOL:false,__conf:l.conf}));
  const th=lines.length?lines.map(l=>l.h).sort((a,b)=>a-b)[Math.floor(lines.length/2)]:20;
  /* a thin run is one rule; a thick band (a shaded header row) gives a rule at each edge */
  const rules=[]; p125Rules(src,th).forEach(r=>{ if(r.h){ const ys=(r.y1-r.y0)>4?[r.y0,r.y1]:[(r.y0+r.y1)/2]; ys.forEach(y=>rules.push({x0:r.x0*s,x1:r.x1*s,y0:vh-y*sy-0.4,y1:vh-y*sy+0.4})); } else { const xs=(r.x1-r.x0)>4?[r.x0,r.x1]:[(r.x0+r.x1)/2]; xs.forEach(x=>rules.push({x0:x*s-0.4,x1:x*s+0.4,y0:vh-r.y1*sy,y1:vh-r.y0*sy})); } });
  return {items,rules,lines,src,view:[0,0,vw,vh]}; }
P125.notes=[];
/* PDF reading with OCR for pages that are pictures (the rest of the reading is unchanged) */
P125.ocr=null;
/* only grids that look like real tables: two or more columns, a fair width, away from the picture's edge */
function p125Grids(rules,view){ const W=view[2]-view[0]; return tbPdfGrids(rules).filter(G=>G.x.length>=3&&G.y.length>=3&&(G.box.x1-G.box.x0)>=W*0.25&&G.box.x0>=W*0.03&&G.box.x1<=W*0.97); }
async function p125RenderPage(pg,maxH){ const v1=pg.getViewport({scale:1}), sc=Math.min(3,(maxH||2200)/v1.height), vp=pg.getViewport({scale:sc}), c=p125Canvas(vp.width,vp.height), g=c.getContext("2d"); g.fillStyle="#fff"; g.fillRect(0,0,c.width,c.height); await pg.render({canvasContext:g,viewport:vp}).promise; return c; }
function p125Msg(t){ try{ if(pjUp&&pjUp.stage==="reading"){ pjUp.msg=t; const el=document.querySelector("#suBody [role=status], #suBody .sumsg, #suBody .v7msg"); if(el) el.textContent=t; else renderUpload(); } }catch(e){} }
(function(){ const _f=fileText; fileText=async function(f){ const n=String(f&&f.name||"").toLowerCase(); P125.ocr=null; P125.notes=[];
  if(/\.(png|jpe?g|webp|gif|bmp|heic|heif|tiff?)$/.test(n)||/^image\//.test(String(f&&f.type||""))) return p125ImageText(f);
  if(!n.endsWith(".pdf")||typeof pmpPdfOpen!=="function") return _f.apply(this,arguments);
  let doc; try{ doc=await pmpPdfOpen(new Uint8Array(await f.arrayBuffer())); }catch(e){ if(e&&/password/i.test(String(e.name||e.message))) return p125PdfPassword(f); return _f.apply(this,arguments); }
  const pgs=[], pics=[]; for(let p=1;p<=doc.numPages;p++){ const pg=await doc.getPage(p), tc=await pg.getTextContent(); pgs.push({n:p,pg,items:tc.items,view:pg.view}); const chars=tc.items.reduce((a,x)=>a+String(x.str||"").trim().length,0); if(chars<12) pics.push(p); }
  if(!pics.length) return _f.apply(this,arguments);
  /* some pages are pictures: recognise their text, then read the whole document the usual way */
  const ocr={pages:[],lines:[]}; let done=0;
  try{ await p125OcrLoad(); }catch(e){ try{ rlgAdd("error","text recognition couldn't start: "+(e&&e.message)); }catch(x){} throw Object.assign(new Error(`${pics.length===1?"Page "+pics[0]+" is a scanned picture":"Pages "+pics.join(", ")+" are scanned pictures"}, and PM Pilot's built-in text recognition couldn't start here (${e&&e.message||e}). Upload a text PDF or Word version, or use the guided form and fill it from the scan.`),{pmpGate:true}); }
  for(const p of pics){ const P=pgs[p-1]; p125Msg(`Page ${p} is a scanned picture. Recognising its text (${++done} of ${pics.length})…`);
    const img=await p125RenderPage(P.pg,2200); const r=await p125OcrPage(img,P.pg.view,(k,t)=>p125Msg(`Page ${p} is a scanned picture. Recognising its text: ${Math.round(k/t*100)}% (${done} of ${pics.length})…`));
    P.items=r.items; P.rules=r.rules; ocr.pages.push(p); r.lines.forEach(l=>ocr.lines.push({page:p,text:l.text,conf:l.conf,x:l.vx,y:l.vy,w:l.vw,h:l.vh}));
    try{ ocr.img=ocr.img||{}; ocr.view=ocr.view||{}; ocr.img[p]=r.src.toDataURL("image/jpeg",0.72); ocr.view[p]=[P.view[2]-P.view[0],P.view[3]-P.view[1]]; }catch(e){} }
  const furn=tbPdfFurniture(pgs), removed={furniture:0,contents:0,cover:[],blank:[],toc:0}, pageOffsets=[]; let all="", carry=null, pend=null;
  for(let p=1;p<=doc.numPages;p++){ pageOffsets.push(all.length); const P=pgs[p-1], note=furn[p-1];
    removed.furniture+=note.furniture; removed.toc+=note.toc; if(note.kind==="cover") removed.cover.push(p); if(note.kind==="blank") removed.blank.push(p); if(note.kind==="contents") removed.contents++;
    const items=tbDropItems(P.items,note), grids=P.rules?p125Grids(P.rules,P.view):tbPdfGrids(await tbPdfRects(P.pg)), r=tbPdfPageR(items,carry,P.view,grids,pend); carry=r.carry; pend=r.pend; all+=(r.flush||"")+r.text+"\n"; if(!carry) all+="\n"; }
  if(pend) all+=tbTableText(pend.T)+"\n"; if(carry&&carry.T) all+=tbTableText(carry.T)+"\n";
  PMP_DOC={name:f.name,kind:"pdf",text:all,pageOffsets,pages:doc.numPages,file:f,removed,ocr:ocr.pages}; P125.ocr=ocr; return all; }; })();
/* a photo or scan as an image file */
async function p125ImageText(f){ let blob=f; const n=String(f.name||"").toLowerCase();
  if(/\.(heic|heif)$/.test(n)||/heic|heif/.test(String(f.type||""))){ try{ blob=await p125Heic(f); }catch(e){ throw new Error("PM Pilot couldn't open that iPhone photo (HEIC). Save it as JPG or PNG and upload it again."); } }
  let bmp; try{ bmp=await createImageBitmap(blob); }catch(e){ throw new Error("PM Pilot couldn't open that picture. Save it as JPG or PNG and upload it again."); }
  const c=p125Canvas(bmp.width,bmp.height); c.getContext("2d").drawImage(bmp,0,0); p125Msg("Recognising the text in the picture…");
  const r=await p125OcrPage(c,null,(k,t)=>p125Msg(`Recognising the text in the picture: ${Math.round(k/t*100)}%…`)); const view=r.view;
  const P={n:1,items:r.items,view,rules:r.rules}; const furn=tbPdfFurniture([P]), note=furn[0]; const items=tbDropItems(P.items,note), res=tbPdfPageR(items,null,view,p125Grids(r.rules,view),null);
  let all=(res.flush||"")+res.text+"\n"; if(res.pend) all+=tbTableText(res.pend.T)+"\n"; if(res.carry&&res.carry.T) all+=tbTableText(res.carry.T)+"\n";
  P125.ocr={pages:[1],lines:r.lines.map(l=>({page:1,text:l.text,conf:l.conf,x:l.vx,y:l.vy,w:l.vw,h:l.vh})),image:true,img:{1:r.src.toDataURL("image/jpeg",0.72)},view:{1:[view[2],view[3]]}};
  PMP_DOC={name:f.name,kind:"image",text:all,pageOffsets:[0],pages:1,file:f,removed:{furniture:0,contents:0,cover:[],blank:[],toc:0},ocr:[1]}; return all; }

/* ===== p125 stage 6: more file types open (OpenDocument, PowerPoint, Excel, RTF, pictures, password PDFs) ===== */
const P125_ACCEPT=".pdf,.docx,.doc,.odt,.rtf,.pptx,.odp,.xlsx,.ods,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.heic,.heif,.tif,.tiff,.bmp,.gif";
/* a small zip reader on the browser's own decompressor */
async function p125Unzip(buf){ const u=new Uint8Array(buf), dv=new DataView(buf); let e=u.length-22; while(e>=0&&dv.getUint32(e,true)!==0x06054b50) e--; if(e<0) throw new Error("not a zip file");
  const n=dv.getUint16(e+10,true); let p=dv.getUint32(e+16,true); const files={};
  for(let i=0;i<n;i++){ const m=dv.getUint16(p+10,true), cs=dv.getUint32(p+20,true), nl=dv.getUint16(p+28,true), el=dv.getUint16(p+30,true), cl=dv.getUint16(p+32,true), lo=dv.getUint32(p+42,true), name=new TextDecoder().decode(u.subarray(p+46,p+46+nl));
    files[name]={m,cs,lo}; p+=46+nl+el+cl; }
  const read=async name=>{ const f=files[name]; if(!f) return null; const lnl=dv.getUint16(f.lo+26,true), lel=dv.getUint16(f.lo+28,true), s=f.lo+30+lnl+lel, raw=u.subarray(s,s+f.cs);
    if(f.m===0) return new TextDecoder().decode(raw); const ds=new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))); return await ds.text(); };
  return {names:Object.keys(files),read}; }
const p125X=s=>String(s||"").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(m,d)=>String.fromCodePoint(+d)).replace(/&amp;/g,"&");
function p125TableText(rows){ rows=rows.map(r=>r.map(c=>String(c||"").replace(/\s+/g," ").trim())).filter(r=>r.some(Boolean)); if(!rows.length) return ""; const H=rows[0].map((h,i)=>h||"Column "+(i+1));
  if(rows.length===1) return H.join(" ")+"\n"; return "TABLE (columns: "+H.join(" | ")+")\n"+rows.slice(1).map(r=>r.map((v,k)=>v?(H[k]||"Column "+(k+1))+": "+v:"").filter(Boolean).join(" | ")).filter(Boolean).join("\n")+"\n"; }
/* OpenDocument text / presentation / spreadsheet: content.xml in document order */
function p125OdfText(xml){ const out=[]; const body=(xml.match(/<office:body>([\s\S]*)<\/office:body>/)||[,xml])[1];
  const re=/<table:table\b[\s\S]*?<\/table:table>|<text:(h|p)\b[^>]*>([\s\S]*?)<\/text:\1>|<text:(h|p)\b[^>]*\/>/g; let m;
  const txt=s=>p125X(String(s||"").replace(/<text:s(?: text:c="(\d+)")?\/>/g,(x,c)=>" ".repeat(+c||1)).replace(/<text:(tab|line-break)\/>/g," ").replace(/<[^>]+>/g,"")).trim();
  while((m=re.exec(body))){ if(m[0].startsWith("<table:table")){ const rows=[...m[0].matchAll(/<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/g)].map(r=>{ const cells=[]; [...r[1].matchAll(/<table:table-cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)].forEach(c=>{ const rep=+(String(c[1]).match(/number-columns-repeated="(\d+)"/)||[,1])[1]; const v=[...String(c[2]||"").matchAll(/<text:p\b[^>]*>([\s\S]*?)<\/text:p>/g)].map(p=>txt(p[1])).join(" "); for(let i=0;i<Math.min(rep,50);i++) cells.push(v); }); while(cells.length&&!cells[cells.length-1]) cells.pop(); return cells; }); out.push(p125TableText(rows)); }
    else { const t=txt(m[2]); if(t) out.push(t); } }
  return out.join("\n"); }
/* PowerPoint: the text of each slide, tables as tables */
function p125SlideText(xml){ const out=[]; const re=/<a:tbl>[\s\S]*?<\/a:tbl>|<a:p>([\s\S]*?)<\/a:p>/g; let m; const t=s=>p125X([...String(s||"").matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(x=>x[1]).join("")).trim();
  while((m=re.exec(xml))){ if(m[0].startsWith("<a:tbl>")){ const rows=[...m[0].matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)].map(r=>[...r[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)].map(c=>[...c[1].matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(p=>t(p[1])).join(" "))); out.push(p125TableText(rows)); } else { const s=t(m[1]); if(s) out.push(s); } }
  return out.join("\n"); }
/* RTF: plain text, with \cell / \row tables kept as tables */
function p125RtfText(rtf){ let s=String(rtf||""); s=s.replace(/\{\\\*[^{}]*(\{[^{}]*\}[^{}]*)*\}/g,"").replace(/\{\\(fonttbl|colortbl|stylesheet|info|pict)[\s\S]*?\}\s*\}/g,"");
  s=s.replace(/\\'([0-9a-f]{2})/gi,(m,h)=>String.fromCharCode(parseInt(h,16))).replace(/\\u(-?\d+)\??/g,(m,d)=>String.fromCharCode((+d+65536)%65536));
  s=s.replace(/\\cell\b\s?/g,"\u0001").replace(/\\row\b\s?/g,"\u0002\n").replace(/\\(par|line)\b\s?/g,"\n").replace(/\\tab\b\s?/g," ").replace(/\\[a-z]+-?\d* ?/gi,"").replace(/\\([{}\\])/g,"$1").replace(/[{}]/g,"");
  const lines=s.split("\n"), out=[]; let rows=[]; lines.forEach(l=>{ if(l.includes("\u0002")){ rows.push(l.replace("\u0002","").split("\u0001").map(x=>x.trim()).filter((x,i,a)=>i<a.length-1||x)); } else { if(rows.length){ out.push(p125TableText(rows)); rows=[]; } out.push(l.trim()); } }); if(rows.length) out.push(p125TableText(rows));
  return out.join("\n").replace(/\n{3,}/g,"\n\n"); }
(function(){ const _f=fileText; fileText=async function(f){ const n=String(f&&f.name||"").toLowerCase();
  if(/\.(odt|odp|ods|pptx|xlsx|rtf|doc)$/.test(n)){ P125.ocr=null; const t=await p125Office(f,n); try{ PMP_DOC={name:f.name,kind:"text",text:t,pageOffsets:[0],pages:1,file:f,removed:{furniture:0,contents:0,cover:[],blank:[],toc:0}}; }catch(e){} return t; }
  return _f.apply(this,arguments); }; })();
async function p125Office(f,n){
  try{
    if(/\.(odt|odp|ods)$/.test(n)){ const z=await p125Unzip(await f.arrayBuffer()), x=await z.read("content.xml"); if(!x) throw new Error("no content"); return p125OdfText(x); }
    if(n.endsWith(".pptx")){ const z=await p125Unzip(await f.arrayBuffer()); const sl=z.names.filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b)=>+a.match(/(\d+)\.xml/)[1]-+b.match(/(\d+)\.xml/)[1]); const parts=[]; for(const s of sl){ parts.push(p125SlideText(await z.read(s))); } return parts.join("\n\n"); }
    if(n.endsWith(".xlsx")){ await cxLoad("exceljs.min.js",()=>!!window.ExcelJS); const wb=new window.ExcelJS.Workbook(); await wb.xlsx.load(await f.arrayBuffer()); const parts=[];
      wb.eachSheet(ws=>{ const rows=[]; ws.eachRow({includeEmpty:false},r=>{ const v=[]; r.eachCell({includeEmpty:true},(c,i)=>{ let t=c.text!=null?c.text:c.value; if(t&&typeof t==="object") t=t.richText?t.richText.map(x=>x.text).join(""):(t.result!=null?t.result:(t.text||"")); v[i-1]=String(t==null?"":t); }); rows.push(v); }); parts.push(ws.name+"\n"+p125TableText(rows)); }); return parts.join("\n\n"); }
    if(n.endsWith(".rtf")) return p125RtfText(await f.text());
    if(n.endsWith(".doc")) throw Object.assign(new Error("This is an old Word file (.doc). Open it in Word and use Save As → Word Document (.docx) or PDF, then upload that file."),{p125:true});
  }catch(e){ if(e&&e.p125) throw e; throw new Error("PM Pilot couldn't read that file ("+(e&&e.message||e)+"). Save it as PDF or Word (.docx) and upload it again."); }
  return ""; }
/* iPhone photos (HEIC) */
async function p125Heic(f){ if(!window.heic2any) await cxLoad("heic2any.min.js",()=>!!window.heic2any); const r=await window.heic2any({blob:f,toType:"image/png"}); return Array.isArray(r)?r[0]:r; }
/* a password-protected PDF asks for the password */
async function p125PdfPassword(f){ const lib=await pmpPdfJs(), data=new Uint8Array(await f.arrayBuffer()); let msg="";
  for(let tries=0;tries<3;tries++){ const pw=await p125AskPassword(f.name,msg); if(pw==null) throw new Error("The PDF is protected with a password, and none was entered.");
    try{ const doc=await lib.getDocument({data:data.slice(),password:pw,isEvalSupported:false,enableXfa:false}).promise; const pdf=await doc.saveDocument(); const g=new File([pdf],f.name,{type:"application/pdf"}); return fileText(g); }
    catch(e){ if(/password/i.test(String(e&&(e.name||e.message)))){ msg="That password didn't open it. Try again."; continue; } throw e; } }
  throw new Error("The PDF couldn't be opened with those passwords."); }
function p125AskPassword(name,msg){ return new Promise(ok=>{ const d=document.createElement("dialog"); d.className="p124dlg"; d.setAttribute("aria-labelledby","p125pwT");
  d.innerHTML=`<form method="dialog"><h3 id="p125pwT">This PDF has a password</h3><p>${esc(name)} is protected. Enter its password to read it. The password is only used to open the file here and isn't saved.</p>${msg?`<p class="p125err" role="alert">${esc(msg)}</p>`:""}<label>Password <input type="password" id="p125pw" autocomplete="off" required></label><div class="p124btns"><button type="button" class="pp-btn pp-btn--ghost" value="cancel" id="p125pwC">Cancel</button><button class="pp-btn pp-btn--primary" value="ok" id="p125pwO">Open the PDF</button></div></form>`;
  document.body.appendChild(d); const done=v=>{ try{ d.close(); }catch(e){} d.remove(); ok(v); };
  d.querySelector("#p125pwC").onclick=()=>done(null); d.addEventListener("cancel",e=>{ e.preventDefault(); done(null); }); d.querySelector("form").onsubmit=e=>{ e.preventDefault(); const v=d.querySelector("#p125pw").value; if(v) done(v); };
  d.showModal(); setTimeout(()=>d.querySelector("#p125pw").focus(),30); }); }
/* the upload box lists what opens now */
function p125UploadHints(){ document.querySelectorAll('#pjFile, input[type=file][accept=".pdf,.docx,.txt,.md,.markdown"]').forEach(i=>{ i.setAttribute("accept",P125_ACCEPT); });
  document.querySelectorAll("#suBody *").forEach(el=>{ if(el.children.length) return; const t=el.textContent; if(/^PDF, Word \(\.docx\), text or Markdown\./.test(t.trim())) el.textContent="PDF, Word, OpenDocument, PowerPoint, Excel, RTF, text, or a photo or scan of the charter. You can add more than one."; }); }
(function(){ const _ru=renderUpload; renderUpload=function(){ const r=_ru.apply(this,arguments); try{ p125UploadHints(); }catch(e){} return r; }; })();

/* ===== p125 stage 5: the document beside the fields =====
   Review shows the pages of the document next to what was read. Click a field and its words light up on the page.
   Select words on the page and use them for a field: the gap is filled from the document, with the page as its source. */
const P125_FILL=[["Project","Project name"],["Organization","Organization"],["Objective","Objective"],["Sponsor","Sponsor"],["project_start","Start date"],["project_end","End date"]];
P125.doc={open:null};
function p125DocToggle(on){ try{ localStorage.setItem("pmp_p125_doc",on?"1":"0"); }catch(e){} if(on) p125DocOpen(); else p125DocClose(); }
function p125DocClose(){ document.getElementById("p125Doc")?.remove(); document.getElementById("suWin")?.classList.remove("p125split"); P125.doc.open=null; const b=document.getElementById("p125DocBtn"); if(b){ b.setAttribute("aria-pressed","false"); b.textContent="Show the document"; } }
async function p125DocOpen(){ const S=pjUp, win=document.getElementById("suWin"); if(!S||S.stage!=="review"||!win) return; const key=(S.filename||"")+"|"+String(S.text||"").length;
  const b=document.getElementById("p125DocBtn"); if(b){ b.setAttribute("aria-pressed","true"); b.textContent="Hide the document"; }
  if(document.getElementById("p125Doc")&&P125.doc.open===key) return; document.getElementById("p125Doc")?.remove(); P125.doc.open=key;
  const ps=document.createElement("aside"); ps.id="p125Doc"; ps.setAttribute("aria-label","The document"); ps.dataset.v2raw="1";
  ps.innerHTML=`<div class="p125dh"><b>${esc(S.filename||"The document")}</b><span class="hint">Select words on the page to fill a field. Click a field to see where it came from.</span><button type="button" class="pp-btn pp-btn--sm pp-btn--ghost" id="p125DocX" aria-label="Hide the document">Close</button></div><div class="p125pages" id="p125Pages" tabindex="0"><p class="hint" role="status">Opening the pages…</p></div>`;
  win.appendChild(ps); win.classList.add("p125split"); ps.querySelector("#p125DocX").onclick=()=>p125DocToggle(false);
  const box=ps.querySelector("#p125Pages"); box.addEventListener("mouseup",p125SelShow); box.addEventListener("keyup",e=>{ if(e.shiftKey||e.key==="Shift") p125SelShow(); });
  try{ await p125DocPaint(box,S); }catch(e){ box.innerHTML=""; const p=document.createElement("pre"); p.className="p125txt"; p.textContent=p125Readable(S.text||""); box.appendChild(p); } }
const p125Readable=t=>String(t||"").split("\n").map(l=>{ const m=l.match(/^TABLE \(columns: (.*)\)$/); if(m) return "┃ "+m[1].replace(/ \| /g,"  ┃  "); if(/^[^|]{1,60}: .*( \| [^|]{1,60}: .*)+$/.test(l)) return "  "+l.split(" | ").map(c=>c.replace(/^[^:]{1,60}: /,"")).join("  ┃  "); return l; }).join("\n");
async function p125DocPaint(box,S){ const D=typeof PMP_DOC!=="undefined"?PMP_DOC:null, O=P125.ocr; const W=Math.max(320,Math.min(760,box.clientWidth-24));
  box.innerHTML=""; const isPdf=D&&D.kind==="pdf"&&D.file, isImg=O&&O.image;
  if(!isPdf&&!isImg){ const p=document.createElement("pre"); p.className="p125txt"; p.textContent=p125Readable(S.text||""); box.appendChild(p); return; }
  let doc=null; if(isPdf){ doc=await pmpPdfOpen(new Uint8Array(await D.file.arrayBuffer())); }
  const n=isPdf?doc.numPages:1;
  for(let p=1;p<=n;p++){ const pageEl=document.createElement("div"); pageEl.className="p125page"; pageEl.dataset.page=p; const lab=document.createElement("div"); lab.className="p125pn"; lab.textContent="Page "+p+(O&&O.pages.includes(p)?" · scanned, text recognised":""); box.appendChild(lab); box.appendChild(pageEl);
    if(O&&O.img&&O.img[p]){ const [vw,vh]=O.view[p], sc=W/vw; pageEl.style.width=W+"px"; pageEl.style.height=Math.round(vh*sc)+"px"; const im=document.createElement("img"); im.src=O.img[p]; im.alt="Page "+p+" of the document"; im.width=W; pageEl.appendChild(im);
      const tl=document.createElement("div"); tl.className="p125tl"; O.lines.filter(l=>l.page===p).forEach(l=>{ const sp=document.createElement("span"); sp.textContent=l.text; sp.style.left=(l.x*sc)+"px"; sp.style.top=(l.y*sc)+"px"; sp.style.height=(l.h*sc)+"px"; sp.style.fontSize=Math.max(6,l.h*sc*0.78)+"px"; sp.dataset.w=l.w*sc; if(l.conf<0.8){ sp.classList.add("p125low"); sp.title="The text recognition wasn't sure about this line ("+Math.round(l.conf*100)+"%). Check it against the page."; } tl.appendChild(sp); }); pageEl.appendChild(tl); p125FitSpans(tl); continue; }
    const pg=await doc.getPage(p), v1=pg.getViewport({scale:1}), sc=W/v1.width, vp=pg.getViewport({scale:sc}), dpr=Math.min(2,window.devicePixelRatio||1); pageEl.style.width=W+"px"; pageEl.style.height=Math.round(vp.height)+"px";
    const c=document.createElement("canvas"); c.width=Math.round(vp.width*dpr); c.height=Math.round(vp.height*dpr); c.style.width=W+"px"; c.style.height=Math.round(vp.height)+"px"; c.setAttribute("aria-hidden","true"); pageEl.appendChild(c);
    const tl=document.createElement("div"); tl.className="p125tl"; pageEl.appendChild(tl);
    await pg.render({canvasContext:c.getContext("2d"),viewport:pg.getViewport({scale:sc*dpr})}).promise;
    const tc=await pg.getTextContent(); tc.items.forEach(it=>{ if(!String(it.str||"").trim()) return; const tr=it.transform, x=tr[4]*sc, h=Math.hypot(tr[2],tr[3])*sc, y=vp.height-tr[5]*sc-h; const sp=document.createElement("span"); sp.textContent=it.str; sp.style.left=x+"px"; sp.style.top=y+"px"; sp.style.height=h*1.15+"px"; sp.style.fontSize=h+"px"; sp.dataset.w=(it.width||0)*sc; tl.appendChild(sp); });
    p125FitSpans(tl); } }
function p125FitSpans(tl){ requestAnimationFrame(()=>tl.querySelectorAll("span").forEach(sp=>{ const w=+sp.dataset.w, a=sp.offsetWidth; if(w>0&&a>0) sp.style.transform="scaleX("+(w/a)+")"; })); }
/* selected words → a field */
function p125SelShow(){ setTimeout(()=>{ const sel=getSelection(), t=String(sel&&sel.toString()||"").replace(/\s+/g," ").trim(); document.getElementById("p125Fill")?.remove(); if(!t||!sel.rangeCount) return; const box=document.getElementById("p125Pages"); if(!box||!box.contains(sel.anchorNode)) return;
  const r=sel.getRangeAt(0).getBoundingClientRect(), pg=(sel.anchorNode.parentElement&&sel.anchorNode.parentElement.closest(".p125page"))||null, page=pg?+pg.dataset.page:0;
  const f=document.createElement("div"); f.id="p125Fill"; f.setAttribute("role","dialog"); f.setAttribute("aria-label","Use the selected words"); f.dataset.v2raw="1";
  f.innerHTML=`<span class="p125q">“${esc(t.length>70?t.slice(0,67)+"…":t)}”</span><label>Use for <select id="p125FillK">${P125_FILL.map(([k,l])=>`<option value="${k}">${l}</option>`).join("")}</select></label><button type="button" class="pp-btn pp-btn--sm pp-btn--primary" id="p125FillGo">Fill</button><button type="button" class="pp-btn pp-btn--sm pp-btn--ghost" id="p125FillX" aria-label="Cancel">✕</button>`;
  document.body.appendChild(f); const Z=typeof dsZ==="function"?dsZ():1; f.style.top=Math.min(innerHeight/Z-60,(r.bottom/Z)+8)+"px"; f.style.left=Math.max(8,Math.min(innerWidth/Z-f.offsetWidth-8,(r.left/Z)))+"px";
  const ks=f.querySelector("#p125FillK"); const guess=/^\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}$|^[A-Z][a-z]+ \d{1,2},? \d{4}$|^\d{1,2} [A-Z][a-z]+ \d{4}$/.test(t)?"project_start":null; if(guess) ks.value=guess;
  f.querySelector("#p125FillX").onclick=()=>f.remove(); f.addEventListener("keydown",e=>{ if(e.key==="Escape"){ f.remove(); box.focus(); } });
  f.querySelector("#p125FillGo").onclick=()=>{ p125FillField(ks.value,t,page); f.remove(); }; ks.focus(); },0); }
function p125FillField(k,text,page){ const S=pjUp; if(!S||!S.draft) return; let v=text; if(k==="project_start"||k==="project_end"){ const d=tbDate(text)||(/^\d{4}-\d{2}-\d{2}$/.test(text)?text:""); if(!d){ v2Toast&&v2Toast("That doesn't look like a date PM Pilot can read. Type it into the field instead."); return; } v=d; }
  if(k==="Sponsor"){ const t=S.draft.team=S.draft.team||[]; const ex=t.find(p=>/sponsor/i.test(p.role||"")); if(ex) ex.name=v; else t.push({name:v,role:"Sponsor",group:"Leadership",email:"",report:"Executive leadership",responsibility:""}); }
  const inp=document.querySelector(`#suBody .surin[data-suv="${k}"]`); if(S.suSkip){ const lab=(P125_FILL.find(x=>x[0]===k)||[])[1]; if(lab) S.suSkip[lab]=false; }
  if(inp){ inp.value=v; inp.dispatchEvent(new Event("input",{bubbles:true})); const row=inp.closest(".surr"); if(row){ row.classList.remove("miss","guess"); row.classList.add("ok","p125filled"); const w=row.querySelector(".surw"); if(w) w.textContent="Filled by you from the document"+(page?", page "+page:""); const pill=row.querySelector(".pp-pill,.mtpill,[class*=pill]"); if(pill) pill.textContent="From the document"; const cb=row.querySelector("[data-suk]"); if(cb){ cb.disabled=false; cb.checked=true; } } }
  else { const ov=S.draft.overview=S.draft.overview||{}; if(k==="project_start"||k==="project_end"){ S.draft.meta=S.draft.meta||{}; S.draft.meta[k]=v; } else ov[k]=v; }
  try{ actLog("filled a field from the document",(P125_FILL.find(x=>x[0]===k)||[,k])[1]+(page?" (page "+page+")":""),"setup"); }catch(e){}
  try{ v2Toast&&v2Toast((P125_FILL.find(x=>x[0]===k)||[,k])[1]+" filled from the document."); }catch(e){} }
/* a field → its words on the page */
/* the review screen gets the toggle, the focus hook and the scan warnings */
function p125DocHook(){ const S=pjUp, ev=document.querySelector("#suBody .surev"); if(!S||S.stage!=="review"||!ev){ if(!(S&&S.stage==="review")) p125DocClose(); return; }
  /* scanned text the recognition wasn't sure about is never taken as read */
  const O=P125.ocr; if(O&&O.pages&&O.pages.length){ const low=O.lines.filter(l=>l.conf<0.8&&tbN(l.text).length>=3).map(l=>tbN(l.text));
    if(!ev.querySelector(".p125scan")){ const n=document.createElement("p"); n.className="p125scan"; n.setAttribute("role","note"); n.textContent=`${O.image?"This is a picture of a document.":O.pages.length===1?"Page "+O.pages[0]+" is a scanned picture.":"Pages "+O.pages.join(", ")+" are scanned pictures."} PM Pilot recognised the text on this computer (nothing was sent anywhere). ${low.length?low.length+" line"+(low.length===1?" was":"s were")+" unclear and are marked “Check this”.":"Every line was read clearly."}${(()=>{ const empty=O.pages.filter(p=>!O.lines.some(l=>l.page===p)); return empty.length?` ${empty.length===1?"Page "+empty[0]+" has":"Pages "+empty.join(", ")+" have"} no readable text, so check ${empty.length===1?"it":"them"} yourself.`:""; })()} Compare them with the original, which is saved with the charter.`; const t=ev.querySelector(".surts"); if(t) t.insertAdjacentElement("afterend",n); }
    /* anything read from a scan is shown as "check it", never as a plain "read": the picture may have been misread */
    ev.querySelectorAll(".surr").forEach(row=>{ if(row.classList.contains("p125filled")) return; const pill=[...row.querySelectorAll("*")].find(x=>!x.children.length&&/^(Read from table|Found in the document|Verified in document)$/.test(x.textContent.trim())); if(pill){ pill.textContent="Read from a scan · check it"; row.classList.remove("ok"); row.classList.add("guess"); } });
    ev.querySelectorAll(".surr").forEach(row=>{ const inp=row.querySelector(".surin"), v=tbN(inp?inp.value:(row.querySelector(".surv")||{}).textContent||""); if(v.length<3) return; if(low.some(l=>l.includes(v)||v.includes(l))){ row.classList.remove("ok"); row.classList.add("guess","p125chk"); const pill=[...row.querySelectorAll("*")].find(x=>!x.children.length&&/^(Read from table|Found in the document|Verified in document|Read from text · check it|Read from a scan · check it)$/.test(x.textContent.trim())); if(pill) pill.textContent="Check this"; const w=row.querySelector(".surw"); if(w) w.textContent="Read from a scan, and the text recognition wasn't sure. Compare it with the page."; } }); }
  }
(function(){ const _ru=renderUpload; renderUpload=function(){ const r=_ru.apply(this,arguments); try{ p125DocHook(); setTimeout(p125DocHook,0); }catch(e){ console.error(e); } return r; }; })();
(function(){ const _c=closeSetup; closeSetup=function(){ try{ p125DocClose(); document.getElementById("p125Fill")?.remove(); }catch(e){} return _c.apply(this,arguments); }; })();
/* in a picture, a table often shows only its outer rules: split a ruled row into one row per label line ("Project Title:", "Project Owner:" ...) */
P125.inOcr=false;
(function(){ const _g=tbPdfGridRead; tbPdfGridRead=function(G,items){ if(!P125.inOcr) return _g.apply(this,arguments);
  const nc=G.x.length-1; if(nc<2) return _g.apply(this,arguments); const ys=[G.y[0]];
  for(let r=0;r<G.y.length-1;r++){ const top=G.y[r], bot=G.y[r+1], inRow=items.filter(t=>t.transform&&t.str&&t.str.trim()&&t.transform[5]<=top+1&&t.transform[5]>bot-1);
    const col=k=>inRow.filter(t=>{ const cx=t.transform[4]+(t.width||0)/2; return cx>=G.x[k]-1&&cx<G.x[k+1]+1; });
    const first=col(0).sort((a,b)=>b.transform[5]-a.transform[5]), h=first.length?first.map(t=>t.height||10).sort((a,b)=>a-b)[Math.floor(first.length/2)]:10;
    const lines=[]; first.forEach(t=>{ const y=t.transform[5]; if(!lines.length||lines[lines.length-1]-y>h*0.6) lines.push(y); });
    const labels=first.filter(t=>/:\s*$/.test(t.str)).length, other=col(1).length;
    if(lines.length>=2&&(labels>=Math.max(2,lines.length*0.6)||other>=lines.length)){ for(let i=1;i<lines.length;i++) ys.push(lines[i]+h*0.6+ (h*0.45)); }
    ys.push(bot); }
  const G2={...G,y:ys.sort((a,b)=>b-a).filter((y,i,a)=>!i||a[i-1]-y>0.8)}; return _g.call(this,G2,items); }; })();
(function(){ const _p=tbPdfPageR; tbPdfPageR=function(items){ const ocr=items&&items.some&&items.some(t=>t&&t.__conf!=null); const was=P125.inOcr; P125.inOcr=ocr; try{ return _p.apply(this,arguments); } finally{ P125.inOcr=was; } }; })();

/* ===== p125 stage 7: the original charter file is kept with the project; the read-again question works for every project ===== */
/* the files the PM uploaded in this setup */
P125.files=[];
(function(){ const _o=openSetup; openSetup=function(){ P125.files=[]; return _o.apply(this,arguments); }; })();
(function(){ const _r=readCharter; readCharter=async function(f){ try{ if(f&&f.name&&typeof f.arrayBuffer==="function"&&!P125.files.some(x=>x.name===f.name&&x.size===f.size)) P125.files.push(f); }catch(e){} return _r.apply(this,arguments); }; })();
const P125_CHUNK=180000; /* the artifact's database refuses a text value of about 256 KB or more, so files are saved in smaller parts */
async function p125B64(f){ const u=new Uint8Array(await f.arrayBuffer()); let s=""; for(let i=0;i<u.length;i+=0x8000) s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000)); return btoa(s); }
async function p125SaveOriginal(files){ if(!db||!files||!files.length) return; const meta=[]; let k=0;
  for(const f of files){ const b=await p125B64(f), n=Math.ceil(b.length/P125_CHUNK)||1, first=k; for(let i=0;i<n;i++){ await db.doc("project/charter_original_"+(k++)).set({d:b.slice(i*P125_CHUNK,(i+1)*P125_CHUNK)}); } meta.push({name:f.name,type:f.type||"",size:f.size,first,chunks:n}); }
  await db.doc("project/charter_original").set({files:meta,at:new Date().toISOString(),by:(typeof pmpMe!=="undefined"&&pmpMe&&(pmpMe.name||pmpMe.email))||""}); P125.orig={pid:curPid(),files:meta}; try{ chsHead(); }catch(e){} }
async function p125LoadOriginalMeta(){ const pid=curPid(); if(P125.orig&&P125.orig.pid===pid&&P125.orig.files.length) return P125.orig.files; try{ const s=await db.doc("project/charter_original").get(); const files=s&&s.exists&&s.data().files||[]; if(files.length&&curPid()===pid) P125.orig={pid,files}; return files; }catch(e){ return []; } }
async function p125DownloadOriginal(m){ let b=""; for(let i=0;i<m.chunks;i++){ const s=await db.doc("project/charter_original_"+(m.first+i)).get(); if(!s||!s.exists) throw new Error("part of the saved file is missing"); b+=s.data().d||""; }
  const bin=atob(b), u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); await cxSaveFile(m.name,new Blob([u],{type:m.type||"application/octet-stream"})); }
try{ if(Array.isArray(PJ_DOCS)&&!PJ_DOCS.includes("charter_original")) PJ_DOCS.push("charter_original"); }catch(e){}
(function(){ const _s=saveCharter; saveCharter=async function(){ const files=P125.files.slice(); const r=await _s.apply(this,arguments); try{ if(files.length&&dataset) await p125SaveOriginal(files); }catch(e){ try{ rlgAdd("error","saving the original charter: "+(e&&e.message)); v2Toast("The project was created, but the original charter file couldn't be saved with it: "+(e&&e.message||e)); }catch(x){} } return r; }; })();
/* the Charter page: "Original charter" next to Download; no "Original" tab */
(function(){ const _h=chsHead; chsHead=function(){ const r=_h.apply(this,arguments); try{ const a=$("v2chActs"), dl=$("chsPdf"); if(!a||!dl) return r;
    p125LoadOriginalMeta().then(files=>{ let b=$("chsOrig"); if(!files.length){ b?.remove(); return; } if(!b){ b=document.createElement("button"); b.type="button"; b.id="chsOrig"; b.className="pp-btn v2sec v2keep"; dl.insertAdjacentElement("afterend",b); }
      b.textContent="Original charter"; b.title=files.length===1?"Download "+files[0].name+", the file this charter was read from":"Download the "+files.length+" files this charter was read from"; b.setAttribute("aria-label",b.title);
      b.onclick=async()=>{ b.disabled=true; const t=b.textContent; b.textContent="Downloading…"; try{ for(const m of files) await p125DownloadOriginal(m); try{ actLog("downloaded the original charter",files.map(f=>f.name).join(", "),"charter"); }catch(e){} v2Toast(files.length===1?"Original charter downloaded":"Original charter files downloaded"); }catch(e){ v2Toast(e&&e.code==="declined"?"Not saved. You cancelled the save.":"Couldn't download the original: "+(e&&e.message||e)); } b.disabled=false; b.textContent=t; }; }); }catch(e){} return r; }; })();
(function(){ const _r=chsRender; chsRender=function(){ try{ if(typeof CHS!=="undefined"&&CHS.tab==="original") CHS.tab="current"; }catch(e){} const r=_r.apply(this,arguments); try{ document.querySelectorAll('#chsBox [data-cht="original"]').forEach(x=>x.remove()); }catch(e){} return r; }; })();
/* the read-again question: remembered for the whole workspace (a new project included), keyed by the file's fingerprint */
(function(){ const _h=p124Hash; p124Hash=async function(f){ const h=await _h.apply(this,arguments); P125.curHash=h; return h; }; })();
p124LastRead=async function(){ try{ const D=rawDb||db; if(!D||!P125.curHash) return null; const key="workspace/charter_read_"+P125.curHash.slice(0,32), s=await D.doc(key).get(); if(!s||!s.exists) return null; const m=s.data(); if(m.state) return m; let js=""; for(let i=0;i<(m.parts||0);i++){ const p=await D.doc(key+"_"+i).get(); if(!p||!p.exists) return null; js+=p.data().d||""; } return Object.assign({},m,{state:js}); }catch(e){ return null; } };
p124SaveRead=async function(h,name){ try{ const D=rawDb||db; if(!D||!h||!pjUp) return; if(!(pjUp.draft||pjUp.stage==="guided")) return; const js=JSON.stringify(pjUp), parts=[]; for(let i=0;i<js.length;i+=P125_CHUNK) parts.push(js.slice(i,i+P125_CHUNK)); const key="workspace/charter_read_"+h.slice(0,32);
    for(let i=0;i<parts.length;i++) await D.doc(key+"_"+i).set({d:parts[i]});
    await D.doc(key).set({hash:h,filename:name||pjUp.filename||"",at:new Date().toISOString(),parts:parts.length}); }catch(e){ try{ rlgAdd("error","remembering the charter read: "+(e&&e.message)); }catch(x){} } };

/* ===== p125 stage 8: the charter in 13 parts (Charter page and the Classic, PMO and Formal downloads) =====
   1 Identification · 2 Purpose and end goal · 3 Objectives and key tasks · 4 Success criteria · 5 Scope · 6 Deliverables · 7 Schedule and milestones
   8 Budget · 9 Roles and responsibilities · 10 Assumptions · 11 Constraints · 12 High-level risks · 13 Approval and sign-off · (14 Other sections from the charter)
   Everything the charter says is placed in the part it belongs to, word for word, in the document's order. A part the charter doesn't cover says so; nothing is invented.
   One numbering: parts 1-13 (14), and the charter's own sections become 2.1, 2.2 … (their own numbers like "1.0" or "Section 3." are dropped). */
const P125_PARTS=["Project identification","Purpose and end goal","Objectives and key tasks","Success criteria","Scope","Deliverables","Schedule and milestones","Budget","Roles and responsibilities","Assumptions","Constraints","High-level risks","Approval and sign-off","Other sections from the charter"];
function p125PartOf(title){ const t=String(title||"").toLowerCase();
  const R=[[6,/deliverable/],[4,/success|\bkpis?\b|measures? of success|success measures?|acceptance criteria|critical success/],[10,/assumption/],[11,/constraint|limitation|dependenc/],[12,/\brisks?\b|risk register|issues/],
    [13,/approv|sign[- ]?off|signature|authori[sz]ation|endorsement/],[8,/budget|\bcosts?\b|funding|financ|estimate/],[7,/schedule|milestone|timeline|timing|phases?\b|activit|calendar/],
    [9,/\broles?\b|responsib|\bteam\b|stakeholder|governance|organi[sz]ation|resource|prepared by|contacts?|raci|sponsor|steering|manager/],[5,/scope|requirement|exclusion|boundar|in-scope|out-of-scope/],
    [3,/objective|goals?\b|key tasks?|aims?\b|targets?\b/],[2,/purpose|background|vision|mission|end goal|business need|justification|introduction|summary|description|overview|discussion|problem|rationale|business case|context/],
    [1,/identification|document control|project information|project details|general information|project overview|title/]];
  for(const [p,re] of R) if(re.test(t)) return p; return 14; }
/* a charter section split at its own sub-headings, each piece placed by its own title (or its section's) */
function p125Split(sec){ const title=String(sec.title||"").replace(/\s*:\s*$/,""), base=sec.risk?12:p125PartOf(title), items=(sec.items||[]).filter((x,i)=>!(i===0&&x&&x.k==="h"&&String(x.t).replace(/\s*:\s*$/,"")===title)); const out=[]; let cur={title,part:base,items:[],risk:sec.risk};
  items.forEach(x=>{ if(x&&x.k==="h"){ if(cur.items.length||cur!==out[0]) out.push(cur); const t=String(x.t||"").replace(/\s*:\s*$/,""), short=p125StripNum(t).split(/\s+/).length<=6, pp=short?p125PartOf(t):14; cur={title:t,part:pp===14?base:pp,items:[],risk:sec.risk&&pp===14}; return; } cur.items.push(x); });
  out.push(cur); return out.filter(c=>c.items.length||String(c.title||"").trim()); }
const p125StripNum=t=>String(t||"").replace(/^\s*(?:section|part|article|chapter)\s+[\dIVX]+[.:)]?\s*/i,"").replace(/^\s*\d+(?:\.\d+)*[.)]?\s+(?=\S)/,"").replace(/^\s*[A-Z][.)]\s+(?=\S)/,"").replace(/\s*:\s*$/,"").trim();
/* tag the builders' output with the part it belongs to */
const p125Tag=(x,part,o)=>{ const a=Array.isArray(x)?x:[x]; const f=a.find(b=>b&&typeof b==="object"); if(f) f.__p125=Object.assign({part},o||{}); return x; };
P125.tagging=false;
const p125W=(f,part)=>function(){ const r=f.apply(this,arguments); return P125.tagging?p125Tag(r,part):r; };
chtOv=p125W(chtOv,1); chtGovT=p125W(chtGovT,9); chtMsT=p125W(chtMsT,7); chtBudT=p125W(chtBudT,8); chtScope=p125W(chtScope,5); chtDelT=p125W(chtDelT,6); chtTeamT=p125W(chtTeamT,9); chtRules=p125W(chtRules,14); chtSign=p125W(chtSign,13);
(function(){ const _s=chtSuccess; chtSuccess=function(M,S){ const r=_s.apply(this,arguments); if(!P125.tagging) return r; const t=chtTi(M,"obj","Objectives and success criteria"); const part=/success|measure|kpi|target/i.test(t)||(M.objectives||[]).some(o=>o.target||o.how_measured)||(M.success||[]).some(x=>Array.isArray(x)&&x[1])?4:3; return p125Tag(r,part,{sub:t}); }; })();
(function(){ const _e=chtExtras; chtExtras=function(M,S){ if(!P125.tagging) return _e.apply(this,arguments); const none={method:"",assumptions:[],constraints:[],risks:[]}, out=[];
  const one=(part,keep,sub)=>{ const M2=Object.assign({},M,none,keep); const r=_e.call(this,M2,S).filter(b=>!(b&&b.k==="p"&&b.keep&&b.runs&&b.runs.length===1&&/^(Key assumptions|Constraints|High-level risks at baseline)$/.test(String(b.runs[0].t||"").trim()))); if(r.length){ p125Tag(r,part,{sub}); out.push(...r); } };
  one(10,{assumptions:M.assumptions||[]}); one(11,{constraints:M.constraints||[]}); one(12,{risks:M.risks||[],riskVerbatim:M.riskVerbatim},""); one(14,{method:M.method||""},"Methodology"); return out; }; })();
(function(){ const _m=chtMore; chtMore=function(M,S,hd,wrap){ if(!P125.tagging) return _m.apply(this,arguments); const out=[];
  (M.more||[]).forEach(sec0=>{ p125Split(sec0).forEach(pc=>{ const sec={title:pc.title,items:pc.items,risk:pc.risk}; const r=_m.call(this,Object.assign({},M,{more:[sec]}),S,hd?(t=>{ const b=[].concat(hd(t)); b.forEach(x=>{ if(x&&typeof x==="object") x.__p125h=1; }); return b; }):hd,wrap);
    p125Tag(r.filter(b=>b&&b.k!=="orient"),pc.part,{sub:pc.title}); out.push(...r); }); }); return out; }; })();
/* per template: how a part heading looks, how its own headings look, and where its body starts */
const P125_TPL={
  classic:{head:(n,t,a)=>chtB.P([{t:`${n}.0`,f:"sans",s:12,w:600,c:chtGrey},{t:"   "+t,f:"serif",s:16,w:600,c:a}],{before:14,after:6,keep:true,lh:1.2}),
    isHead:b=>b&&b.k==="p"&&b.keep&&b.runs&&b.runs.length>=2&&/^\d+\.0$/.test(String(b.runs[0].t||""))||b&&b.k==="p"&&b.keep&&b.runs&&b.runs.length===1&&b.runs[0].f==="serif",
    start:out=>out.findIndex(b=>b&&b.k==="p"&&b.runs&&b.runs[1]&&String(b.runs[1].t||"").trim()==="Purpose"),lead:2,leadSub:"Purpose"},
  formal:{head:(n,t)=>chtB.P([{t:`${n}. ${t}`,w:700}],{size:14,before:12,after:6,keep:true}),
    isHead:b=>b&&b.k==="p"&&b.keep&&b.runs&&b.runs.length===1&&/^\d+(\.\d+)?\.?\s/.test(String(b.runs[0].t||"")),
    start:out=>out.findIndex(b=>b&&b.k==="p"&&b.runs&&b.runs.length===1&&/^\d+\. Authorization$/.test(String(b.runs[0].t||""))),lead:13,leadSub:"Authorization"},
  pmo:{head:(n,t)=>[chtB.S(8),chtB.T({cols:[1],rows:[[{t:`${n} · ${t}`,c:"#FFFFFF",w:600,s:11.5}]],o:{size:11.5,headW:600,pad:[5,8,5,8],rowFill:()=>"#343A40"},keep:true})],
    isHead:b=>b&&b.k==="t"&&b.keep&&b.rows&&b.rows.length===1&&b.rows[0].length===1&&/^Section [A-Z]/.test(String(b.rows[0][0].t||"")),
    start:out=>{ const i=out.findIndex(b=>b&&b.k==="t"&&b.keep&&b.rows&&b.rows[0]&&/^Section A/.test(String(b.rows[0][0]&&b.rows[0][0].t||""))); return i>0&&out[i-1]&&out[i-1].k==="s"?i-1:i; },lead:1,leadSub:"Project information"}};
const p125BlockText=b=>{ if(!b) return ""; if(b.runs) return b.runs.map(r=>r.t||"").join(""); if(b.rows&&b.rows[0]) return b.rows[0].map(c=>c&&c.t||"").join(" "); return ""; };
function p125Assemble(id,out,M,th){ const C=P125_TPL[id]; const s=C.start(out); if(s<0) return out; const pre=out.slice(0,s), body=out.slice(s), a=th&&th.accent||"#1F2A44";
  const parts=P125_PARTS.map(()=>[]); let seg={part:C.lead,sub:C.leadSub,blocks:[]}; parts[C.lead-1].push(seg);
  for(let i=0;i<body.length;i++){ const b=body[i]; if(!b) continue;
    if(i===0||(C.isHead(b)&&i<3)){ continue; } /* the template's first heading */
    if(b.__p125h&&!b.__p125){ continue; } /* a heading the template made for a charter section: replaced by the part's own numbering */
    if(b.__p125){ const tg=b.__p125; let sub=tg.sub;
      /* the template's heading just before this output belongs to it */
      let carry=[]; if(seg.pending){ const arr=parts[seg.part-1], ix=arr.indexOf(seg); if(ix>=0) arr.splice(ix,1); if(sub==null) sub=seg.sub; carry=seg.blocks; seg={blocks:[]}; }
      let k=seg.blocks.length-1; while(k>=0&&seg.blocks[k]&&seg.blocks[k].k==="s") k--; if(k>=0&&C.isHead(seg.blocks[k])){ const ht=p125StripNum(p125BlockText(seg.blocks[k]).replace(/^\s*Section [A-Z]\s*·\s*/,"")); if(sub==null) sub=ht; seg.blocks.splice(k); }
      seg={part:tg.part,sub:sub==null?"":sub,blocks:carry}; parts[tg.part-1].push(seg); if(b.__p125h) continue; }
    if(C.isHead(b)){ /* a template heading with no tagged output after it yet: keep its words as the next segment's title */ seg={part:seg.part,sub:p125StripNum(p125BlockText(b).replace(/^\s*Section [A-Z]\s*·\s*/,"")),blocks:[],pending:true}; parts[seg.part-1].push(seg); continue; }
    seg.blocks.push(b); }
  const res=pre.slice(); let n=0;
  parts.forEach((segs,pi)=>{ const has=sg=>sg.blocks.some(b=>b&&b.k!=="s"&&b.k!=="orient"); const live=segs.filter(sg=>has(sg)||(sg.sub&&String(sg.sub).trim()&&!sg.pending)); if(!segs.some(has)&&live.length&&live.every(sg=>!has(sg))&&pi!==13){ /* only empty headings: the charter names the part but says nothing in it */ } if(pi===13&&!live.length) return; n++;
    [].concat(C.head(n,P125_PARTS[pi],a)).forEach(x=>res.push(x));
    if(!live.length&&pi===2){ const four=parts[3].filter(sg=>sg.blocks.some(b=>b&&b.k==="t")); if(four.length){ res.push(chtB.P([{t:"The charter lists its objectives together with their success criteria in part 4.",i:true,c:chtGrey}],{size:12.5,after:6})); return; } }
    if(!live.length){ if(pi===7&&M&&(M.budgetTotal||M.budgetText)){ res.push(chtB.P([{t:"Total budget: ",w:600},{t:chtBT(M)}],{size:12.5,after:6})); return; } res.push(chtB.P([{t:"Not stated in the charter.",i:true,c:chtGrey}],{size:12.5,after:6})); return; }
    let k=0; live.forEach(sg=>{ const t=p125StripNum(sg.sub||""); const same=!t||P125_PARTS[pi].toLowerCase().includes(t.toLowerCase());
      if(!same){ k++; res.push(chtB.P([{t:`${n}.${k}  ${t}`,w:600}],{size:13,before:6,after:3,keep:true})); }
      res.push(...sg.blocks); }); });
  return res.map(b=>{ if(b&&(b.__p125||b.__p125h)){ const c=Object.assign({},b); delete c.__p125; delete c.__p125h; return c; } return b; }); }
CHT_TEMPLATES.forEach(T=>{ if(!P125_TPL[T.id]) return; const b=T.build; T.build=function(M,th,g){ P125.tagging=true; let out; try{ out=b.apply(this,arguments); } finally{ P125.tagging=false; } try{ return p125Assemble(T.id,out,M,th); }catch(e){ console.error("p125 assemble",e); return out.map(x=>{ if(x&&x.__p125){ const c=Object.assign({},x); delete c.__p125; return c; } return x; }); } }; });
/* the Charter page in the same 13 parts: one card per part, the charter's own sections inside the part they belong to */
function p125ItemsHtml(items){ let h="", ul=false; const close=()=>{ if(ul){ h+="</ul>"; ul=false; } };
  (items||[]).forEach(x=>{ if(!x) return; if(x.k==="li"){ if(!ul){ h+='<ul class="chsul">'; ul=true; } h+=`<li>${esc(x.t)}</li>`; return; } close();
    if(x.k==="h") h+=`<h5 class="p125h5">${esc(p125StripNum(x.t))}</h5>`; else if(x.k==="p") h+=`<p>${esc(x.t)}</p>`;
    else if(x.k==="tbl"){ const rows=(x.rows||[]).filter(r=>r.some(Boolean)); if(rows.length) h+=`<div class="rxtw rxbt"><table class="rxt"><thead><tr>${(x.head||[]).map(c=>`<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`; } });
  close(); return h; }
const P125_NOTE_PART={ov:1,obj:4,scope:5,del:6,ms:7,bud:8,gov:9,people:9,risks:12,rules:14,method:14};
const P125_ICON=[["sky","charter"],["violet","target"],["violet","flag"],["green","check"],["green","scope"],["sky","file"],["amber","flag2"],["green","money"],["sky","team"],["gray","note"],["gray","lock"],["red","risk"],["lime","dec"],["gray","log"]];
(function(){ const _pg=chsPage; chsPage=function(which){ const h=_pg.apply(this,arguments); try{
    const d=which==="original"?dataset.data:projectData(), c=charterBase(d), ov=chsOv(which)||{}, cd=d&&d.meta&&d.meta.cd;
    const tpl=document.createElement("template"); tpl.innerHTML=h; const grid=tpl.content.querySelector(".chsgrid"); if(!grid) return h;
    const card=t=>[...grid.querySelectorAll("section.chsec")].find(s=>((s.querySelector(".clzttl")||{}).textContent||"").trim()===t), bodyOf=s=>{ if(!s) return ""; const x=s.cloneNode(true); x.querySelector(".mtrt")?.remove(); return x.innerHTML; };
    const P=P125_PARTS.map(()=>[]); const add=(n,html)=>{ if(html&&String(html).replace(/<[^>]+>/g,"").trim()) P[n-1].push(html); };
    /* the standard parts, from what the project holds */
    const ovc=card("Overview"); add(1,bodyOf(ovc));
    if(String(ov.Objective||"").trim()) add(2,`<p>${esc(ov.Objective)}</p>`);
    const obj=(cd&&cd.objectives)||[]; if(obj.length) add(3,`<ul class="chsul">${obj.map(o=>`<li>${esc(o.objective||o)}</li>`).join("")}</ul>`);
    const sm=ovList(ov["Success measures"]); if(sm.length&&!obj.length) add(4,`<ul class="chsul">${sm.map(s=>`<li>${esc(s)}</li>`).join("")}</ul>`); else if(obj.some(o=>o.target||o.measure)) add(4,`<div class="rxtw rxbt"><table class="rxt"><thead><tr><th>Objective</th><th>Success criteria</th>${obj.some(o=>o.measure)?"<th>How measured</th>":""}</tr></thead><tbody>${obj.map(o=>`<tr><td>${esc(o.objective||"")}</td><td>${esc(o.target||"")}</td>${obj.some(x=>x.measure)?`<td>${esc(o.measure||"")}</td>`:""}</tr>`).join("")}</tbody></table></div>`);
    add(5,bodyOf(card("Scope")));
    const del=grid.querySelector(".p124del")?.closest("section"); add(6,bodyOf(del));
    const msc=card("Milestones"); if(msc&&!/No milestones recorded/.test(msc.textContent)) add(7,bodyOf(msc));
    const bc=card("Budget"); if(bc&&!/No budget recorded/.test(bc.textContent)) add(8,bodyOf(bc));
    const team=(typeof teamList==="function"&&which!=="original"?teamList():(c.team||[])).filter(p=>p&&p.name); if(team.length) add(9,`<div class="rxtw rxbt"><table class="rxt"><thead><tr><th>Name</th><th>Role</th></tr></thead><tbody>${team.map(p=>`<tr><td>${esc(p.name)}</td><td>${esc(p.role||"")}</td></tr>`).join("")}</tbody></table></div>`);
    const as=ovList(ov.Assumptions); if(as.length) add(10,`<ul class="chsul">${as.map(a=>`<li>${esc(a)}</li>`).join("")}</ul>`);
    const cs=(cd&&cd.constraints)||[]; if(cs.length) add(11,`<ul class="chsul">${cs.map(a=>`<li>${esc(a)}</li>`).join("")}</ul>`);
    const rk=card("Risks & assumptions"), rul=rk&&rk.querySelector("ul.chsrisk"); if(rul) add(12,rul.outerHTML);
    try{ const g=chtSig(d); add(13,g.signed?`<p>Approved: signed by <b>${esc(g.sponsor.name)}</b> on ${esc(chtDate(g.sponsor.date))}.</p>`:(g.list||[]).length?`<p class="clzmut">Not approved yet. ${g.list.length} signature${g.list.length===1?"":"s"} recorded; the sponsor's is still needed.</p>`:""); }catch(e){}
    /* the charter's own sections and notes, word for word, in the part they belong to */
    try{ const rec=chRecord(cd); if(rec){ const pcs=[]; (rec.more||[]).forEach(sec=>p125Split(sec).forEach(pc=>pcs.push(pc)));
      const allTxt=chNormTxt(pcs.map(pc=>pc.items.map(x=>x.t||"").join(" ")).join(" "));
      if(String(ov.Objective||"").trim()&&allTxt.includes(chNormTxt(ov.Objective))) P[1]=P[1].filter(x=>x!==`<p>${esc(ov.Objective)}</p>`);
      if(pcs.some(pc=>pc.part===6&&pc.items.length)) P[5]=[];
      [4,10,11].forEach(n=>{ if(pcs.some(pc=>pc.part===n&&pc.items.length)) P[n-1]=P[n-1].filter(h=>/<table/.test(h)); });
      /* a kept table whose every row is already shown (the second half of the milestone table, say) is not printed twice */
      const shown=new Set([...(c.milestones||[]).map(m=>chNormTxt(m.milestone||m.name)),...(c.risks||[]).map(r=>chNormTxt(r.risk)),...team.map(p=>chNormTxt(p.name))].filter(x=>x.length>=4));
      pcs.forEach(pc=>{ pc.items=pc.items.filter(x=>!(x&&x.k==="tbl"&&[x.head,...(x.rows||[])].filter(r=>r&&r.some(Boolean)).every(r=>r.some(cl=>shown.has(chNormTxt(cl)))))); });
      pcs.forEach(pc=>{ const body=p125ItemsHtml(pc.items), t=p125StripNum(pc.title); if(!body&&!t) return; add(pc.part,`<div class="p125src"><h4 class="clzlbl">${esc(t||"From the charter")}</h4>${body}</div>`); });
      Object.entries(rec.notes||{}).forEach(([key,items])=>{ const part=P125_NOTE_PART[key]||14; const body=p125ItemsHtml(items); if(body) add(part,`<div class="p125src">${body}</div>`); }); } }catch(e){ console.error(e); }
    /* build the 13 (14) cards */
    let n=0; const out=P.map((list,i)=>{ if(i===13&&!list.length) return ""; n++; const [col,ic]=P125_ICON[i]; const wide=[1,5,7,9,14].includes(i+1)||list.join("").includes("<table");
      const body=list.length?list.join(""):(i===7&&(c.budget||[]).length===0&&ov.Budget?`<p><b>Total budget:</b> ${esc(ov.Budget)}</p>`:`<p class="clzmut clzsm">Not stated in the charter.</p>`);
      return chsSec(col,MT_I[ic]||MT_I.note,`${n}. ${P125_PARTS[i]}`,body,"").replace('class="pp-card rxcard chsec"',`class="pp-card rxcard chsec p125part${wide?" chswide":""}" data-part="${i+1}"`); }).join("");
    grid.innerHTML=out; grid.classList.add("p125grid"); const wrap=document.createElement("div"); wrap.appendChild(tpl.content.cloneNode(true)); return wrap.innerHTML; }catch(e){ console.error("p125 charter page",e); return h; } }; })();

/* ===== p125 stage 9: success criteria, date prepared, constraints, approvers are read in setup, and the review lists every charter part ===== */
/* a table of success criteria (Target KPI, Success criteria, Measure ...) is its own kind */
(function(){ const _k=tbKind; tbKind=function(H){ const k=_k.apply(this,arguments); if(k) return k; const h=(H||[]).map(tbN), has=re=>h.some(x=>re.test(x));
  if(has(/target kpi|^kpis?$|success criteri|success measure|measures? of success|critical success|^metrics?$|acceptance criteri|^target$|^targets$/)&&!has(/objective|milestone|risk|deliverable|^id$/)) return "success"; return k; }; })();
P125_KIND_NAME.success="success criteria";
function p125SuccessFrom(tx){ const out=[]; const T=tbParse(tx);
  T.filter(t=>tbKind(t.headers)==="success").forEach(t=>{ const H=t.headers, ti=H.findIndex(x=>/target|kpi|measure|criteri|metric/.test(tbN(x))), ni=H.findIndex((x,i)=>i!==ti&&!/^(id|#|no|ref)$/.test(tbN(x)));
    t.rows.filter(r=>r.some(Boolean)).forEach(r=>{ const a=ni>=0?String(r[ni]||"").trim():"", b=ti>=0?String(r[ti]||"").trim():""; const s=a&&b?a+": "+b:(a||b||r.filter(Boolean).join(" · ")); if(s) out.push({text:s,src:t.name}); }); });
  const L=String(tx||"").split("\n"), hi=L.findIndex(l=>/^\s*(?:\d+(?:\.\d+)*\.?\s+)?(success criteria|success measures|critical success factors|measures? of success|kpis?|key performance indicators)\s*:?\s*$/i.test(l));
  if(hi>=0){ const head=L[hi].trim(); for(let i=hi+1,n=0;i<L.length&&n<30;i++){ const l=L[i].trim(); if(!l) continue; if(/^TABLE \(columns:/.test(l)||/^\s*\d+(\.\d+)+\.?\s+\S/.test(l)&&l.length<90) break; if(/ \| /.test(l)) continue; const t=l.replace(/^(?:[-•*▪◦·–]|\d{1,2}[.)])\s+/,""); if(t){ out.push({text:t,src:head}); n++; } } }
  const seen=new Set(); return out.filter(x=>{ const k=tbN(x.text); if(!k||seen.has(k)) return false; seen.add(k); return true; }); }
/* the lines under a heading (Assumptions, Constraints ...), word for word, up to the next numbered heading or table */
function p125Under(tx,re){ const L=String(tx||"").split("\n"), out=[]; L.forEach((l,hi)=>{ if(!re.test(l.trim())) return; const head=l.trim();
  for(let i=hi+1,n=0;i<L.length&&n<30;i++){ const x=L[i].trim(); if(!x) continue; if(/^TABLE \(columns:/.test(x)||(/^\s*\d+(\.\d+)*\.?\s+\S/.test(x)&&x.length<90)||(/^[A-Z][A-Za-z &/-]{2,40}$/.test(x)&&!/[.:]$/.test(x)&&p125PartOf(x)!==14)) break; if(/ \| /.test(x)) continue; const t=x.replace(/^(?:[-•*▪◦·–]|\d{1,2}[.)])\s+/,""); if(t){ out.push({text:t,src:head}); n++; } } });
  const seen=new Set(); return out.filter(x=>{ const k=tbN(x.text); if(!k||seen.has(k)) return false; seen.add(k); return true; }); }
function p125ApproversFrom(tx){ const out=[]; tbParse(tx).filter(t=>tbKind(t.headers)==="approvals").forEach(t=>{ const H=t.headers, ni=H.findIndex(x=>/name/.test(tbN(x))), ri=H.findIndex(x=>/role/.test(tbN(x))), ai=H.findIndex(x=>/action|approv|sign/.test(tbN(x)));
  t.rows.filter(r=>r.some(Boolean)).forEach(r=>out.push({name:String(r[ni>=0?ni:0]||"").trim(),role:ri>=0?String(r[ri]||"").trim():"",action:ai>=0?String(r[ai]||"").trim():"",src:t.name})); }); return out.filter(x=>x.name); }
(function(){ const _c=p125CodeRead; p125CodeRead=function(input){ const o=_c.apply(this,arguments); try{ const s=String(input||""), i=s.indexOf("CHARTER TEXT:"); if(i<0) return o; const tx=s.slice(i+13);
    const kv=p125Labels(tx); let dp=null; for(const w of ["date prepared","prepared on","document date","date of issue","issue date","charter date","date"]){ if(kv[tbN(w)]){ const d=tbDate(kv[tbN(w)].v); if(d){ dp={v:d,src:kv[tbN(w)].src}; break; } } }
    P125.x={success:p125SuccessFrom(tx),approvers:p125ApproversFrom(tx),datePrepared:dp,
      assumptions:p125Under(tx,/^(?:\d+(?:\.\d+)*\.?\s+)?(?:key\s+|project\s+)?assumptions?\s*:?$/i),constraints:p125Under(tx,/^(?:\d+(?:\.\d+)*\.?\s+)?(?:key\s+|project\s+)?constraints?(?:\s+and\s+limitations)?\s*:?$/i)}; }catch(e){ try{ rlgAdd("error","p125 parts: "+(e&&e.message)); }catch(x){} } return o; }; })();
(function(){ const _c=callAgent; callAgent=async function(key,stage,input){ const res=await _c.apply(this,arguments); try{ if(key==="charterin"&&res&&res.out&&P125.x&&typeof input==="string"&&input.indexOf("CHARTER TEXT:")>=0) res.out.__p125x=JSON.parse(JSON.stringify(P125.x)); }catch(e){} return res; }; })();
(function(){ const _b=buildFromCharter; buildFromCharter=function(o,f){ const d=_b.apply(this,arguments); try{ const x=o&&o.__p125x; if(x&&d){ d.meta=d.meta||{}; d.meta.p125=x; d.overview=d.overview||{};
    if(x.success&&x.success.length&&!String(d.overview["Success measures"]||"").trim()) d.overview["Success measures"]=x.success.map(s=>s.text).join("\n");
    if(x.datePrepared&&!d.meta.charter_date) d.meta.charter_date=x.datePrepared.v;
    /* the code document is the record the screens rebuild from, so the lists go there too (its base as well) */
    const cd=d.meta.cd=d.meta.cd||{}, base=cd.base=cd.base||{};
    if(x.assumptions&&x.assumptions.length&&!String(d.overview.Assumptions||"").trim()){ const a=x.assumptions.map(v=>v.text); d.overview.Assumptions=a.join("\n"); if(!(cd.assumptions||[]).length) cd.assumptions=a.slice(); if(!(base.assumptions||[]).length) base.assumptions=a.slice(); }
    if(x.constraints&&x.constraints.length&&!(cd.constraints||[]).length){ const c=x.constraints.map(v=>v.text); cd.constraints=c.slice(); if(!(base.constraints||[]).length) base.constraints=c.slice(); } } }catch(e){} return d; }; })();
/* In scope and Out of scope read from a table (by its headers, or because the PM chose "Use as") are the charter's scope:
   a loose sentence under the scope heading (often the template's own guidance text) never replaces them, and the screens that
   rebuild Out of scope from the code record keep the table's lines */
(function(){ const _b=buildFromCharter; buildFromCharter=function(o,f){ const d=_b.apply(this,arguments); try{ const tb=d&&d.meta&&d.meta.tb, cd=d&&d.meta&&d.meta.cd, L=tb&&tb.lists;
    const S=L&&L.scope&&L.scope.rows&&L.scope.rows.length?L.scope:null;
    if(S&&cd&&cd.scope&&cd.scope.length===1&&!cd.scope[0].letter&&!cd.scope[0].table){ const isD=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||"");
      d.epics=(o&&o.scope||[]).filter(s=>s&&s.name).map((s,i)=>({key:"DEL-"+(i+1),summary:s.name,description:s.description||"",owner:s.owner||"",status:"To Do",start:"",due:isD(s.due)?s.due:""}));
      cd.scope=null; cd.scopeIntro=""; if(cd.base){ cd.base.scope=null; cd.base.intro=""; } }
    const O=L&&L.out&&L.out.rows&&L.out.rows.length?L.out.rows.map(r=>(String(r.label||"")+(r.detail?": "+r.detail:"")).trim()).filter(Boolean):null;
    if(O&&cd){ const base=cd.base=cd.base||{}; if(!(base.out||[]).length) base.out=O.slice(); if(!(cd.out||[]).length) cd.out=O.slice(); d.overview=d.overview||{}; if(!String(d.overview["Out of scope"]||"").trim()) d.overview["Out of scope"]=cd.out.join("\n"); } }catch(e){ console.error(e); } return d; }; })();
/* the review lists every part of the charter, read-only where it is a list */
(function(){ const _s=suRows; suRows=function(S){ const R=_s.apply(this,arguments); try{ const d=S&&S.draft; if(!d) return R; const x=(d.meta&&d.meta.p125)||{}, cd=(d.meta&&d.meta.cd)||{};
    const row=(label,v,src,found)=>({label,v:v||"",key:"p125_"+label,t:"text",ro:true,s:found?"ok":"miss",w:found?src:"Not in the charter",pl:found?["green","Read from the document"]:["red","Not found"]});
    const sm=ovList((d.overview||{})["Success measures"]), del=(d.deliverables||[]), as=ovList((d.overview||{}).Assumptions), cs=(cd.constraints||[]), ap=x.approvers||[];
    const add={
      "Date prepared":row("Date prepared",x.datePrepared?chtDate(x.datePrepared.v)||x.datePrepared.v:"",x.datePrepared?x.datePrepared.src:"",!!x.datePrepared),
      "Success criteria":row("Success criteria",sm.length?sm.length+" success criteria":"",x.success&&x.success.length?[...new Set(x.success.map(s=>s.src))].join(", "):"From the charter's objectives",sm.length>0),
      "Deliverables":row("Deliverables",del.length?del.length+" deliverables":"","The document's Deliverables list",del.length>0),
      "Assumptions":row("Assumptions",as.length?as.length+" assumption"+(as.length===1?"":"s"):"",x.assumptions&&x.assumptions.length?"Under “"+x.assumptions[0].src+"”":"Under the document's Assumptions heading",as.length>0),
      "Constraints":row("Constraints",cs.length?cs.length+" constraint"+(cs.length===1?"":"s"):"",x.constraints&&x.constraints.length?"Under “"+x.constraints[0].src+"”":"Under the document's Constraints heading",cs.length>0),
      "Approvers":row("Approvers",ap.length?ap.map(a=>a.name+(a.role?" ("+a.role+")":"")).join(", "):"",ap.length?[...new Set(ap.map(a=>a.src))].join(", "):"",ap.length>0)};
    const out=R.slice(), at=(lab,after)=>{ const i=out.findIndex(r=>r.label===after); out.splice(i>=0?i+1:out.length,0,add[lab]); };
    at("Date prepared","Organization"); at("Success criteria","Objective"); at("Deliverables","Scope items"); at("Assumptions","Risks"); at("Constraints","Assumptions"); at("Approvers","Constraints");
    return out; }catch(e){ console.error(e); return R; } }; })();

/* ---- WBS: plan one deliverable per AI call ----
   One answer for the whole project ran for about four minutes and was cut off (or came back empty).
   Each call now plans one charter deliverable, two at a time; the plan is put together by code. */
(function(){ const _whole=splWbs;
  splWbs=async function(){ const d0=projectData()||dataset?.data||{}, dels=(dataset?.data?.epics||d0.epics||[]).filter(e=>e&&(e.summary||e.name));
    if(dels.length<2) return _whole.apply(this,arguments);
    const guide=($("spGuide")?.value||"").trim(), pid=curPid(), d=d0, ov=d.overview||{};
    spl.busy=true; spl.msg="Planning the deliverables…"; renderProjSettings();
    const proj={...splCtx(),overview:{project:ov.Project,objective:ov.Objective,timeline:ov.Timeline,go_live:ov["Go-live target"],methodology:ov.Methodology,out_of_scope:ov["Out of scope"],success_measures:ov["Success measures"]},
      start:d.meta?.project_start||"",milestones:(d.milestones||[]).map(m=>({id:m.id,milestone:m.milestone,due:m.due,status:m.status,owner:m.owner})),
      gates:(d.gate_reviews||[]).map(g=>({name:g.name,due:g.due,criteria:(g.criteria||[]).map(c=>c.text)})),
      open_risks:(d.risks||[]).filter(r=>r.status!=="Closed").slice(0,12).map(r=>({id:r.id,risk:String(r.risk).slice(0,140),owner:r.owner})),
      work_already_in_jira:(jiraSnap?.items||[]).filter(x=>x.type!=="Epic").slice(0,120).map(x=>`${x.key} ${x.summary} [${x.status}]`),
      requirements:projReq?{roles:(projReq.roles||[]).map(r=>r.role||r.name).slice(0,20),skills:(projReq.skills||[]).map(s=>s.skill||s.name).slice(0,20)}:null};
    let charter=""; try{ const s=await db.doc("project/charter_source").get(); charter=s.exists?String(s.data().text||"").slice(0,30000):""; }catch(e){ if(e&&e.switched){ spl.busy=false; return; } }
    const norm=o=>{ if(Array.isArray(o)) return {stories:o}; o=o||{}; const w=o.wbs||o.plan||o.result; if(w&&typeof w==="object"&&!o.epics&&!o.stories) return Array.isArray(w)?{stories:w}:w; if(!o.stories&&Array.isArray(o.work_packages)) return {...o,stories:o.work_packages}; if(!o.epics&&Array.isArray(o.deliverables)) return {...o,epics:o.deliverables}; return o; };
    let tag="", done=0; const res=new Array(dels.length), fail=[];
    const one=async(i)=>{ const e=dels[i], key=e.key||("D"+(i+1)), name=String(e.summary||e.name);
      const focus=`\n\nTHIS CALL PLANS ONE DELIVERABLE ONLY: ${key} "${name}"${e.description?" - "+e.description:""}${e.owner?" (owner: "+e.owner+")":""}${e.due?" due "+e.due:""}.\nReturn exactly one epic for it (name "${name}", scope_key "${key}") with its stories and sub-tasks only. The other deliverables are planned in separate calls: do not plan their work and do not add other epics. At most 15 stories for this deliverable. Keep every text short.`;
      const input=PROMPTS.wbsplan.replace("{TODAY}",todayISO())+"\n\nPROJECT (JSON):\n"+JSON.stringify(proj)+"\n\nPM GUIDANCE: "+(guide||"(none - plan the whole project)")+(charter?"\n\nCHARTER TEXT:\n"+charter:"")+focus+tag;
      try{ const r=await callAgent("wbsplan","none",input,"complex",new AbortController()); res[i]={o:norm(r.out),cached:!!(r.meta&&r.meta.cached)}; }
      catch(err){ if(err&&err.switched) throw err; fail.push({i,name,why:String(err&&(err.message||err.code)||err)}); }
      done++; if(curPid()===pid){ spl.msg=`Planning the deliverables… ${done} of ${dels.length} done`; renderProjSettings(); } };
    try{
      await one(0); if(curPid()!==pid) return;
      /* the first answer decides: reused from before -> reuse the others quietly; newly made -> make the others new too */
      const fresh=!(res[0]&&res[0].cached), last=spl.wbsTag&&spl.wbsTag.pid===pid?spl.wbsTag.tag:""; tag=fresh?"\n\nRUN: "+Date.now():last; spl.wbsTag={pid,tag}; const was=AIC.asked; AIC.asked=1;
      try{ let next=1; const lane=async()=>{ while(next<dels.length){ const i=next++; await one(i); if(curPid()!==pid) return; } }; await Promise.all([lane(),lane(),lane()]); } finally{ AIC.asked=was; }
      if(curPid()!==pid) return;
      const all={summary:"",epics:[],stories:[],tasks:[],questions:[],assumptions:[]}; let n=0;
      res.forEach((r,i)=>{ if(!r) return; const o=r.o||{}, e=dels[i], key=e.key||("D"+(i+1)), name=String(e.summary||e.name), eid="E"+(i+1), pre=eid+"-";
        const srcE=(o.epics||[]).find(x=>x&&(String(x.scope_key||"")===key||String(x.name||"")===name))||(o.epics||[])[0]||{};
        const S=(o.stories||[]).filter(s=>s&&s.summary&&(!s.epic||!srcE.id||String(s.epic)===String(srcE.id)||(o.epics||[]).length<2));
        if(!S.length){ fail.push({i,name,why:"no work packages came back"}); return; }
        all.epics.push({id:eid,name,scope_key:key,existing_key:srcE.existing_key||""});
        const sIds=new Set(S.map(s=>String(s.id)));
        S.forEach(s=>all.stories.push({...s,id:pre+s.id,epic:eid}));
        (o.tasks||[]).filter(t=>t&&t.summary&&sIds.has(String(t.story))).forEach(t=>all.tasks.push({...t,id:pre+t.id,story:pre+t.story,depends_on:(t.depends_on||[]).map(x=>/^[A-Z][A-Z0-9]+-\d+$/.test(String(x))?String(x):pre+x)}));
        (o.questions||[]).forEach(q=>{ if(q&&!all.questions.includes(q)&&all.questions.length<5) all.questions.push(q); });
        (o.assumptions||[]).forEach(q=>{ if(q&&!all.assumptions.includes(q)&&all.assumptions.length<6) all.assumptions.push(q); }); n++; });
      all.summary=`WBS for ${ov.Project||pjCur().name}: ${n} of ${dels.length} charter deliverables planned, ${all.stories.length} work packages and ${all.tasks.length} sub-tasks.`;
      const ok=n&&(splApply(all,guide,"wbs")||!!(spl.doc&&spl.doc.stories&&spl.doc.stories.length));
      const failTxt=fail.length?` Not planned: ${fail.sort((a,b)=>a.i-b.i).map(f=>`“${f.name}”`).join(", ")} (no answer, or nothing usable came back). Press Generate again to fill them in; the deliverables already planned are reused.`:"";
      spl.msg=ok?(failTxt?`Planned ${n} of ${dels.length} deliverables.`+failTxt:""):"The AI couldn't plan any deliverable this time ("+(fail[0]?fail[0].why:"no answer")+"). Try again in a minute, or add steering to make the plan smaller.";
    }catch(err){ spl.msg=err&&err.switched?"":"Couldn't finish: "+(err.message||err.code||String(err)); }
    spl.busy=false; renderProjSettings(); };
})();
