/*@@layer v2p124.js*/
/* v2p124 - charter reading and screen fixes (Dec 1). */
const P124={file:null};

/* 1. A numbered section title ("7. Deliverables") is a heading, not one more item of the list above it.
      A numbered line is a heading when it is a short title (no end mark, title case) and it does not continue
      a numbered list (the line above is not item n-1). The text is kept exactly; only how the line is read changes. */
function p124TitleCase(rest){ const t=String(rest||"").trim(), w=t.split(/\s+/); if(!t||w.length>8||/[.;:,!?)]$/.test(t)||!/^[A-Z]/.test(t)||/\|/.test(t)) return false;
  const small=/^(?:of|and|the|for|to|in|on|a|an|by|with|&|or|at|vs\.?)$/i, sig=w.filter(x=>!small.test(x)&&/[A-Za-z]/.test(x)); return sig.length>0&&sig.every(x=>/^[A-Z(“"]/.test(x)); }
/* only a known charter section name ("Deliverables", "Success Criteria", "Roles & Responsibilities", "Assumptions & Risks") counts;
   a numbered outline of work areas ("5. Community Development") stays a list */
function p124SectionName(t){ try{ if(ilSection(t)) return true; if(typeof ilKeepHead==="function"&&ilKeepHead(t)) return true; }catch(e){}
  return /\b(?:background|mission|vision|links?|contacts?|description|end\s+goal|goals?|objectives?|key\s+tasks|deliverables?|success\s+(?:criteria|measures|factors)|roles?|responsibilit(?:y|ies)|assumptions?|risks?|constraints?|scope|budget|schedule|timeline|milestones?|stakeholders?|purpose|overview|approvals?|sign[-\s]?off|governance|communications?|dependencies|summary|introduction)\b/i.test(String(t||"").trim()); }
(function(){ const _f=blkFromText; blkFromText=function(text,opt){ const L=String(text||"").replace(/\r/g,"").split("\n"); let prev=null;
    const out=L.map(line=>{ const t=line.trim(); if(!t) return line; const m=t.match(/^(\d{1,2})\.\s+(.+)$/);
      if(!m){ prev=null; return line; } const n=+m[1], cont=prev&&prev.item&&n===prev.n+1;
      if(!cont&&p124TitleCase(m[2])&&p124SectionName(m[2])){ prev={n,item:false}; return line.replace(/^(\s*\d{1,2})\./,"$1\u2024"); }
      prev={n,item:true}; return line; });
    const r=_f.call(this,out.join("\n"),opt); const fix=s=>typeof s==="string"?s.replace(/(\d)\u2024/g,"$1."):s;
    try{ r.blocks.forEach(b=>{ b.text=fix(b.text); if(Array.isArray(b.path)) b.path=b.path.map(fix); if(b.loc) b.loc.section=(b.path||[]).join(" > "); }); r.tables.forEach(T=>{ if(Array.isArray(T.path)) T.path=T.path.map(fix); }); }catch(e){ console.error(e); }
    return r; }; })();

/* 2. Import brings in only what is written in the document. Whatever the AI read adds that is not in the document
      (dates, names, milestones, risks, scope, budget, advice) is dropped before the review screen. "Fill with AI" in What's
      missing stays; nothing else is suggested. */
function p124InDoc(src,v){ try{ return cdIn(src,v); }catch(e){ return false; } }
function p124DateInDoc(src,iso){ try{ return !!iso&&tbDateForms(iso).some(f=>src.includes(" "+tbN(f)+" ")); }catch(e){ return false; } }
const P124_CONTACT=/^(?:direct\s+|main\s+|work\s+|office\s+|organization\s+|org\s+)?(?:e-?mail|phone|telephone|tel|mobile|cell|fax|website|web\s*site|web|url|address|contact)(?:\s+(?:address|number|no\.?))?$/i;
const p124NotPerson=n=>P124_CONTACT.test(String(n||"").trim());
function p124Strip(out,text){ if(!out||typeof out!=="object") return out; const src=CD_WORDS(text), ov=out.overview=out.overview||{};
  ["organization","objective","methodology","go_live","sponsor","manager"].forEach(k=>{ const v=ov[k]; if(v==null||v==="") return; if(Array.isArray(v)) return; if(/^\d{4}-\d{2}-\d{2}$/.test(String(v))){ if(!p124DateInDoc(src,v)) ov[k]=""; } else if(!p124InDoc(src,v)) ov[k]=""; });
  ["tools","out_of_scope","constraints","assumptions","scope","in_scope"].forEach(k=>{ if(Array.isArray(ov[k])) ov[k]=ov[k].filter(x=>p124InDoc(src,typeof x==="string"?x:(x&&(x.name||x.text||x.item))||"")); });
  ["project_start","project_end"].forEach(k=>{ if(out[k]&&!p124DateInDoc(src,out[k])) out[k]=""; });
  if(Array.isArray(out.team)) out.team=out.team.filter(p=>p&&p.name&&!p124NotPerson(p.name)&&p124InDoc(src,p.name));
  if(Array.isArray(out.scope)) out.scope=out.scope.filter(x=>x&&p124InDoc(src,x.name||x.title||""));
  if(Array.isArray(out.milestones)) out.milestones=out.milestones.filter(m=>m&&p124InDoc(src,m.name||m.milestone||"")).map(m=>{ if(m.due&&!p124DateInDoc(src,m.due)) m.due=""; return m; });
  if(Array.isArray(out.risks)) out.risks=out.risks.filter(r=>r&&p124InDoc(src,r.risk||r.name||r.title||""));
  ["gate_reviews","decisions","success_factors","budget_advice","advice","ratings"].forEach(k=>{ delete out[k]; });
  return out; }
(function(){ const _c=callAgent; callAgent=async function(key,stage,input){ const res=await _c.apply(this,arguments);
    try{ if(key==="charterin"&&res&&res.out&&typeof input==="string"){ const i=input.indexOf("\n\nCHARTER TEXT:"); if(i>=0) p124Strip(res.out,input.slice(i+15)); } }catch(e){ console.error(e); }
    return res; }; })();
/* no AI placement of document blocks, and no AI suggestions unless the PM presses "Suggest wording with AI" in a Fill pop-up */
(function(){ const _a=aiAllows; aiAllows=function(key){ if(key==="blockplace") return false; return _a.apply(this,arguments); }; })();
(function(){ const _s=v2Suggest; v2Suggest=async function(){ if(!P124.fillAI) return; return _s.apply(this,arguments); }; })();
document.addEventListener("click",e=>{ if(e.target&&e.target.closest&&e.target.closest("[data-gsug]")){ P124.fillAI=true; setTimeout(()=>{ P124.fillAI=false; },0); } },true);

/* 3. People: contact lines of a table (Direct Email, Phone, Website) are not people */
(function(){ const _b=buildFromCharter; buildFromCharter=function(){ const d=_b.apply(this,arguments);
    try{ if(d&&Array.isArray(d.team)) d.team=d.team.filter(p=>!p124NotPerson(p&&p.name)); const tb=d&&d.meta&&d.meta.tb; const L=tb&&tb.lists&&tb.lists.people;
      if(L&&Array.isArray(L.rows)){ L.rows=L.rows.filter(r=>!p124NotPerson(r&&r.label)); L.count=L.rows.length; if(Array.isArray(L.missed)) L.missed=L.missed.filter(x=>!p124NotPerson(x)); } }catch(e){ console.error(e); }
    try{ const ch=p124CodeParts(d); if(ch&&ch.risks&&d.meta&&d.meta.record_baseline&&typeof cvSnap==="function") d.meta.record_baseline.risks=cvSnap({risks:d.risks}).risks; }catch(e){ console.error(e); }
    try{ p124Settle(d); }catch(e){ console.error(e); } return d; }; })();
/* In scope comes only from the document's In Scope list (never from Deliverables or an AI list), and "Assumption:" / "Risk:" lines
   under an Assumptions or Risks heading become the charter's assumptions and risks, word for word. */
function p124CodeParts(d){ const cd=d&&d.meta&&d.meta.cd; if(!cd||!cd.ledger) return; const B=cd.ledger.blocks||[], ov=d.overview=d.overview||{};
  const flat=cd.scope&&cd.scope.length===1&&!cd.scope[0].letter&&cd.scope[0].items&&cd.scope[0].items.length;
  if(flat){ const norm=x=>tbN(String(x||"").replace(/^\s*\d{1,2}[.)]\s+/,"")); const old=d.epics||[];
    d.epics=cd.scope[0].items.map((it,i)=>{ const o=old.find(e=>norm(e.summary||e.name)===norm(it.name))||{}; return Object.assign({key:"DEL-"+(i+1),description:"",owner:"",status:"To Do",start:"",due:""},o,{key:"DEL-"+(i+1),summary:it.name}); }); }
  { const D=B.filter(e=>(e.type==="list"||e.type==="para")&&(Array.isArray(e.path)?e.path:String(e.path||"").split(" > ")).some(h=>/\bdeliverables?\b/i.test(h))&&!/\bin\s*scope\b/i.test(String(e.path||""))).map(e=>String(e.text||"").replace(/\s+/g," ").trim()).filter(Boolean);
    if(D.length&&!(d.deliverables||[]).length) d.deliverables=D; }
  const A=[], R=[], used=[];
  B.forEach(e=>{ if(!(e.type==="list"||e.type==="para")) return; const head=(Array.isArray(e.path)?e.path:String(e.path||"").split(" > ")).slice().reverse().find(h=>/\b(assumptions?|risks?)\b/i.test(h)); if(!head) return;
    const t=String(e.text||"").replace(/\s+/g," ").trim(); let m;
    if((m=t.match(/^assumptions?\s*:\s*(.+)$/i))){ A.push(m[1]); used.push([e,"assumptions"]); return; }
    if((m=t.match(/^risks?\s*:\s*(.+)$/i))){ const x=m[1], s2=x.match(/^(.*?)\s+[—–-]\s+((?:mitigat|confirm|reduce|plan|address|avoid)\w*\b.*)$/i); R.push(s2?{risk:s2[1].trim(),mitigation:s2[2].trim()}:{risk:x,mitigation:""}); used.push([e,"risks"]); } });
  const changed={}; if(R.length&&!(d.risks||[]).length){ changed.risks=true; d.risks=R.map((r,i)=>({id:"R"+(i+1),risk:r.risk,mitigation:r.mitigation,probability:"",impact:"",owner:"",status:"Open",source:"charter"})); }
  if(A.length&&!String(ov.Assumptions||"").trim()){ ov.Assumptions=A.join("\n"); if(Array.isArray(cd.assumptions)&&!cd.assumptions.length) cd.assumptions=A.slice(); if(cd.base&&Array.isArray(cd.base.assumptions)&&!cd.base.assumptions.length) cd.base.assumptions=A.slice(); }
  used.forEach(([e,f])=>{ if(e.state!=="placed"){ e.state="placed"; e.field=f; e.how="Placed by code"; e.rule=f==="risks"?"Risk line":"Assumption line"; delete e.dest; } }); return changed; }

/* 4. The Source check screen is gone. What it asked the PM is settled by code: PDF tables are taken as read, a conflict keeps the
      value of the document the project is read from, and a block code could not place is kept in the charter as written. */
function p124Settle(d){ const cd=scOpen_(d); if(!cd||!cd.ledger) return; const L=cd.ledger; let ch=false;
  (L.tables||[]).forEach(t=>{ if(t.confirm==="pending"){ t.confirm="ok"; ch=true; } });
  (L.conflicts||[]).forEach(c=>{ if(c.resolved) return; const v=(c.values||[]).find(x=>x.primary)||(c.values||[])[0]; if(v){ c.choice=v.file; c.resolved=true; c.by="Document the project is read from"; ch=true; } });
  (L.blocks||[]).forEach(e=>{ if(scLeaf(e)&&(e.state==="waiting"||e.state==="suggested")){ e.state="kept"; e.dest=IL.dests.notes; e.how="Kept as charter section"; e.rule="kept as written"; delete e.pm; delete e.field; delete e.suggest; ch=true; } });
  if(ch){ try{ if(L.conflicts&&L.conflicts.length) cfApply(d); }catch(e){} try{ scRebuild(d); }catch(e){} } }
scOpen=function(){ return null; };
(function(){ const _r=renderUpload; renderUpload=function(){ try{ if(pjUp&&pjUp.draft) p124Settle(pjUp.draft); }catch(e){} const r=_r.apply(this,arguments); try{ p124AfterUpload(); }catch(e){ console.error(e); } return r; }; })();
(function(){ const _s=saveCharter; saveCharter=async function(){ try{ if(pjUp&&pjUp.draft) p124Settle(pjUp.draft); }catch(e){} return _s.apply(this,arguments); }; })();

/* 5. Review: no "AI missed" / "The AI listed" notes; Charter step: Next works when the document is already read, Retry reads the same file again */
(function(){ const _rc=readCharter; readCharter=async function(f){ if(f&&f.name&&typeof f.arrayBuffer==="function") P124.file=f; return _rc.apply(this,arguments); }; })();
function p124AfterUpload(){ const S=pjUp, b=document.getElementById("suBody"); if(!S||!b) return;
  b.querySelectorAll(".tbmsg").forEach(p=>{ if(/^(AI missed|The AI listed|The AI read the budget)/.test(p.textContent.trim())) p.remove(); }); b.querySelectorAll(".tbmsgs").forEach(x=>{ if(!x.children.length) x.remove(); });
  if(S.stage==="pick"){ const nx=document.getElementById("v7Next"), ready=!(typeof V7!=="undefined"&&V7.files&&V7.files.length);
    if(nx&&ready&&(S.draft||P124.file)){ nx.disabled=false; nx.onclick=()=>{ if(S.draft){ pjUp.stage="review"; renderUpload(); } else readCharter(P124.file); }; }
    if(P124.file) b.querySelectorAll(".v2err button").forEach(x=>{ if(x.textContent.trim()==="Retry") x.onclick=()=>readCharter(P124.file); }); } }

/* 6. Budget: no budget in the charter is $0, not $1 */
(function(){ const _g=v2Gauge; v2Gauge=function(d){ const bud=(d&&d.budget)||[], tot=bud.reduce((a,x)=>a+(+x.budget||0),0);
    if(!tot) return `<div class="p124nob"><span class="v2eyb">Project budget</span><span class="v2btot">$0</span><p class="v2lbl">No budget in the charter. Add one in the charter or in What's missing.</p></div>`; return _g.apply(this,arguments); }; })();

/* 7. Report log: whether the window counts as visible (a hidden window runs its timers late) */
(function(){ const _s=rlgState; rlgState=function(){ let r=_s.apply(this,arguments); try{ r+=" visible="+document.visibilityState; }catch(e){} return r; }; })();
try{ document.addEventListener("visibilitychange",()=>{ try{ rlgAdd("nav","window "+document.visibilityState); }catch(e){} }); }catch(e){}

/* 8. Breadcrumb: page names, not internal tab names ("Team list", not "Tlist") */
const P124_PAGE={tlist:"Team list",tleave:"Leave & cover",thist:"Change history",raid:"Decisions",scope:"Scope log",log:"Meetings",mlog:"Meeting log",radar:"Risk Analysis",psettings:"Project settings",scopedef:"Scope statement",wchecks:"Weekly checks",whatif:"What if",dprompts:"Agent prompts",prompts:"Agent prompts",facts:"Facts",audit:"Audit log",source:"Source documents",deadlock:"Deadlock",gate:"Gate review",agenda:"Agenda",raci:"RACI chart"};
(function(){ const _p=pbPage; pbPage=function(){ const p=_p.apply(this,arguments); const k=String(p||"").toLowerCase().replace(/\s+/g,""); return P124_PAGE[k]||p; }; })();

/* 9. Same file again: the charter step asks whether to read it again or use the earlier read.
      A file is recognised by its fingerprint (SHA-256 of its bytes), not its name. The last read of each project is kept with it. */
async function p124Hash(f){ try{ const b=await crypto.subtle.digest("SHA-256",await f.arrayBuffer()); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }catch(e){ return ""; } }
async function p124LastRead(){ try{ if(typeof db==="undefined"||!db) return null; const s=await db.doc("project/charter_last_read").get(); return s&&s.exists?s.data():null; }catch(e){ return null; } }
async function p124SaveRead(h,name){ try{ if(typeof db==="undefined"||!db||!h||!pjUp) return; if(!(pjUp.draft||pjUp.stage==="guided")) return;
    await db.doc("project/charter_last_read").set({hash:h,filename:name||pjUp.filename||"",at:new Date().toISOString(),state:JSON.stringify(pjUp)}); }catch(e){ console.error(e); } }
function p124Ask(prev,name,noCancel){ return new Promise(res=>{ const d=document.createElement("dialog"); d.className="p124dlg"; d.setAttribute("aria-labelledby","p124T");
    const when=(()=>{ try{ return new Date(prev.at).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}); }catch(e){ return ""; } })();
    d.innerHTML=`<h2 id="p124T">This file was read before</h2><p><b></b> is the same file PM Pilot read${when?" on "+when:""}. Use that read, or read the file again?</p><p class="p124sub">Reading again replaces what was found. Using the earlier read keeps it exactly as it was.</p><div class="p124b">${noCancel?"":'<button type="button" class="pp-btn v2keep" data-a="cancel">Cancel</button>'}<span class="p124sp"></span><button type="button" class="pp-btn v2keep" data-a="again">Read it again</button><button type="button" class="pp-btn pp-btn--primary v2keep" data-a="use">Use the earlier read</button></div>`;
    d.querySelector("b").textContent=name||prev.filename||"This file"; document.body.appendChild(d);
    const done=a=>{ try{ d.close(); }catch(e){} d.remove(); res(a); };
    d.querySelectorAll("[data-a]").forEach(b=>b.onclick=()=>done(b.dataset.a)); d.addEventListener("cancel",e=>{ e.preventDefault(); if(!noCancel) done("cancel"); });
    try{ d.showModal(); }catch(e){ d.setAttribute("open",""); } setTimeout(()=>d.querySelector('[data-a="use"]').focus(),20); }); }
