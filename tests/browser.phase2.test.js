'use strict';
/* Phase 2 in a real browser: the server session is the only sign-in (skipped when Playwright is not installed). */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* not installed */ } }
const { createServer, configFromEnv } = require('./helpers/server');
const PW = 'a long password 1';

async function withApp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }));
  await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const post = async (p, body, cookie) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); return { r, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  const admin = (await post('/auth/setup', { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' })).cookie;
  for (const [e, r] of [['pia@x.org', 'pm'], ['mia@x.org', 'management']]) await post('/api/users', { action: 'add', email: e, name: e.split('@')[0], password: PW, role: r }, admin);
  const pia = (await post('/auth/login', { email: 'pia@x.org', password: PW })).cookie;
  await post('/api/db/set', { path: 'projects/pa/project/scope', data: { a: 1 } }, pia); await post('/api/db/set', { path: 'workspace/projects', data: { list: [{ id: 'pa', name: 'Alpha' }], current: 'pa' } }, pia);
  const browser = await chromium.launch();
  const open = async (email, password) => { const ctx = await browser.newContext(); const page = await ctx.newPage(); const seen = { errors: [] }; page.on('pageerror', e => seen.errors.push(e.message));
    await page.goto(base + '/'); await page.fill('#email', email); await page.fill('#pw', password); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.pmpUser && window.pmpGateOpen === true, null, { timeout: 15000 }); await page.waitForLoadState('load'); await page.waitForTimeout(1200); const ev = async (f, a) => { for (let i = 0; i < 4; i++) { try { return await page.evaluate(f, a); } catch (e) { if (!/context was destroyed|navigation/.test(String(e))) throw e; await page.waitForLoadState('load'); await page.waitForTimeout(800); } } return page.evaluate(f, a); }; return { page, seen, ctx, ev }; };
  try { await fn({ open, base, browser, post, admin, pia }); } finally { await browser.close(); await new Promise(r => app.server.close(r)); } }

test('the server sign-in is the only one: no demo gate, the app reads user and role from the server', { skip: !chromium }, () => withApp(async ({ open }) => {
  const { page, ev } = await open('ann@x.org', 'correct horse battery');
  const r = await ev(() => ({ gate: !!document.getElementById('pmpLogin'), user: window.pmpUser, server: window.pmpMe && window.pmpMe.role, demo: typeof PMP_DEMO !== 'undefined' && PMP_DEMO, html: document.documentElement.outerHTML.includes('PMPilot-Demo') || document.documentElement.outerHTML.includes('pmpilot-demo-pm') }));
  assert.strictEqual(r.gate, false); assert.strictEqual(r.server, 'admin'); assert.strictEqual(r.user.email, 'ann@x.org'); assert.strictEqual(r.user.role, 'Admin'); assert.strictEqual(r.demo, false); assert.strictEqual(r.html, false, 'no demo account or hash in the page');
  assert.strictEqual(await ev(() => typeof pmpDoor.signIn), 'function'); assert.strictEqual((await ev(() => pmpDoor.signIn({ email: 'demo@pmpilot.app', password: 'PMPilot-Demo-2026' }))).ok, false, 'the old demo password does nothing');
}));

test('a PM sees only their projects; Management sees all but cannot write; sign out ends the session', { skip: !chromium }, () => withApp(async ({ open, post, base }) => {
  const pat = await post('/api/users', { action: 'add', email: 'pat@x.org', name: 'pat', password: PW, role: 'pm' }, (await post('/auth/login', { email: 'ann@x.org', password: 'correct horse battery' })).cookie);
  const p = await open('pat@x.org', PW); const mine = await p.ev(async () => ((await (await fetch('/api/db/get?path=workspace/projects')).json()).data || { list: [] }).list.length); assert.strictEqual(mine, 0, 'Pat has no projects in the list');
  assert.strictEqual(await p.ev(async () => (await fetch('/api/db/get?path=projects/pa/project/scope')).status), 403, 'and cannot open Pia\'s project');
  const m = await open('mia@x.org', PW); await m.page.waitForSelector('#pmpViewOnly', { state: 'attached' }); const r = await m.ev(async () => { let blocked = ''; try { await (await window.claude.use('db')).doc('projects/pa/project/scope').set({ x: 1 }); } catch (e) { blocked = e.code; } return { blocked, banner: !!document.getElementById('pmpViewOnly'), list: (await (await fetch('/api/db/get?path=workspace/projects')).json()).data.list.length, read: (await (await fetch('/api/db/get?path=projects/pa/project/scope')).json()).data.a }; });
  assert.strictEqual(r.blocked, 'blocked_by_policy', JSON.stringify(r)); assert.strictEqual(r.banner, true, JSON.stringify(r)); assert.strictEqual(r.list, 1); assert.strictEqual(r.read, 1);
  await m.ev(() => pmpDoor.signOut()); assert.strictEqual(await m.ev(async () => (await fetch('/api/me')).status), 401, 'signing out ends the server session');
}));
