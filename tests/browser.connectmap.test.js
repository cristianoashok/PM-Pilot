'use strict';
/* Connect & map in a real browser: Project Z, custom statuses, no story points field, a company standard that covers everything,
   a new status after a sync, and disconnect + reconnect (skipped when Playwright is not installed). Nothing is ever written to Jira. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* not installed */ } }
const { createServer, configFromEnv } = require('./helpers/server');
const PW = 'a long password 1';

async function withMap(mode, fn, opts) { opts = opts || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }));
  await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const post = async (p, body, cookie) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], json: await r.json().catch(() => ({})) }; };
  const admin = (await post('/auth/setup', { name: 'Ann', email: 'ann@x.org', password: PW + '2222' })).cookie; await post('/api/users', { action: 'add', email: 'pia@x.org', name: 'pia', password: PW, role: 'pm' }, admin);
  const pia = (await post('/auth/login', { email: 'pia@x.org', password: PW })).cookie; await post('/api/db/set', { path: 'projects/pa/project/scope', data: { a: 1 } }, pia);
  if (mode === 'std') await post('/api/db/set', { path: 'workspace/company', data: { mapping: { jira: { saved_at: '2026-11-01T00:00:00Z', statuses: { 'To Do': 'To Do', 'In Progress': 'In Progress', 'In Review': 'In Review', Waiting: 'Blocked', Done: 'Done' }, fields: { due: { id: 'duedate', name: 'Due date' }, start: { id: 'customfield_10030', name: 'Start date' }, points: { id: 'customfield_10016', name: 'Story point estimate' } }, types: { Story: 'Task', Epic: 'Epic', 'Sub-task': 'Subtask' } } } } }, admin);
  const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/'); await page.fill('#email', 'pia@x.org'); await page.fill('#pw', PW); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.pmpMe && window.pmpGateOpen === true, null, { timeout: 15000 }); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(2000);
  const ev = (f, a) => page.evaluate(f, a); const clk = async sel => { const ok = await ev(s => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel); assert.ok(ok, 'no element ' + sel); };
  try {
    await ev(() => { curPid = () => 'pa'; db = scopeDb(rawDb, 'pa'); swLocked = () => false; dataset = { data: { milestones: [], team: [], overview: { name: 'Project Z' } }, uploaded: { filename: 'charter.docx' } }; const w = document.getElementById('suWin'); if (w) { w.classList.remove('open'); w.style.display = 'none'; } });
    await ev(async(mode)=>{
     const J=o=>({payload:JSON.stringify(o)});
     const N=30, issues=[]; const dt=(d)=>"2026-12-"+String(d).padStart(2,"0");
     const ST={todo:{name:"To Do",statusCategory:{key:"new"}},prog:{name:"In Progress",statusCategory:{key:"indeterminate"}},rev:{name:"In Review",statusCategory:{key:"indeterminate"}},wait:{name:"Waiting",statusCategory:{key:"indeterminate"}},done:{name:"Done",statusCategory:{key:"done"}}};
     if(mode==="custom"){ ST.rev={name:"UAT",statusCategory:{key:"indeterminate"}}; ST.wait={name:"On hold",statusCategory:{key:"indeterminate"}}; ST.wont={name:"Won't do",statusCategory:{key:"done"}}; ST.park={name:"Parked"}; }
     for(let i=1;i<=N;i++){ const c=i%8; let st=c===0||c===1?ST.done:c===2?ST.rev:c===3?ST.wait:c===4||c===5?ST.prog:ST.todo; if(mode==="custom"&&i===9) st=ST.wont; if(mode==="custom"&&i===11) st=ST.park;
      const epic=i%10===0, sub=i%7===0&&!epic; const fl={summary:"Item "+i,status:st,issuetype:{name:epic?"Epic":sub?"Sub-task":"Story",hierarchyLevel:epic?1:sub?-1:0,subtask:sub},assignee:i%3===0?{displayName:"Zed Q",accountId:"z9"}:i%3===1?{displayName:"Ray Kim",emailAddress:"ray@acme.com",accountId:"a1"}:{displayName:"Mia Wu",accountId:"m3"},duedate:dt(i%27+1),customfield_10030:dt(Math.max(1,i%27-3)),customfield_10031:i%2?dt(i%20+1):null,customfield_10020:i%3?[{id:1,name:"Sprint 4",state:"active",boardId:1}]:null,labels:[],priority:{name:"Medium"},timetracking:i%4?{originalEstimate:"2d",originalEstimateSeconds:57600,timeSpentSeconds:28800}:{},issuelinks:st===ST.wait?[{type:{name:"Blocks",inward:"is blocked by",outward:"blocks"},inwardIssue:{key:"PZ-1"}}]:[],resolution:st===ST.done?{name:"Done"}:st.name==="Won't do"?{name:"Won't Do"}:null};
      if(mode!=="nopoints") fl.customfield_10016=i%5?3:null; if(st.name==="Won't do") fl.resolution={name:"Won't Do"};
      issues.push({key:"PZ-"+i,fields:fl}); }
     window.__issues=issues; window.__calls=[];
     mcp={callTool:async(s,t,a)=>{ window.__calls.push(t); if(t==="getAccessibleAtlassianResources") return J([{id:"c1",url:"https://acme.atlassian.net",name:"acme"}]);
      if(t==="getVisibleJiraProjects") return J({values:[{key:"PZ",name:"Project Z",avatarUrls:{}},{key:"WEB",name:"Website",avatarUrls:{}}]});
      if(t==="getJiraProjectIssueTypesMetadata") return J({issueTypes:[{id:"1",name:"Story",hierarchyLevel:0},{id:"2",name:"Epic",hierarchyLevel:1},{id:"3",name:"Sub-task",subtask:true,hierarchyLevel:-1}]});
      if(t==="getJiraIssueTypeMetaWithFields"){ const F=[{fieldId:"summary",name:"Summary",schema:{type:"string",system:"summary"}},{fieldId:"assignee",name:"Assignee",schema:{type:"user",system:"assignee"}},{fieldId:"duedate",name:"Due date",schema:{type:"date",system:"duedate"}},{fieldId:"priority",name:"Priority",schema:{type:"priority"}},{fieldId:"labels",name:"Labels",schema:{type:"array",items:"string"}},{fieldId:"timetracking",name:"Time tracking",schema:{type:"timetracking"}},{fieldId:"issuelinks",name:"Linked issues",schema:{type:"array",items:"issuelinks"}},{fieldId:"customfield_10020",name:"Sprint",schema:{type:"array",items:"json",custom:"com.pyxis.greenhopper.jira:gh-sprint"}},{fieldId:"customfield_10030",name:"Start date",schema:{type:"date",custom:"x:datepicker"}},{fieldId:"customfield_10031",name:"Target date",schema:{type:"date",custom:"x:datepicker"}}]; if(mode!=="nopoints") F.push({fieldId:"customfield_10016",name:"Story point estimate",schema:{type:"number",custom:"x:float"}}); return J({total:F.length,fields:F}); }
      if(t==="searchJiraIssuesUsingJql") return J({issues,isLast:true});
      if(t==="getJiraBoardConfig") throw {code:"tool_error",message:"not in this connector"};
      return J({}); }};
     integ={...(integ||{}),jira:null};
     },mode);
    await ev(withMia => { teamMembers = [{ name: 'Ray Kim', email: 'ray@acme.com', role: 'Dev', group: 'Dev', joined: '2026-01-01', left: '', aliases: [] }, { name: 'Zed Q', role: 'QA', group: 'QA', joined: '2026-01-01', left: '', aliases: [] }].concat(withMia ? [{ name: 'Mia Wu', role: 'UX', group: 'UX', joined: '2026-01-01', left: '', aliases: [] }] : [], teamMembers || []).filter((m, i, a) => a.findIndex(x => x.name === m.name) === i); }, mode === 'std' || mode === 'nopoints');
    await ev(() => { openProjSettings('psConn'); const s = document.createElement('style'); s.textContent = '#pjEmptyHint{display:none!important}'; document.head.appendChild(s); document.body.classList.remove('pj-empty'); }); await page.waitForTimeout(1200);
    await fn({ page, ev, clk, errors, connect: async () => { await ev(async () => { await cvPick({ id: 'c1', url: 'https://acme.atlassian.net' }, { key: 'PZ', name: 'Project Z' }); }); await page.waitForTimeout(3500); } });
  } finally { await browser.close(); await new Promise(r => app.server.close(r)); } }

