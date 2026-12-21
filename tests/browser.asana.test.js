'use strict';
/* Asana in a real browser, through the real server and a fake Asana: connect, auto-map, save, sync, a new section after a sync,
   disconnect and reconnect. Read only: the fake refuses every write and the test checks none was tried. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* not installed */ } }
const { createServer, configFromEnv } = require('./helpers/server'); const fake = require('./fixtures/asana-fake');
const PW = 'a long password 1';

async function withAsana(fn, mode) {
  const f = await fake.start({ mode: mode || 'board' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret', asana: { token: 'tok-asana', base: f.base } }));
  await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const post = async (p, body, cookie) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], json: await r.json().catch(() => ({})) }; };
  const admin = (await post('/auth/setup', { name: 'Ann', email: 'ann@x.org', password: PW + '2222' })).cookie; await post('/api/users', { action: 'add', email: 'pia@x.org', name: 'pia', password: PW, role: 'pm' }, admin);
  const pia = (await post('/auth/login', { email: 'pia@x.org', password: PW })).cookie; await post('/api/db/set', { path: 'projects/pa/project/scope', data: { a: 1 } }, pia);
  const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/'); await page.fill('#email', 'pia@x.org'); await page.fill('#pw', PW); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.pmpMe && window.pmpGateOpen === true, null, { timeout: 15000 }); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(2000);
  const ev = (g, a) => page.evaluate(g, a);
  try {
    await ev(() => { curPid = () => 'pa'; db = scopeDb(rawDb, 'pa'); swLocked = () => false; dataset = { data: { milestones: [], team: [], overview: { name: 'Site' } }, uploaded: { filename: 'charter.docx' } }; const w = document.getElementById('suWin'); if (w) { w.classList.remove('open'); w.style.display = 'none'; }
      teamMembers = [{ name: 'Ray Kim', email: 'ray@acme.com', role: 'Dev', group: 'Dev', joined: '2026-01-01', left: '', aliases: [] }, { name: 'Zed Q', role: 'QA', group: 'QA', joined: '2026-01-01', left: '', aliases: [] }].concat(teamMembers || []); integ = { ...(integ || {}), jira: null }; });
    await ev(() => { openProjSettings('psConn'); const s = document.createElement('style'); s.textContent = '#pjEmptyHint{display:none!important}'; document.head.appendChild(s); document.body.classList.remove('pj-empty'); }); await page.waitForTimeout(1200);
    const connect = async () => { await ev(async () => { await asPick({ gid: '77', name: 'Acme' }, { gid: '555', name: 'Website relaunch' }); }); await page.waitForTimeout(3000); };
    await fn({ page, ev, errors, connect, f, app, admin });
  } finally { await browser.close(); await new Promise(r => app.server.close(r)); await f.close(); }
}
const SUM = () => { const R = cmRes(); return { counts: R.counts, st: Object.fromEntries(R.statuses.map(s => [s.name, [s.lane || '', s.src]])), f: Object.fromEntries(R.fields.map(f => [f.key, [f.fid || '', f.src]])), p: Object.fromEntries(R.people.map(x => [x.name, x.src])), t: Object.fromEntries(R.types.map(x => [x.name, [x.kind, x.src]])) }; };

