'use strict';
/* The Rust server (server-rs) must answer like the Node server (server/). Each check below runs the same requests
   against both, each with its own empty data folder, and compares status, body and the headers that matter.
   Covered so far (Tauri plan stages 2 and 3): pages and headers, first-account setup, sign in and out, wrong
   passwords and the 15-minute pause, People (add, role, password, remove, keep one Admin), the app page and its
   Content Security Policy, files, and that accounts and sessions made by one server work on the other.
   Skipped when the Rust server has not been built (cargo build --release in server-rs). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const RUST = path.join(ROOT, 'server-rs', 'target', 'release', process.platform === 'win32' ? 'pm-pilot-server.exe' : 'pm-pilot-server');
const have = fs.existsSync(RUST);

function start(kind, dataDir, extra) {
  const env = Object.assign({}, process.env, { PMP_DATA_DIR: dataDir, PMP_NO_SEED: '1', PMP_ROOT: ROOT }, extra || {});
  const p = kind === 'node' ? spawn(process.execPath, [path.join(ROOT, 'server', 'desktop.js')], { env, cwd: ROOT }) : spawn(RUST, ['--desktop'], { env, cwd: ROOT });
  return new Promise((ok, no) => {
    let buf = ''; p.stdout.on('data', d => { buf += d; const m = buf.match(/PMP_URL (\S+)/); if (m) ok({ url: m[1], dir: dataDir, stop: () => new Promise(r => { p.on('exit', r); p.stdin.end(); }) }); });
    p.on('error', no); p.dir = dataDir; setTimeout(() => no(new Error(kind + ' did not start')), 15000);
  });
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-parity-'));

/* one request; returns what we compare */
async function call(s, p, opts) {
  opts = opts || {};
  const h = Object.assign({}, opts.headers || {}); if (opts.cookie) h.cookie = opts.cookie; if (opts.body !== undefined) { h['content-type'] = 'application/json'; if (!h.origin) h.origin = s.url; }
  const r = await fetch(s.url + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers: h, body: opts.body === undefined ? undefined : (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)), redirect: 'manual' });
  const text = await r.text();
  const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  const sess = (cookies.find(c => c.startsWith('pmp_session=')) || '').split(';')[0];
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch (e) { return null; } })(), cookies, cookie: sess && sess !== 'pmp_session=' ? sess : '',
    head: ['content-type', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'cache-control', 'content-security-policy', 'location'].reduce((o, k) => { o[k] = r.headers.get(k); return o; }, {}) };
}
/* what must be equal: status, headers, body (JSON with dates removed), and the cookie's attributes (not its signed value) */
function shape(r) {
  const strip = v => JSON.parse(JSON.stringify(v, (k, x) => (k === 'created' ? '<date>' : k === 'id' && typeof x === 'string' && /^[A-Za-z0-9_-]{14}$/.test(x) ? '<id>' : x)));
  return { status: r.status, head: r.head, body: r.json !== null ? strip(r.json) : r.text.replace(/127\.0\.0\.1:\d+/g, 'HOST').replace(/"created":"[^"]*"/g, '"created":"<date>"'), cookies: r.cookies.map(c => c.replace(/=[^;]+;/, '=<v>;')) };
}

async function both(fn) {
  const a = await start('node', tmp()), b = await start('rust', tmp());
  try { return { node: await fn(a), rust: await fn(b) }; } finally { await a.stop(); await b.stop(); }
}

test('Rust server answers like the Node server: setup, sign in, People, pages, files', { skip: !have && 'build server-rs first (cargo build --release)' }, async () => {
  const r = await both(async s => {
    const out = [];
    const q = async (name, p, o) => { const x = await call(s, p, o); out.push([name, shape(x)]); return x; };
    await q('first visit shows setup', '/');
    await q('api before sign-in', '/api/users');
    await q('healthz', '/healthz');
    await q('setup needs a valid name', '/auth/setup', { body: { name: 'Ann', email: 'a b', password: 'correct horse battery' } });
    await q('setup needs a long password', '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'short' } });
    await q('setup from another site is refused', '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' }, headers: { origin: 'https://evil.example' } });
    await q('bad JSON', '/auth/setup', { body: '{not json' });
    const setup = await q('setup', '/auth/setup', { body: { name: 'Ann', email: ' Ann@X.org ', password: 'correct horse battery' } });
    await q('setup only once', '/auth/setup', { body: { name: 'Bob', email: 'bob@x.org', password: 'correct horse battery' } });
    const ck = setup.cookie;
    await q('app page with door', '/', { cookie: ck });
    await q('index.html too', '/index.html', { cookie: ck });
    await q('a file', '/manifest.webmanifest', { cookie: ck });
    await q('a missing file', '/nope.js', { cookie: ck });
    await q('no climbing out', '/../package.json', { cookie: ck });
    await q('People page', '/users', { cookie: ck });
    await q('Audit page', '/audit', { cookie: ck });
    await q('people list', '/api/users', { cookie: ck });
    await q('add a PM', '/api/users', { cookie: ck, body: { action: 'add', name: 'Pat', email: 'pat@x.org', password: 'correct horse battery', role: 'pm' } });
    await q('add the same again', '/api/users', { cookie: ck, body: { action: 'add', name: 'Pat', email: 'pat@x.org', password: 'correct horse battery', role: 'pm' } });
    await q('add with a bad role', '/api/users', { cookie: ck, body: { action: 'add', name: 'Q', email: 'q@x.org', password: 'correct horse battery', role: 'boss' } });
    await q('add management', '/api/users', { cookie: ck, body: { action: 'add', email: 'mo@x.org', password: 'correct horse battery', role: 'management' } });
    await q('add no-access', '/api/users', { cookie: ck, body: { action: 'add', name: 'Nia', email: 'nia', password: 'correct horse battery', role: 'none' } });
    await q('last Admin cannot step down', '/api/users', { cookie: ck, body: { action: 'role', email: 'ann@x.org', role: 'pm' } });
    await q('last Admin cannot be removed', '/api/users', { cookie: ck, body: { action: 'remove', email: 'ann@x.org' } });
    await q('unknown action', '/api/users', { cookie: ck, body: { action: 'fly' } });
    await q('change a password', '/api/users', { cookie: ck, body: { action: 'password', email: 'pat@x.org', password: 'another long password' } });
    await q('password too short', '/api/users', { cookie: ck, body: { action: 'password', email: 'pat@x.org', password: 'x' } });
    await q('old password fails', '/auth/login', { body: { email: 'pat@x.org', password: 'correct horse battery' } });
    const pat = await q('new password works', '/auth/login', { body: { email: 'PAT@x.org', password: 'another long password' } });
    await q('a PM cannot see People', '/api/users', { cookie: pat.cookie });
    await q('a PM gets no People page (app 404 for files)', '/users', { cookie: pat.cookie });
    await q('no-access account is refused', '/auth/login', { body: { email: 'nia', password: 'correct horse battery' } });
    const mo = await q('management signs in', '/auth/login', { body: { email: 'mo@x.org', password: 'correct horse battery' } });
    await q('management may read the app', '/', { cookie: mo.cookie });
    await q('promote to none', '/api/users', { cookie: ck, body: { action: 'role', email: 'mo@x.org', role: 'none' } });
    await q('now no access page', '/', { cookie: mo.cookie });
    await q('now no API', '/api/users', { cookie: mo.cookie });
    await q('remove Pat', '/api/users', { cookie: ck, body: { action: 'remove', email: 'pat@x.org' } });
    await q('removed person is signed out', '/api/users', { cookie: pat.cookie });
    for (let i = 0; i < 9; i++) await q('wrong password ' + (i + 1), '/auth/login', { body: { email: 'ann@x.org', password: 'nope nope nope' } });
    await q('right password after 8 tries is still paused', '/auth/login', { body: { email: 'ann@x.org', password: 'correct horse battery' } });
    await q('a forged cookie', '/', { cookie: 'pmp_session=eyJzdWIiOiJhbm5AeC5vcmcifQ.AAAA' });
    await q('sign out', '/auth/logout', { cookie: ck });
    return out;
  });
  assert.strictEqual(r.rust.length, r.node.length);
  r.node.forEach(([name, n], i) => { const [, x] = r.rust[i]; assert.deepStrictEqual(x, n, 'differs at: ' + name); });
});