const SUM = () => { const R = cmRes(); return { counts: R.counts, st: Object.fromEntries(R.statuses.map(s => [s.name, [s.lane || '', s.src]])), f: Object.fromEntries(R.fields.map(f => [f.key, [f.fid || '', f.src]])), p: Object.fromEntries(R.people.map(x => [x.name, x.src])), t: Object.fromEntries(R.types.map(x => [x.name, [x.kind, x.src]])) }; };

test('Project Z: Certain, Suggested and Needs you, with history', { skip: !chromium }, () => withMap('z', async ({ ev, connect, errors, page }) => {
  await connect(); await ev(() => { const tr = []; for (let i = 1; i <= 6; i++) tr.push({ key: 'PZ-' + i, from: 'In Review', to: 'Done', at: '2026-11-0' + i }); CV.hist = { tr, st: {} }; CM.memo = null; });
  const r = await ev(SUM); assert.deepStrictEqual(r.st['To Do'], ['To Do', 'certain']); assert.deepStrictEqual(r.st['In Progress'], ['In Progress', 'certain']); assert.deepStrictEqual(r.st.Done, ['Done', 'certain']);
  assert.deepStrictEqual(r.st['In Review'], ['In Review', 'suggested'], 'In review comes from the history'); assert.deepStrictEqual(r.st.Waiting, ['Blocked', 'suggested'], 'Blocked comes from the blocked-by links');
  assert.deepStrictEqual(r.f.due, ['duedate', 'certain']); assert.deepStrictEqual(r.f.owner, ['assignee', 'certain']); assert.deepStrictEqual(r.f.sprint, ['customfield_10020', 'certain']);
  assert.deepStrictEqual(r.f.start, ['customfield_10030', 'suggested']); assert.deepStrictEqual(r.f.points, ['customfield_10016', 'suggested']); assert.strictEqual(r.p['Ray Kim'], 'certain'); assert.strictEqual(r.p['Zed Q'], 'suggested'); assert.strictEqual(r.p['Mia Wu'], 'needs');
  assert.deepStrictEqual(r.t.Epic, ['Epic', 'certain']); assert.deepStrictEqual(r.t['Sub-task'], ['Subtask', 'certain']); assert.strictEqual(r.counts.need, 1);
  assert.match(await ev(() => document.querySelector('.cmbar').innerText), /1 left to map/); assert.deepStrictEqual(await ev(() => window.__calls.filter(c => /^(transitionJiraIssue|editJiraIssue|createJiraIssue|addComment)/.test(c))), [], 'nothing is written to Jira');
  assert.deepStrictEqual(errors, []); }));