(function(){ const _rc=readCharter; readCharter=async function(f){ const isFile=f&&f.name&&typeof f.arrayBuffer==="function";
    let h=""; if(isFile){ h=await p124Hash(f);
      if(h&&!P124.reread){ const prev=await p124LastRead(); if(prev&&prev.hash===h&&prev.state){ const a=await p124Ask(prev,f.name);
          if(a==="again") P124.again=true;
          if(a==="cancel"){ if(pjUp&&pjUp.stage!=="pick"){ pjUp.stage="pick"; } renderUpload(); return; }
          if(a==="use"){ try{ const st=JSON.parse(prev.state); pjUp=Object.assign(st,{filename:f.name}); P124.file=f; renderUpload(); try{ v2Toast("Using the earlier read of "+f.name); }catch(e){} return; }catch(e){ console.error(e); } } } } }
    if(P124.reread||P124.again){ try{ AIC.bypass.add("charterin"); }catch(e){} } P124.again=false; P124.name=isFile?f.name:"";
    P124.reread=false; const r=await _rc.apply(this,arguments); if(h) await p124SaveRead(h,f.name); return r; }; })();
/* Retry and Next on the charter step mean "read it again": no question */
(function(){ const _a=p124AfterUpload; p124AfterUpload=function(){ _a.apply(this,arguments); const S=pjUp, b=document.getElementById("suBody"); if(!S||!b||S.stage!=="pick"||!P124.file) return;
    b.querySelectorAll(".v2err button").forEach(x=>{ if(x.textContent.trim()==="Retry") x.onclick=()=>{ P124.reread=true; readCharter(P124.file); }; });
    const nx=document.getElementById("v7Next"); if(nx&&!S.draft&&!(typeof V7!=="undefined"&&V7.files&&V7.files.length)) nx.onclick=()=>{ P124.reread=true; readCharter(P124.file); }; }; })();

