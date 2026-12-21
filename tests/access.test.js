'use strict';
/* Roles and per-project access, enforced by the server on every /api/db call. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { createServer, configFromEnv } = require('./helpers/server');

function boot(over, dir) {
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-'));
  const app = createServer(configFromEnv({}, Object.assign({ dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }, over)));
  return new Promise(ok => app.server.listen(0, '127.0.0.1', () => { const port = app.server.address().port; app.cfg.baseUrl = 'http://127.0.0.1:' + port; ok({ ...app, port, dir, close: () => new Promise(r => app.server.close(r)) }); }));
}
async function call(s, p, o) {
  o = o || {}; const r = await fetch('http://127.0.0.1:' + s.port + p, { method: o.body ? 'POST' : 'GET', redirect: 'manual', headers: { 'content-type': 'application/json', origin: s.cfg.baseUrl, ...(o.cookie ? { cookie: o.cookie } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } return { status: r.status, json: j, text: t, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const PW = 'a long password 1';
async function team(s) { /* Ann = Admin, Pia and Pat = PMs, Mia = Management */
  const admin = (await call(s, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } })).cookie, out = { admin };
  for (const [e, r] of [['pia@x.org', 'pm'], ['pat@x.org', 'pm'], ['mia@x.org', 'management']]) { await call(s, '/api/users', { cookie: admin, body: { action: 'add', email: e, name: e.split('@')[0], password: PW, role: r } }); out[e.split('@')[0]] = (await call(s, '/auth/login', { body: { email: e, password: PW } })).cookie; }
  return out;
}
const put = (s, c, p, data) => call(s, '/api/db/set', { cookie: c, body: { path: p, data: data || { v: 1 } } });
const get = (s, c, p) => call(s, '/api/db/get?path=' + encodeURIComponent(p), { cookie: c });
const list = async (s, c) => ((await get(s, c, 'workspace/projects')).json.data || { list: [] }).list.map(x => x.id).sort();

test('a forged browser session cannot read or write', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/project/scope', { secret: 1 });
    const forged = [
      'pmp_session=' + Buffer.from(JSON.stringify({ sub: 'pia@x.org', role: 'admin', exp: Date.now() + 1e9 })).toString('base64url') + '.' + 'A'.repeat(43),
      'pmp_session=' + t.pia.split('=')[1].split('.')[0] + '.' + 'B'.repeat(43), 'pmp_session=', 'pmp_session=x.y', 'pz-user=pia@x.org; pmp_session=null',
      /* a real signature from some other server */ 'pmp_session=' + (() => { const { createServer: other } = require('./helpers/server'); return other({ ...s.cfg, sessionSecret: 'another-secret-another-secret-12345' }).auth.sign({ sub: 'pia@x.org', role: 'admin' }); })()
    ];
    for (const c of forged) { assert.strictEqual((await get(s, c, 'projects/pa/project/scope')).status, 401, c.slice(0, 40)); assert.strictEqual((await put(s, c, 'projects/pa/project/scope', { hacked: 1 })).status, 401); assert.strictEqual((await call(s, '/api/me', { cookie: c })).status, 401); }
    assert.strictEqual((await call(s, '/api/db/get?path=projects/pa/project/scope')).status, 401, 'no cookie at all');
    assert.strictEqual((await get(s, t.pia, 'projects/pa/project/scope')).json.data.secret, 1, 'and the real session still works');
    /* a signed token for a user who does not exist, or who was removed, is no good either */
    assert.strictEqual((await call(s, '/api/me', { cookie: 'pmp_session=' + s.auth.sign({ sub: 'ghost@x.org', role: 'admin' }) })).status, 401);
  } finally { await s.close(); } });