test('custom statuses UAT, On hold and Won\'t do', { skip: !chromium }, () => withMap('custom', async ({ ev, connect }) => {
  await connect(); const r = await ev(SUM); assert.deepStrictEqual(r.st.UAT, ['In Progress', 'certain']); assert.deepStrictEqual(r.st['On hold'], ['Blocked', 'suggested']); assert.deepStrictEqual(r.st["Won't do"], ['Leave out', 'suggested']); assert.deepStrictEqual(r.st.Parked, ['', 'needs'], 'a status with no category waits in the Needs you tray');
  assert.strictEqual(await ev(() => document.querySelectorAll('.cmtray [data-cmchip]').length), 1); }));

test('no story points field: nothing to map, the row says what is lost, and the page is All set', { skip: !chromium }, () => withMap('nopoints', async ({ ev, connect }) => {
  await connect(); const r = await ev(SUM); assert.deepStrictEqual(r.f.points, ['', 'none']); assert.strictEqual(r.counts.need, 0); assert.match(await ev(() => document.querySelector('[data-cmrow="points"]').innerText), /Without it: the burn-up and velocity count items instead of points/); assert.ok(await ev(() => /All set/.test(document.querySelector('.cmall')?.innerText || ''))); }));

test('a company standard that covers everything: applied straight away, All set, saved and synced', { skip: !chromium }, () => withMap('std', async ({ ev, connect }) => {
  await connect(); const r = await ev(SUM); assert.strictEqual(r.counts.need, 0); assert.deepStrictEqual(r.st['In Review'], ['In Review', 'standard']); assert.deepStrictEqual(r.f.points, ['customfield_10016', 'standard']);
  assert.ok(await ev(() => CV.confirmed), 'applied and saved without a click'); assert.ok(await ev(() => /All set/.test(document.querySelector('.cmall')?.innerText || ''))); }));