test('accounts, sessions and the audit log made by one server work on the other', { skip: !have && 'build server-rs first' }, async () => {
  const dir = tmp();
  const a = await start('node', dir);
  const setup = await call(a, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } });
  await call(a, '/api/users', { cookie: setup.cookie, body: { action: 'add', name: 'Pat', email: 'pat@x.org', password: 'correct horse battery', role: 'pm' } });
  await a.stop();
  const b = await start('rust', dir);
  try {
    assert.strictEqual((await call(b, '/api/users', { cookie: setup.cookie })).status, 200, 'a Node session is valid on Rust');
    const pat = await call(b, '/auth/login', { body: { email: 'pat@x.org', password: 'correct horse battery' } });
    assert.strictEqual(pat.status, 200, 'a password hashed by Node signs in on Rust');
    await call(b, '/api/users', { cookie: setup.cookie, body: { action: 'add', name: 'Rui', email: 'rui@x.org', password: 'rust made this one', role: 'pm' } });
    await call(b, '/auth/logout', { cookie: pat.cookie });
  } finally { await b.stop(); }
  const c = await start('node', dir);
  try {
    assert.strictEqual((await call(c, '/auth/login', { body: { email: 'rui@x.org', password: 'rust made this one' } })).status, 200, 'a password hashed by Rust signs in on Node');
    const audit = await call(c, '/api/audit', { cookie: setup.cookie });
    assert.strictEqual(audit.json.integrity.ok, true, 'the audit chain written by both servers checks out');
    const acts = audit.json.rows.map(x => x.action).reverse();
    assert.deepStrictEqual(acts, ['auth.setup', 'user.add', 'auth.login', 'user.add', 'auth.logout', 'auth.login']);
  } finally { await c.stop(); }
});

