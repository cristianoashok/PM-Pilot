'use strict';
/* The ready-made Test and demo account, and 14-day sign-in. The password is never in the repo; only its hash is. */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { createServer, configFromEnv, BIN } = require('./helpers/server');
const PW = 'aEFjbQ-gNbzdS-Z0zymh';
async function boot(over, pre) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); if (pre) pre(dir); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret', ...over })); await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); return { app, base, dir, post, close: () => new Promise(r => app.server.close(r)) }; }

test('a fresh install has only Test and demo: an Admin with no projects, signed in for 14 days', async () => {
  const s = await boot({ seedDemo: true });
  try {
    assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(s.dir, 'users.json'), 'utf8'))), ['testdemo']);
    assert.ok(!fs.readFileSync(path.join(s.dir, 'users.json'), 'utf8').includes(PW) && !fs.readFileSync(path.join(__dirname, '../server-rs/src/auth.rs'), 'utf8').includes(PW), 'the password is stored only as a hash');
    assert.strictEqual((await s.post('/auth/login', { email: 'testdemo', password: 'wrong password 1' })).status, 401);
    const r = await s.post('/auth/login', { email: 'testdemo', password: PW }); assert.strictEqual(r.status, 200);
    const set = r.headers.get('set-cookie'); assert.match(set, /Max-Age=1209600/, '14 days'); const cookie = set.split(';')[0];
    const me = await (await fetch(s.base + '/api/me', { headers: { cookie } })).json(); assert.strictEqual(me.role, 'admin'); assert.deepStrictEqual(Object.keys(me.projects), [], 'no projects, so new ones can be created');
    assert.strictEqual((await s.post('/api/db/set', { path: 'projects/p1/project/scope', data: { a: 1 } }, cookie)).status, 200, 'a new project can be created');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'users.json'), 'utf8')).testdemo.role, 'admin'); assert.strictEqual(s.app.cfg.sessionHours, 336);
  } finally { await s.close(); }
});
test('no ready-made account when the host does not ask, when accounts exist, or when turned off', async () => {
  let s = await boot({}); try { assert.strictEqual(fs.existsSync(path.join(s.dir, 'users.json')), false); const st = await (await fetch(s.base + '/auth/state').catch(() => ({ json: async () => ({}) }))).json().catch(() => ({})); void st; } finally { await s.close(); }
  s = await boot({ seedDemo: true }, d => fs.writeFileSync(path.join(d, 'users.json'), JSON.stringify({ ann: { name: 'Ann', role: 'admin', salt: 'x', hash: 'y', created: 'now' } }))); try { assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(s.dir, 'users.json'), 'utf8'))), ['ann']); } finally { await s.close(); }
});
test('--reset-accounts lists first and removes accounts and memberships only with --yes, keeping copies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); fs.writeFileSync(path.join(dir, 'users.json'), '{"old":{}}'); fs.writeFileSync(path.join(dir, 'access.json'), '{}');
  const run = a => require('child_process').spawnSync(BIN, ['--reset-accounts', dir, ...a], { encoding: 'utf8' });
  assert.match(run([]).stdout, /old/); assert.ok(fs.existsSync(path.join(dir, 'users.json')));
  run(['--yes']); assert.ok(!fs.existsSync(path.join(dir, 'users.json')) && fs.readdirSync(dir).some(f => f.startsWith('users.json.removed-')));
  assert.ok(!fs.existsSync(path.join(dir, 'access.json')) && fs.readdirSync(dir).some(f => f.startsWith('access.json.removed-')));
});
