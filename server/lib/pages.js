'use strict';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - PM Pilot</title>
<style>:root{--bg:#fff;--fg:#18181b;--mut:#52525b;--line:#d4d4d8;--ac:#18181b;--acfg:#fff;--bad:#b91c1c}@media(prefers-color-scheme:dark){:root{--bg:#0b0b0d;--fg:#f4f4f5;--mut:#a1a1aa;--line:#3f3f46;--ac:#f4f4f5;--acfg:#18181b;--bad:#f87171}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
main{width:100%;max-width:380px}h1{font-size:1.4rem;margin:0 0 4px}p{color:var(--mut);margin:0 0 18px}label{display:block;font-size:.85rem;margin:12px 0 4px}
input,select{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit}
button{margin-top:18px;width:100%;padding:11px;border:0;border-radius:8px;background:var(--ac);color:var(--acfg);font:inherit;font-weight:600;cursor:pointer}button.sec{background:transparent;color:var(--fg);border:1px solid var(--line)}
.err{color:var(--bad);min-height:1.4em;margin-top:10px;font-size:.9rem}table{width:100%;border-collapse:collapse;font-size:.9rem}td,th{text-align:left;padding:8px 4px;border-bottom:1px solid var(--line)}main.wide{max-width:760px}</style></head><body>${body}</body></html>`;
const form = (title, intro, fields, action, btn) => shell(title, `<main><h1>${esc(title)}</h1><p>${esc(intro)}</p><form id="f">${fields}<div class="err" id="e" role="alert"></div><button>${esc(btn)}</button></form></main>
<script>document.getElementById('f').onsubmit=async ev=>{ev.preventDefault();const b=Object.fromEntries(new FormData(ev.target));const r=await fetch('${action}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});const j=await r.json().catch(()=>({}));if(r.ok)location.href='/';else document.getElementById('e').textContent=j.error||'Could not sign in';};</script>`);
module.exports = {
  login: () => form('Sign in', 'PM Pilot is for project managers and management.', '<label for="email">Email or username</label><input id="email" name="email" autocomplete="username" required><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required>', '/auth/login', 'Sign in'),
  setup: () => form('Create the first account', 'This account becomes the Admin and can add everyone else.', '<label for="name">Your name</label><input id="name" name="name" autocomplete="name" required><label for="email">Email or username</label><input id="email" name="email" autocomplete="username" required><label for="pw">Password (10 characters or more)</label><input id="pw" name="password" type="password" minlength="10" autocomplete="new-password" required>', '/auth/setup', 'Create account'),
  noAccess: (name, why) => shell('No access', `<main><h1>No access</h1><p>${esc(why || ((name || 'This account') + ' is not a project manager or part of management. Ask an Admin to give you access.'))}</p><a href="/auth/logout"><button class="sec" type="button">Sign out</button></a></main>`),
  users: () => shell('People and access', `<main class="wide"><h1>People and access</h1><p>Admin manages people, company settings and who is on each project. PMs read and write the projects they are on. Management reads every project and never writes. Anyone else has no access.</p>
<h2 style="font-size:1rem">People</h2><table id="t"></table><div class="err" id="e" role="alert"></div>
<h2 style="font-size:1rem;margin-top:24px">Add a person</h2><form id="f"><label>Name</label><input name="name" required><label>Email or username</label><input name="email" required><label>Temporary password (10+ characters)</label><input name="password" type="password" minlength="10" required><label>Role</label><select name="role"><option value="pm">Project manager</option><option value="management">Management (view only)</option><option value="admin">Admin</option><option value="none">No access</option></select><button>Add person</button></form>
<h2 style="font-size:1rem;margin-top:24px">Projects and who is on them</h2><p>Owners run the project and can change who is on it. Other PMs can read and write it. Viewers can read it. Management users read every project anyway; list them here only to show who follows it.</p><div id="pj"></div><div class="err" id="e2" role="alert"></div>
<p style="margin-top:24px"><a href="/audit">Audit log</a> · <a href="/">Back to PM Pilot</a></p></main>
<script>
const R={admin:'Admin',pm:'Project manager',management:'Management (view only)',none:'No access'};
const $=id=>document.getElementById(id);const el=(t,a,k)=>{const n=document.createElement(t);Object.entries(a||{}).forEach(([x,v])=>{if(x==='text')n.textContent=v;else n.setAttribute(x,v)});(k||[]).forEach(c=>n.appendChild(c));return n};
let PEOPLE=[];
async function load(){const r=await fetch('/api/users');const j=await r.json();PEOPLE=j.users;const t=$('t');t.textContent='';
 t.appendChild(el('tr',{},['Name','Email','Role',''].map(h=>el('th',{text:h}))));
 j.users.forEach(u=>{const sel=el('select',{'data-e':u.email},Object.entries(R).map(([k,v])=>{const o=el('option',{value:k,text:v});if(k===u.role)o.selected=true;return o}));
  t.appendChild(el('tr',{},[el('td',{text:u.name}),el('td',{text:u.email}),el('td',{},[sel]),el('td',{},[el('button',{class:'sec','data-r':u.email,type:'button',style:'margin:0;padding:6px 10px;width:auto',text:'Remove'})])]));});
 loadAccess();}
async function loadAccess(){const r=await fetch('/api/access');const j=await r.json();const box=$('pj');box.textContent='';
 if(!j.projects.length){box.appendChild(el('p',{text:'No projects yet. A project appears here when a PM creates it in PM Pilot.'}));return;}
 j.projects.forEach(p=>{const d=el('div',{style:'border:1px solid var(--line);border-radius:10px;padding:12px;margin:10px 0'});d.appendChild(el('b',{text:p.name}));
  [['owners','Owners (PM or Admin)'],['pms','Other PMs'],['viewers','Viewers']].forEach(([k,lab])=>{d.appendChild(el('label',{text:lab}));d.appendChild(el('input',{'data-p':p.id,'data-k':k,value:(p[k]||[]).join(', '),placeholder:'email, email'}));});
  d.appendChild(el('button',{type:'button','data-save':p.id,text:'Save people on this project'}));box.appendChild(d);});}
async function act(b){const r=await fetch('/api/users',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});const j=await r.json();if(!r.ok)$('e').textContent=j.error;else{$('e').textContent='';load();}}
document.addEventListener('change',e=>{if(e.target.dataset.e)act({action:'role',email:e.target.dataset.e,role:e.target.value});});
document.addEventListener('click',async e=>{const d=e.target.dataset;if(d.r&&confirm('Remove '+d.r+'?'))act({action:'remove',email:d.r});
 if(d.save){const g=k=>document.querySelector('[data-p="'+d.save+'"][data-k="'+k+'"]').value.split(/[,;\s]+/).filter(Boolean);
  const r=await fetch('/api/access',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'members',pid:d.save,owners:g('owners'),pms:g('pms'),viewers:g('viewers')})});const j=await r.json();$('e2').textContent=r.ok?'Saved.':j.error;if(r.ok)loadAccess();}});
$('f').onsubmit=ev=>{ev.preventDefault();act({action:'add',...Object.fromEntries(new FormData(ev.target))});ev.target.reset();};load();</script>`),
  audit: () => shell('Audit log', `<main class="wide"><h1>Audit log</h1><p>Who did what and when, written by the server. Lines cannot be edited or removed from PM Pilot. Only an Admin sees this page. No document text, keys or passwords are kept here.</p>
<p id="ok" role="status"></p><form id="f" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px"><div><label>Search</label><input name="q"></div><div><label>Person (email)</label><input name="user"></div><div><label>Project id</label><input name="project"></div><div><label>Action starts with</label><input name="action" placeholder="db. / jira. / auth."></div><div><label>From</label><input name="since" type="datetime-local"></div><div><label>To</label><input name="until" type="datetime-local"></div></form>
<p><button id="go" type="button" style="width:auto;padding:8px 14px">Show</button> <button class="sec" id="csv" type="button" style="width:auto;padding:8px 14px">Export CSV</button> <button class="sec" id="json" type="button" style="width:auto;padding:8px 14px">Export JSON</button></p>
<div style="overflow:auto"><table id="t"></table></div><p style="margin-top:24px"><a href="/users">People and access</a> · <a href="/">Back to PM Pilot</a></p></main>
<script>
const $=id=>document.getElementById(id);const el=(t,x)=>{const n=document.createElement(t);n.textContent=x==null?'':x;return n};
function q(extra){const f=new FormData($('f'));const p=new URLSearchParams();for(const [k,v] of f){if(!v)continue;p.set(k,(k==='since'||k==='until')?new Date(v).toISOString():v);}Object.entries(extra||{}).forEach(([k,v])=>p.set(k,v));return p.toString();}
async function load(){const r=await fetch('/api/audit?'+q({limit:500}));const j=await r.json();if(!r.ok){$('ok').textContent=j.error;return;}
 $('ok').textContent=j.integrity.ok?'Integrity check passed: '+j.integrity.entries+' lines, none changed or removed.':'Integrity check FAILED at line '+j.integrity.firstBadLine+'. The file was changed outside PM Pilot.';
 const t=$('t');t.textContent='';const h=document.createElement('tr');['When','Person','Action','Project','Target','Detail'].forEach(x=>h.appendChild(el('th',x)));t.appendChild(h);
 j.rows.forEach(r=>{const tr=document.createElement('tr');[new Date(r.at).toLocaleString(),r.user,r.action+(r.ok===false?' (failed)':''),r.project,r.target,r.detail].forEach(x=>tr.appendChild(el('td',x)));t.appendChild(tr);});}
$('go').onclick=load;$('csv').onclick=()=>{location.href='/api/audit?'+q({format:'csv',limit:5000})};$('json').onclick=()=>{location.href='/api/audit?'+q({format:'json',limit:5000})};load();</script>`)
};