/* Stage 4: documents, the project list, who is on which project */
test('Rust server answers like the Node server: documents, project list, access', { skip: !have && 'build server-rs first' }, async () => {
  const r = await both(async s => {
    const out = [];
    const q = async (name, p, o) => { const x = await call(s, p, o); out.push([name, shape(x)]); return x; };
    const db = (op, body, ck) => ({ cookie: ck, body });
    const ann = (await call(s, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } })).cookie;
    for (const [e, role] of [['pat@x.org', 'pm'], ['sam@x.org', 'pm'], ['mo@x.org', 'management']]) await call(s, '/api/users', { cookie: ann, body: { action: 'add', name: e.split('@')[0], email: e, password: 'correct horse battery', role } });
    const login = async e => (await call(s, '/auth/login', { body: { email: e, password: 'correct horse battery' } })).cookie;
    const pat = await login('pat@x.org'), sam = await login('sam@x.org'), mo = await login('mo@x.org');
    await q('me before any project', '/api/me', { cookie: pat });
    await q('rev at start', '/api/db/rev', { cookie: pat });
    await q('empty list', '/api/db/get?path=workspace/projects', { cookie: pat });
    await q('Pat creates two projects', '/api/db/set', db('set', { path: 'workspace/projects', data: { list: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }], current: 'p1' } }, pat));
    await q('Sam creates one', '/api/db/set', db('set', { path: 'workspace/projects', data: { list: [{ id: 'p3', name: 'Gamma' }] } }, sam));
    await q('Pat sees only hers', '/api/db/get?path=workspace/projects', { cookie: pat });
    await q('Sam sees only his', '/api/db/get', { cookie: sam, body: { path: 'workspace/projects' } });
    await q('management sees all', '/api/db/get?path=workspace/projects', { cookie: mo });
    await q('Admin sees all', '/api/db/get?path=workspace/projects', { cookie: ann });
    await q('write a doc', '/api/db/set', db('set', { path: 'projects/p1/project/scope', data: { title: 'Scope', items: [1, 2, { a: 1 }], nested: { x: 1, y: 'two' }, n: 1.5 } }, pat));
    await q('read it', '/api/db/get?path=projects/p1/project/scope', { cookie: pat });
    await q('path with extra slashes', '/api/db/get?path=/projects//p1/project/scope/', { cookie: pat });
    await q('update with dots and delete', '/api/db/update', db('update', { path: 'projects/p1/project/scope', data: { 'nested.y': '__delete__', 'nested.z.deep': true, title: 'Scope 2', 'items.5': 'six', 'n': null } }, pat));
    await q('after update', '/api/db/get?path=projects/p1/project/scope', { cookie: pat });
    await q('update a missing doc', '/api/db/update', db('update', { path: 'projects/p1/project/nope', data: { a: 1 } }, pat));
    await q('set a non-object', '/api/db/set', db('set', { path: 'projects/p1/project/x', data: [1, 2] }, pat));
    for (const [i, d] of [{ t: 'b', n: 3, tags: ['x'] }, { t: 'a', n: 10, tags: ['y', 'x'] }, { t: 'c', n: 2 }, { t: 'a', n: 2, tags: [] }, { t: 'B', n: '7' }].entries()) await q('set note ' + i, '/api/db/set', db('set', { path: 'projects/p1/notes/n' + (4 - i), data: d }, pat));
    await q('add (a new id)', '/api/db/add', db('add', { path: 'projects/p1/other', data: { a: 1 } }, pat));
    await q('set notes/k1', '/api/db/set', db('set', { path: 'projects/p1/notes/k1', data: { t: 'z', n: 1 } }, pat));
    await q('set notes/k1/sub (not in the list)', '/api/db/set', db('set', { path: 'projects/p1/notes/k1/sub', data: { t: 'no' } }, pat));
    const Q = (query, name) => q(name, '/api/db/query', db('query', { path: 'projects/p1/notes', query }, pat));
    await Q({ where: [['t', '==', 'a']], orderBy: [['n', 'desc']] }, 'where == and orderBy desc');
    await Q({ where: [['n', '>', 2]], orderBy: [['t'], ['n']] }, 'where > and two sorts');
    await Q({ where: [['tags', 'array-contains', 'x']] }, 'array-contains');
    await Q({ where: [['t', 'in', ['a', 'c']]], limit: 2 }, 'in with limit');
    await Q({ orderBy: [['n', 'asc']] }, 'sort by mixed number and text');
    await Q({ where: [['t', '!=', 'a']], orderBy: [['t', 'asc']], limit: 2.7 }, 'not equal, limit 2.7');
    await Q({ where: [['t', 'like', 'a']] }, 'unsupported operator');
    await Q({}, 'all, in id order');
    await q('delete k1', '/api/db/delete', db('delete', { path: 'projects/p1/notes/k1' }, pat));
    await q('rev after writes', '/api/db/rev', { cookie: pat });
    await q('Sam may not read Pat project', '/api/db/get?path=projects/p1/project/scope', { cookie: sam });
    await q('Sam may not write it', '/api/db/set', db('set', { path: 'projects/p1/project/scope', data: { a: 1 } }, sam));
    await q('management reads it', '/api/db/get?path=projects/p1/project/scope', { cookie: mo });
    await q('management may not write', '/api/db/set', db('set', { path: 'projects/p1/project/scope', data: { a: 1 } }, mo));
    await q('nobody writes the activity log', '/api/db/add', db('add', { path: 'projects/p1/activity', data: { a: 1 } }, pat));
    await q('company setting: PM reads', '/api/db/get?path=workspace/company', { cookie: pat });
    await q('company setting: PM may not write', '/api/db/set', db('set', { path: 'workspace/company', data: { n: 'X' } }, pat));
    await q('company setting: Admin writes', '/api/db/set', db('set', { path: 'workspace/company', data: { n: 'X' } }, ann));
    await q('workspace doc: management may not write', '/api/db/set', db('set', { path: 'workspace/notes', data: { a: 1 } }, mo));
    await q('workspace doc: PM writes', '/api/db/set', db('set', { path: 'workspace/notes', data: { a: 1 } }, pat));
    await q('a path outside', '/api/db/get?path=secrets/x', { cookie: pat });
    await q('projects alone', '/api/db/get?path=projects/p1', { cookie: pat });
    await q('bad path', '/api/db/get?path=projects/../x', { cookie: pat });
    await q('no path', '/api/db/get', { cookie: pat });
    await q('unknown op', '/api/db/fly?path=workspace/notes', { cookie: pat });
    await q('list: only whole', '/api/db/update', db('update', { path: 'workspace/projects', data: { a: 1 } }, pat));
    await q('list: management may not save', '/api/db/set', db('set', { path: 'workspace/projects', data: { list: [] } }, mo));
    await q('first write makes Sam owner of a new id', '/api/db/set', db('set', { path: 'projects/p9/project/x', data: { a: 1 } }, sam));
    await q('access view for Pat', '/api/access', { cookie: pat });
    await q('access view for Admin', '/api/access', { cookie: ann });
    await q('Sam may not change Pat project team', '/api/access', { cookie: sam, body: { action: 'members', pid: 'p1', owners: ['sam@x.org'] } });
    await q('owners must be users', '/api/access', { cookie: pat, body: { action: 'members', pid: 'p1', owners: ['pat@x.org', 'ghost@x.org'] } });
    await q('management cannot be on the team', '/api/access', { cookie: pat, body: { action: 'members', pid: 'p1', owners: ['pat@x.org'], pms: ['mo@x.org'] } });
    await q('needs an owner', '/api/access', { cookie: pat, body: { action: 'members', pid: 'p1', owners: [] } });
    await q('Pat adds Sam as PM, Mo as viewer', '/api/access', { cookie: pat, body: { action: 'members', pid: 'p1', owners: [' PAT@x.org ', 'pat@x.org'], pms: ['sam@x.org', 'pat@x.org'], viewers: ['mo@x.org', 'sam@x.org'] } });
    await q('unknown access action', '/api/access', { cookie: pat, body: { action: 'x', pid: 'p1' } });
    await q('no such project', '/api/access', { cookie: ann, body: { action: 'members', pid: 'zz', owners: ['ann@x.org'] } });
    await q('Sam can now write p1', '/api/db/update', db('update', { path: 'projects/p1/project/scope', data: { by: 'sam' } }, sam));
    await q('Sam sees p1 in his list now', '/api/db/get?path=workspace/projects', { cookie: sam });
    await q('Sam saves his list without p1 (not owner: p1 stays)', '/api/db/set', db('set', { path: 'workspace/projects', data: { list: [{ id: 'p3', name: 'Gamma 2' }] } }, sam));
    await q('Pat list after Sam', '/api/db/get?path=workspace/projects', { cookie: pat });
    await q('Pat deletes Beta', '/api/db/set', db('set', { path: 'workspace/projects', data: { list: [{ id: 'p1', name: 'Alpha' }], current: 'p1' } }, pat));
    await q('Beta data gone', '/api/db/get?path=projects/p2/project/scope', { cookie: ann });
    await q('me for Sam', '/api/me', { cookie: sam });
    await q('me for management', '/api/me', { cookie: mo });
    await q('door.js', '/door.js', { cookie: pat });
    /* the audit lines written for all of this: the same, apart from times, hashes and random ids */
    const lines = fs.readFileSync(path.join(s.dir, 'audit.log'), 'utf8').split('\n').filter(Boolean).map(l => { const x = JSON.parse(l); delete x.at; delete x.h; return x; });
    out.push(['audit log', lines]);
    return out;
  });
  assert.strictEqual(r.rust.length, r.node.length);
  r.node.forEach(([name, n], i) => { const [, x] = r.rust[i]; assert.deepStrictEqual(x, n, 'differs at: ' + name); });
});