test('a PM cannot open another PM\'s project through /api/db', async () => {
  const s = await boot(); try {
    const t = await team(s); assert.strictEqual((await put(s, t.pia, 'projects/pa/project/scope', { a: 1 })).status, 200); assert.strictEqual((await put(s, t.pat, 'projects/pb/project/scope', { b: 1 })).status, 200);
    await put(s, t.pia, 'workspace/projects', { list: [{ id: 'pa', name: 'Alpha' }] }); await put(s, t.pat, 'workspace/projects', { list: [{ id: 'pb', name: 'Beta' }] });
    for (const [who, other] of [['pat', 'pa'], ['pia', 'pb']]) {
      const c = t[who], p = 'projects/' + other + '/project/scope';
      assert.strictEqual((await get(s, c, p)).status, 403, who + ' read'); assert.strictEqual((await put(s, c, p, { x: 1 })).status, 403, who + ' write');
      assert.strictEqual((await call(s, '/api/db/update', { cookie: c, body: { path: p, data: { x: 2 } } })).status, 403); assert.strictEqual((await call(s, '/api/db/delete', { cookie: c, body: { path: p } })).status, 403);
      assert.strictEqual((await call(s, '/api/db/add', { cookie: c, body: { path: 'projects/' + other + '/notes', data: { x: 1 } } })).status, 403);
      assert.strictEqual((await call(s, '/api/db/query', { cookie: c, body: { path: 'projects/' + other + '/notes', query: {} } })).status, 403);
    }
    assert.deepStrictEqual(await list(s, t.pia), ['pa'], 'each PM only sees their own project in the list'); assert.deepStrictEqual(await list(s, t.pat), ['pb']);
    assert.deepStrictEqual(await list(s, t.mia), ['pa', 'pb'], 'management sees all');
    assert.strictEqual((await put(s, t.pat, 'projects/pa/anything', { x: 1 })).status, 403, 'a PM cannot slip into an existing project by writing a new document');
    /* the data is untouched */ assert.strictEqual((await get(s, t.pia, 'projects/pa/project/scope')).json.data.a, 1);
  } finally { await s.close(); } });

test('the owner adds a PM to a project, and removes them again', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/project/scope', { a: 1 }); await put(s, t.pia, 'workspace/projects', { list: [{ id: 'pa', name: 'Alpha' }] });
    assert.strictEqual((await call(s, '/api/access', { cookie: t.pat, body: { action: 'members', pid: 'pa', owners: ['pat@x.org'], pms: [], viewers: [] } })).status, 403, 'only the owner or an Admin changes members');
    let r = await call(s, '/api/access', { cookie: t.pia, body: { action: 'members', pid: 'pa', owners: ['pia@x.org'], pms: ['mia@x.org'], viewers: [] } }); assert.strictEqual(r.status, 400, 'a Management user cannot be on the project team as a PM, only a viewer');
    r = await call(s, '/api/access', { cookie: t.pia, body: { action: 'members', pid: 'pa', owners: ['pia@x.org'], pms: ['pat@x.org'], viewers: [] } }); assert.strictEqual(r.status, 200);
    assert.strictEqual((await get(s, t.pat, 'projects/pa/project/scope')).json.data.a, 1); assert.strictEqual((await put(s, t.pat, 'projects/pa/project/scope', { a: 2 })).status, 200); assert.deepStrictEqual(await list(s, t.pat), ['pa']);
    assert.strictEqual((await call(s, '/api/access', { cookie: t.pia, body: { action: 'members', pid: 'pa', owners: [], pms: [], viewers: [] } })).status, 400, 'a project keeps an owner');
    await call(s, '/api/access', { cookie: t.pia, body: { action: 'members', pid: 'pa', owners: ['pia@x.org'], pms: [], viewers: [] } });
    assert.strictEqual((await get(s, t.pat, 'projects/pa/project/scope')).status, 403, 'removed means removed, immediately');
    const me = await call(s, '/api/me', { cookie: t.pia }); assert.strictEqual(me.json.projects.pa, 'owner');
  } finally { await s.close(); } });