test('changes: move by menu, undo, Reset to auto, save, then a new status after a sync, then disconnect and reconnect', { skip: !chromium }, () => withMap('z', async ({ ev, clk, connect, page }) => {
  await connect(); await clk('[data-cmcm="In Progress"]'); await clk('#cvMenu [data-k="mv"]'); await clk('#cvMenu [data-k="l:Blocked"]'); await page.waitForTimeout(300);
  let r = await ev(SUM); assert.deepStrictEqual(r.st['In Progress'], ['Blocked', 'you']); assert.ok(await ev(() => !!CV.draft)); await clk('#v2Toast [data-v2undo]'); await page.waitForTimeout(200); r = await ev(SUM); assert.deepStrictEqual(r.st['In Progress'], ['In Progress', 'certain']); assert.ok(await ev(() => !CV.draft), 'undo leaves nothing unsaved');
  await clk('[data-cmcm="In Progress"]'); await clk('#cvMenu [data-k="mv"]'); await clk('#cvMenu [data-k="l:Blocked"]'); await clk('#cmSave'); await page.waitForTimeout(3500);
  assert.ok(await ev(() => CV.confirmed && !CV.draft)); assert.strictEqual(await ev(() => cnCfg.status['In Progress']), 'Blocked');
  await ev(() => { const I = window.__issues; I.push({ key: 'PZ-90', fields: { ...JSON.parse(JSON.stringify(I[0].fields)), summary: 'New', status: { name: 'Staging', statusCategory: { key: 'indeterminate' } } } }); }); await ev(async () => { await syncJira(); }); await page.waitForTimeout(1200);
  assert.match(await ev(() => document.getElementById('cvBn')?.innerText || ''), /Jira has a new status, Staging\./); assert.strictEqual(await ev(() => jiraSnap.items.find(i => i.key === 'PZ-90').status), 'In Progress', 'until mapped the item keeps its Jira category');
  await ev(() => document.getElementById('cvBnGo').click()); await page.waitForTimeout(1200); assert.strictEqual(await ev(() => CM.f), 'needs'); assert.deepStrictEqual(await ev(() => [...document.querySelectorAll('.cmtray [data-cmchip]')].map(e => e.dataset.cmchip)), ['Staging']);
  await ev(() => cvDisconnect(document.body)); await clk('#cvDcGo'); await page.waitForTimeout(800); assert.ok(await ev(() => !cvConnected())); await connect();
  r = await ev(SUM); assert.deepStrictEqual(r.st['In Progress'], ['Blocked', 'you'], 'the saved mapping survives a reconnect to the same project'); assert.ok(await ev(() => CV.confirmed)); }));
