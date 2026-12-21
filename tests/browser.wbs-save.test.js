'use strict';
/* Planning & WBS keeps an edit with the real save path on (real server, real project database): edit a cell, reload the project, the edit is still there.
   Drawing the screen must not save; only a change does. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* not installed */ } }
const { createServer, configFromEnv } = require('./helpers/server'); const PW = 'a long password 1';
/* the charter is a private project file: kept out of the public repository, so this check is skipped where it is missing */
const CHARTER_FILE = path.join(__dirname, 'fixtures', 'warrenville-charter.docx'), CHARTER = fs.existsSync(CHARTER_FILE) ? fs.readFileSync(CHARTER_FILE).toString('base64') : '';

test('Planning & WBS: an edit is saved by the real save path and is there after the project is reloaded; redrawing does not save', { skip: !chromium || !CHARTER }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }));
  await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const post = async (p, body, cookie) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], json: await r.json().catch(() => ({})) }; };
  const admin = (await post('/auth/setup', { name: 'Ann', email: 'ann@x.org', password: PW + '2222' })).cookie; await post('/api/users', { action: 'add', email: 'pia@x.org', name: 'pia', password: PW, role: 'pm' }, admin);
  const pia = (await post('/auth/login', { email: 'pia@x.org', password: PW })).cookie; await post('/api/db/set', { path: 'projects/pa/project/scope', data: { a: 1 } }, pia);
  const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(); const errors = []; let sets = 0; page.on('request', r => { if (r.method() === 'POST' && /\/api\/db\/set/.test(r.url()) && /project\/wbs_plan/.test(r.postData() || '')) sets++; }); page.on('pageerror', e => errors.push(e.message));
  const boot = async () => { await page.goto(base + '/'); if (await page.$('#email')) { await page.fill('#email', 'pia@x.org'); await page.fill('#pw', PW); await page.keyboard.press('Enter'); } await page.waitForFunction(() => window.pmpMe && window.pmpGateOpen === true, null, { timeout: 15000 }); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1500);
    await page.evaluate(() => { curPid = () => 'pa'; db = scopeDb(rawDb, 'pa'); swLocked = () => false; const w = document.getElementById('suWin'); if (w) { w.classList.remove('open'); w.style.display = 'none'; } }); };
  const ev = (g, a) => page.evaluate(g, a);
  try {
    await boot();
    await ev(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], 'warrenville-charter.docx')); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text };
      const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'warrenville-charter.docx'); dataset = { data: d, uploaded: { filename: 'warrenville-charter.docx' } }; await db.doc('project/dataset').set(JSON.parse(JSON.stringify(dataset))); }, CHARTER);
    await ev(() => { openProjSettings('psWbs'); }); await page.waitForTimeout(2500);
    const shown = () => ev(() => ({ epics: spEpics().length, stories: spStories().length, vals: [...document.querySelectorAll('#v-wbs input[data-wbk="story"][data-k="summary"]')].map(i => i.value) }));
    let s = await shown(); assert.strictEqual(s.epics, 8); assert.strictEqual(s.stories, 43); assert.strictEqual(s.vals.length, 43, 'every work package is on the screen');
    await page.waitForTimeout(1500); const c0 = sets;
    await ev(() => { for (let i = 0; i < 6; i++) wbRefresh(); }); await page.waitForTimeout(2000); assert.strictEqual(sets, c0, 'redrawing the screen does not save');
    /* edit one work package name on the screen */
    const edited = await ev(() => { const i = document.querySelector('#v-wbs input[data-wbk="story"][data-k="summary"][data-i="1"]'), was = i.value; i.value = was + ' (edited)'; i.dispatchEvent(new Event('change', { bubbles: true })); return was; });
    await page.waitForTimeout(2500); assert.strictEqual(sets, c0 + 1, 'one edit, one save');
    await ev(() => { for (let i = 0; i < 4; i++) wbRefresh(); }); await page.waitForTimeout(1500); assert.strictEqual(sets, c0 + 1, 'redrawing after the edit does not save again');
    /* reload the project */
    await boot(); sets = 0; await ev(async () => { dataset = (await db.doc('project/dataset').get()).data(); await v33load(); }); await ev(() => { openProjSettings('psWbs'); }); await page.waitForTimeout(2500);
    s = await shown(); assert.strictEqual(s.epics, 8, 'no area is added by reloading'); assert.strictEqual(s.stories, 43, 'no work package is added by reloading'); assert.ok(s.vals.includes(edited + ' (edited)'), 'the edit is still there after reload');
    assert.strictEqual(s.vals.filter(v => v === edited).length, 0, 'the old name is gone'); assert.strictEqual(sets, 0, 'reloading and drawing saves nothing');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); await new Promise(r => app.server.close(r)); }
});