/* a reading saved before this question existed (the AI's saved reading of the same document) asks the same question instead of being used silently */
try{ AIC_ASK.add("charterin"); }catch(e){}
(function(){ const _a=aicAsk; aicAsk=function(key,at){ if(key!=="charterin") return _a.apply(this,arguments);
    return p124Ask({at,filename:P124.name},P124.name,true).then(a=>a==="again"?"new":"reuse"); }; })();

/* 10. Charter page: a Deliverables section, copied word for word from the document's Deliverables list */
(function(){ const _pg=chsPage; chsPage=function(which){ let h=_pg.apply(this,arguments);
    try{ const d=which==="original"?(dataset&&dataset.data):projectData(), L=(d&&d.deliverables)||[]; if(!L.length) return h;
      const sec=chsSec("violet",MT_I.check,"Deliverables",`<ul class="chsul p124del">${L.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`,"").replace('class="pp-card rxcard chsec"','class="pp-card rxcard chsec chswide"');
      const k=h.indexOf(">Milestones<"); const at=k>=0?h.lastIndexOf("<section",k):-1; h=at>=0?h.slice(0,at)+sec+h.slice(at):h+sec; }catch(e){ console.error(e); }
    return h; }; })();
/* Risk Analysis: the open-risk count sits on the Risk Log tab, not on Work checks (Work checks has its own results) */
try{ delete DS_KID_BADGE.wchecks; DS_KID_BADGE.radar="radarBadge"; apRender(); }catch(e){}
