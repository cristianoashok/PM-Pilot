'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const os = require('os');
const root = path.join(__dirname, '..'); const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* none */ } }
const { createServer, configFromEnv } = require('./helpers/server');

test('dependencies are pinned to exact versions, Dependabot watches npm, the repository URL is set', () => {
  const p = JSON.parse(rd('package.json')); for (const g of [p.dependencies, p.devDependencies]) for (const [k, v] of Object.entries(g || {})) assert.match(v, /^\d+\.\d+\.\d+$/, k + ' is pinned');
  assert.match(rd('.github/dependabot.yml'), /package-ecosystem: npm/); assert.doesNotMatch(p.repository.url || p.repository, /your-name/); assert.match(p.repository.url, /github\.com\/[^/]+\/pm-pilot/);
});
test('SECURITY.md, docs/data.md and the README Security section say what they must', () => {
  const s = rd('SECURITY.md'); assert.match(s, /privately/i); assert.match(s, /working days/); assert.match(s, /Supported versions/);
  const d = rd('docs/data.md'); for (const t of ['pmpilot.db', 'audit.log', 'Atlassian', 'never stored', 'Hide names and emails']) assert.ok(d.toLowerCase().includes(t.toLowerCase()), t);
  const r = rd('README.md'); assert.match(r, /\n## Security\n/); assert.match(r, /secure by default; the company secures its own hosting/); assert.doesNotMatch(r + s + d, /fully secure/i);
  for (const t of ['sign-in', 'Roles', 'Approvals', 'Audit', 'CSP', 'Hosting', 'HTTPS', 'MFA', 'backups', 'disk encryption', 'AI provider contracts', 'security testing']) assert.ok(new RegExp(t, 'i').test(r), t);
});
test('the database is written with mode 0600', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' })); await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = app.cfg.baseUrl;
  try {
    const r = await fetch(base + '/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' }) }); const cookie = r.headers.get('set-cookie').split(';')[0];
    assert.strictEqual((await fetch(base + '/api/db/set', { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ path: 'workspace/x', data: { a: 1 } }) })).status, 200);
    for (const f of ['pmpilot.db', 'pmpilot.db-wal', 'pmpilot.db-shm']) if (fs.existsSync(path.join(dir, f))) assert.strictEqual(fs.statSync(path.join(dir, f)).mode & 0o777, 0o600, f);
  } finally { await new Promise(r => app.server.close(r)); }
});
test('the app shows "Where your data goes" in Account & privacy, listing every agent', { skip: !chromium }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' })); await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  await fetch(base + '/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' }) });
  const b = await chromium.launch(); try { const page = await (await b.newContext()).newPage(); await page.goto(base + '/'); await page.fill('#email', 'ann@x.org'); await page.fill('#pw', 'correct horse battery'); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.pmpMe && window.pmpGateOpen === true, null, { timeout: 15000 }); await page.waitForLoadState('networkidle');
    const r = await page.evaluate(() => { const h = document.createElement('div'); document.body.appendChild(h); stAcct(h); const c = h.querySelector('#pmpData'); return { has: !!c, text: c ? c.textContent : '', n: Object.keys(PMP_STEP_NAMES).filter(k => !c || !c.textContent.includes(PMP_STEP_NAMES[k])).length, twice: (stAcct(h), h.querySelectorAll('#pmpData').length) }; });
    assert.ok(r.has); assert.strictEqual(r.n, 0); assert.strictEqual(r.twice, 1); for (const t of ['What is stored where', 'What is sent to AI providers', 'What is sent to Atlassian', 'What is never stored', 'audit log']) assert.ok(r.text.includes(t), t); assert.ok(!/depending on the step/.test(r.text));
  } finally { await b.close(); app.server.close(); }
});