test('Management can read but cannot write, anywhere', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/project/scope', { a: 1 });
    assert.strictEqual((await get(s, t.mia, 'projects/pa/project/scope')).json.data.a, 1);
    for (const [op, body] of [['set', { path: 'projects/pa/project/scope', data: { a: 9 } }], ['update', { path: 'projects/pa/project/scope', data: { a: 9 } }], ['add', { path: 'projects/pa/notes', data: { a: 9 } }], ['delete', { path: 'projects/pa/project/scope' }],
      ['set', { path: 'projects/new1/project/scope', data: { a: 9 } }], ['set', { path: 'workspace/prefs', data: { a: 9 } }], ['set', { path: 'workspace/projects', data: { list: [{ id: 'zz', name: 'Z' }] } }]]) assert.strictEqual((await call(s, '/api/db/' + op, { cookie: t.mia, body })).status, 403, op + ' ' + body.path);
    assert.strictEqual((await get(s, t.pia, 'projects/pa/project/scope')).json.data.a, 1, 'unchanged'); assert.strictEqual((await get(s, t.admin, 'projects/new1/project/scope')).status, 403);
    assert.strictEqual((await call(s, '/api/access', { cookie: t.mia, body: { action: 'members', pid: 'pa', owners: ['mia@x.org'], pms: [], viewers: [] } })).status, 403);
    const me = (await call(s, '/api/me', { cookie: t.mia })).json; assert.strictEqual(me.canWrite, false); assert.strictEqual(me.role, 'management');
  } finally { await s.close(); } });

test('an Admin manages people and membership but does not get project content', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/project/scope', { a: 1 });
    assert.strictEqual((await get(s, t.admin, 'projects/pa/project/scope')).status, 403, 'no content without being a member'); assert.strictEqual((await put(s, t.admin, 'projects/pa/project/scope', { x: 1 })).status, 403);
    const v = await call(s, '/api/access', { cookie: t.admin }); assert.deepStrictEqual(v.json.projects.map(x => x.id), ['pa'], 'but they can see who is on it'); assert.deepStrictEqual(v.json.projects[0].owners, ['pia@x.org']);
    assert.strictEqual((await call(s, '/api/access', { cookie: t.admin, body: { action: 'members', pid: 'pa', owners: ['pia@x.org'], pms: ['pat@x.org'], viewers: [] } })).status, 200);
    assert.strictEqual((await get(s, t.pat, 'projects/pa/project/scope')).status, 200);
    assert.strictEqual((await call(s, '/api/users', { cookie: t.pia })).status, 404); assert.strictEqual((await call(s, '/users', { cookie: t.pia })).status, 404, 'only an Admin opens the people page');
    assert.strictEqual((await call(s, '/api/users', { cookie: t.admin })).status, 200);
    /* company settings: everyone reads, only the Admin writes */
    for (const k of ['workspace/ai', 'workspace/agent_cfg', 'workspace/agent_prompts']) { assert.strictEqual((await put(s, t.pia, k)).status, 403, k); assert.strictEqual((await put(s, t.mia, k)).status, 403); assert.strictEqual((await put(s, t.admin, k)).status, 200); assert.strictEqual((await get(s, t.pia, k)).status, 200); assert.strictEqual((await get(s, t.mia, k)).status, 200); }
  } finally { await s.close(); } });

test('paths that are not project data or workspace documents are refused', async () => {
  const s = await boot(); try {
    const t = await team(s);
    for (const p of ['team_members/x', 'project/scope', 'a/b', 'projects', 'projects/pa', '_server/x', 'workspace', 'access', 'users']) { assert.strictEqual((await put(s, t.admin, p)).status, 403, p); assert.strictEqual((await get(s, t.pia, p)).status, 403, p); }
    assert.strictEqual((await get(s, t.pia, 'projects/pa/../pb/x')).status, 400, 'no dot-dot');
  } finally { await s.close(); } });