test('Asana: connect through the server, auto-map, save, sync', { skip: !chromium }, () => withAsana(async ({ ev, connect, errors, f, page, admin, app }) => {
  assert.strictEqual(await ev(() => window.pmpMe.asana), true, 'the server says Asana is set up');
  await connect(); assert.strictEqual(await ev(() => cvTool()), 'asana'); assert.strictEqual(await ev(() => CV.scan.n), 30);
  const r = await ev(SUM);
  assert.deepStrictEqual(r.st.Done, ['Done', 'certain']); assert.deepStrictEqual(r.st.Completed, ['Done', 'certain']);
  assert.deepStrictEqual(r.st['To do'], ['To Do', 'suggested']); assert.deepStrictEqual(r.st.Doing, ['In Progress', 'suggested']); assert.deepStrictEqual(r.st['In review'], ['In Review', 'suggested']); assert.deepStrictEqual(r.st['Waiting on client'], ['Blocked', 'suggested']);
  assert.deepStrictEqual(r.f.owner, ['assignee', 'certain']); assert.deepStrictEqual(r.f.due, ['duedate', 'certain']); assert.deepStrictEqual(r.f.start, ['start_on', 'certain']); assert.deepStrictEqual(r.f.est, ['timetracking', 'certain']); assert.deepStrictEqual(r.f.priority, ['priority', 'certain']);
  assert.strictEqual(r.f.points[0], 'customfield_902'); assert.strictEqual(r.f.sprint[0], '', 'Asana has no sprints');
  assert.strictEqual(r.p['Ray Kim'], 'certain'); assert.strictEqual(r.p['Zed Q'], 'suggested', 'the team list has no email for Zed, so it is a name match'); assert.strictEqual(r.p['Mia Wu'], 'needs');
  assert.deepStrictEqual(r.t.Task, ['Task', 'certain']); assert.deepStrictEqual(r.t.Milestone, ['Milestone', 'certain']);
  const head = await ev(() => document.querySelector('#cmConnLine')?.innerText || ''); assert.match(head, /Asana · Website relaunch/); assert.match(await ev(() => document.body.innerText), /Nothing is written to Asana/);
  /* place the one person, save, sync */
  await ev(() => cmSetPerson('Mia Wu', 'Mia Wu')); await ev(async () => { await cmSave(); }); await page.waitForTimeout(2500);
  const s = await ev(() => ({ n: jiraSnap?.items?.length, ok: CV.confirmed, a: jiraSnap?.items?.find(x => x.key === '1002') })); assert.strictEqual(s.n, 30); assert.strictEqual(s.ok, true); assert.ok(s.a.start && s.a.due && s.a.owner, 'owner, start and due arrive: ' + JSON.stringify(s.a));
  assert.strictEqual(await ev(() => jiraSnap.items.find(x => x.key === '1007').status), 'Blocked'); assert.strictEqual(await ev(() => jiraSnap.items.filter(x => x.status === 'Done').length) > 5, true);
  assert.match(await ev(() => document.getElementById('jiraline').textContent), /Asana Website relaunch: 30 items/);
  assert.deepStrictEqual(f.S.writes, [], 'nothing is written to Asana'); assert.ok(f.S.calls.every(c => c.startsWith('GET ')));
  const log = await (await fetch(app.cfg.baseUrl + '/api/audit?limit=50', { headers: { cookie: admin } })).json().catch(() => ({})); assert.match(JSON.stringify(log), /asana\.getAsanaProjectData/, 'the read is in the audit log');
  if (process.env.SHOT) { const sh = async (n, w, theme) => { await page.setViewportSize({ width: w, height: 1300 }); await ev(t => { document.documentElement.dataset.theme = t; }, theme); await page.waitForTimeout(500); await page.screenshot({ path: process.env.SHOT + '/asana_' + n + '.png', fullPage: false }); }; await sh('dark1440', 1440, 'dark'); await sh('light1440', 1440, 'light'); await sh('phone390', 390, 'dark'); }
  assert.deepStrictEqual(errors, []); }));

test('Asana: a new section after a sync is flagged, and a reconnect keeps the saved mapping', { skip: !chromium }, () => withAsana(async ({ ev, connect, page, f }) => {
  await connect(); await ev(() => cmSetPerson('Mia Wu', 'Mia Wu')); await ev(async () => { await cmSave(); }); await page.waitForTimeout(2000);
  f.S.move = { 1001: 'Legal review' }; await ev(async () => { await syncJira(); }); await page.waitForTimeout(1500);
  assert.match(await ev(() => document.getElementById('cvBn')?.innerText || ''), /Asana has a new status, Legal review/);
  await ev(() => { const n = (CV.attn || []).find(a => a.name === 'Legal review'); return !!n; });
  await ev(async () => { integ = { ...integ, asana: null }; CV.confirmed = false; }); await ev(async () => { await asPick({ gid: '77', name: 'Acme' }, { gid: '555', name: 'Website relaunch' }); }); await page.waitForTimeout(2500);
  assert.strictEqual(await ev(() => CV.confirmed), true, 'the mapping is back without asking again'); assert.strictEqual((await ev(SUM)).p['Mia Wu'], 'you'); }));

test('Asana: a project that uses a Status field maps that field, and a plain project asks about every section', { skip: !chromium }, async () => {
  await withAsana(async ({ ev, connect }) => { await connect(); const r = await ev(SUM); assert.deepStrictEqual(r.st.Shipped, ['Done', 'certain']); assert.deepStrictEqual(r.st.Working, ['In Progress', 'suggested']); assert.deepStrictEqual(r.st['Not started'], ['To Do', 'suggested']); }, 'statusfield');
  await withAsana(async ({ ev, connect }) => { await connect(); const r = await ev(SUM); assert.deepStrictEqual(r.st['Untitled section'], ['', 'needs']); assert.ok(r.counts.need >= 1); }, 'plain');
});