test('a Node data folder opens on the Rust server with everything in it, and the originals are kept', { skip: !have && 'build server-rs first' }, async () => {
  const dir = tmp();
  const a = await start('node', dir);
  const ann = (await call(a, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } })).cookie;
  await call(a, '/api/db/set', { cookie: ann, body: { path: 'workspace/projects', data: { list: [{ id: 'z', name: 'Project Z' }] } } });
  for (let i = 0; i < 30; i++) await call(a, '/api/db/set', { cookie: ann, body: { path: 'projects/z/risks/r' + String(i).padStart(2, '0'), data: { i, sev: ['High', 'Low', 'Medium'][i % 3], text: 'risk ' + i } } });
  await call(a, '/api/db/set', { cookie: ann, body: { path: 'projects/z/project/dataset', data: { data: { overview: { Project: 'Project Z' }, milestones: [{ id: 'M1' }] } } } });
  const reads = async s => [await call(s, '/api/db/get?path=workspace/projects', { cookie: ann }), await call(s, '/api/db/get?path=projects/z/project/dataset', { cookie: ann }),
    await call(s, '/api/db/query', { cookie: ann, body: { path: 'projects/z/risks', query: {} } }), await call(s, '/api/db/query', { cookie: ann, body: { path: 'projects/z/risks', query: { where: [['sev', '==', 'High']], orderBy: [['i', 'desc']] } } }),
    await call(s, '/api/access', { cookie: ann }), await call(s, '/api/db/rev', { cookie: ann })].map(x => x.json);
  const before = await reads(a);
  await a.stop();
  const dbJson = fs.readFileSync(path.join(dir, 'db.json'), 'utf8'), accJson = fs.readFileSync(path.join(dir, 'access.json'), 'utf8');
  const b = await start('rust', dir);
  try {
    assert.deepStrictEqual(await reads(b), before, 'the same documents, list, queries, members and revision');
    assert.ok(fs.existsSync(path.join(dir, 'pmpilot.db')), 'the database was made');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'), dbJson, 'db.json is left as it was');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'access.json'), 'utf8'), accJson, 'access.json is left as it was');
  } finally { await b.stop(); }
  const c = await start('rust', dir);
  try { assert.deepStrictEqual(await reads(c), before, 'and again after a restart (copied in once)'); } finally { await c.stop(); }
});