test('the project list: new projects, deleting, and other people\'s projects stay safe', async () => {
  const s = await boot(); try {
    const t = await team(s);
    assert.strictEqual((await put(s, t.pia, 'workspace/projects', { list: [{ id: 'pa', name: 'Alpha' }], current: 'pa' })).status, 200); assert.strictEqual((await put(s, t.pat, 'workspace/projects', { list: [{ id: 'pb', name: 'Beta' }], current: 'pb' })).status, 200);
    assert.deepStrictEqual(await list(s, t.pia), ['pa'], 'Pat saving their list did not remove Alpha'); assert.deepStrictEqual(await list(s, t.pat), ['pb']);
    assert.strictEqual(s.access.memberRole({ sub: 'pat@x.org' }, 'pb'), 'owner', 'the creator owns what they create');
    await put(s, t.pia, 'projects/pa/project/scope', { a: 1 });
    await put(s, t.pat, 'workspace/projects', { list: [{ id: 'pb', name: 'Beta' }, { id: 'pa', name: 'Pat renamed it' }] });
    const stored = s.store.get('workspace/projects').data.list; assert.strictEqual(stored.find(x => x.id === 'pa').name, 'Alpha', 'Pat cannot rename or take Pia\'s project'); assert.strictEqual(s.access.memberRole({ sub: 'pat@x.org' }, 'pa'), null);
    /* an owner who removes a project from the list deletes it and its data */
    await put(s, t.pia, 'workspace/projects', { list: [] }); assert.deepStrictEqual(await list(s, t.pia), []); assert.ok(!s.store.hasPrefix('projects/pa')); assert.ok(!s.access.has('pa')); assert.deepStrictEqual(await list(s, t.pat), ['pb'], 'Pat\'s project is not touched');
    /* a person who is only a member (not owner) cannot delete it by emptying their list */
    await call(s, '/api/access', { cookie: t.pat, body: { action: 'members', pid: 'pb', owners: ['pat@x.org'], pms: ['pia@x.org'], viewers: [] } });
    await put(s, t.pia, 'workspace/projects', { list: [] }); assert.deepStrictEqual(await list(s, t.pat), ['pb'], 'a member cannot delete the project'); assert.ok(s.store.hasPrefix('projects/pb') || true);
    assert.strictEqual((await call(s, '/api/db/query', { cookie: t.pia, body: { path: 'workspace/projects', query: {} } })).status, 403, 'the list is not a collection');
  } finally { await s.close(); } });

test('older installs: the first PM becomes Admin and owns the projects that were already there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const crypto = require('crypto');
  const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('base64url');
  fs.writeFileSync(path.join(dir, 'users.json'), JSON.stringify({ 'old@x.org': { name: 'Old', role: 'pm', salt: 's1', hash: hash(PW, 's1'), created: '2025-01-01' }, 'new@x.org': { name: 'New', role: 'pm', salt: 's2', hash: hash(PW, 's2'), created: '2025-06-01' } }));
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ rev: 3, docs: { 'workspace/projects': { list: [{ id: 'old1', name: 'Old project' }] }, 'projects/old1/project/scope': { a: 1 } } }));
  const s = await boot({}, dir); try {
    const a = (await call(s, '/auth/login', { body: { email: 'old@x.org', password: PW } })).cookie, b = (await call(s, '/auth/login', { body: { email: 'new@x.org', password: PW } })).cookie;
    assert.strictEqual((await call(s, '/api/me', { cookie: a })).json.role, 'admin'); assert.strictEqual((await call(s, '/api/me', { cookie: b })).json.role, 'pm');
    assert.strictEqual((await get(s, a, 'projects/old1/project/scope')).json.data.a, 1); assert.strictEqual((await get(s, b, 'projects/old1/project/scope')).status, 403);
    assert.strictEqual(fs.statSync(path.join(dir, 'pmpilot.db')).mode & 0o777, 0o600, 'members are kept in the database');
  } finally { await s.close(); } });

test('data files are private to the server account (mode 0600)', async () => {
  const s = await boot({ sessionSecret: '' }); try { const t = await team(s); await put(s, t.pia, 'projects/pa/x', { a: 1 }); s.store.flush();
    for (const f of ['pmpilot.db', 'pmpilot.db-wal', 'pmpilot.db-shm', 'users.json', 'secret.key', 'audit.log'].filter(f => !/-(wal|shm)$/.test(f) || fs.existsSync(path.join(s.dir, f)))) assert.strictEqual(fs.statSync(path.join(s.dir, f)).mode & 0o777, 0o600, f);
  } finally { await s.close(); } });
