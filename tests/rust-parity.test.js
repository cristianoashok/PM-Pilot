'use strict';
/* The Rust server (server-rs) must answer like the Node server (server/). Each check below runs the same requests
   against both, each with its own empty data folder, and compares status, body and the headers that matter.
   Covered (Tauri plan stages 2 to 7): pages and headers, first-account setup, sign in and out, wrong
   passwords and the 15-minute pause, People (add, role, password, remove, keep one Admin), the app page and its
   Content Security Policy, files, accounts and sessions shared between the servers, documents and access, approvals,
   AI, Jira, Confluence and Asana calls (what is sent upstream too), browser events and reading the audit log,
   and company sign-in (OIDC) against a mock identity provider.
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

/* Stages 5 and 6: approvals, AI, Jira, Confluence and Asana calls, browser events and reading the audit log.
   Both servers talk to the same small fake Anthropic, Jira and Asana; what each server sends upstream is compared too. */
const http = require('http');
function fakeUpstream(handler) {
  const S = { calls: [] };
  const server = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
    S.calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', key: req.headers['x-api-key'] || '', version: req.headers['anthropic-version'] || '', type: req.headers['content-type'] || '', body: b });
    const [st, out] = handler(req.method, req.url, b ? JSON.parse(b) : undefined); res.writeHead(st, { 'content-type': 'application/json' }); res.end(out === undefined ? '' : typeof out === 'string' ? out : JSON.stringify(out)); }); });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ S, base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(r => server.close(r)) })));
}
const anthropicFake = () => fakeUpstream((m, u, b) => {
  const last = String(b.messages[b.messages.length - 1].content);
  if (last === 'rate') return [429, { error: { message: 'slow down' } }];
  if (last === 'boom') return [500, { error: { message: 'kaput' } }];
  if (last === 'bad') return [500, 'not json'];
  return [200, { content: [{ type: 'text', text: 'Hi ' }, { type: 'tool_use', id: 't' }, { type: 'text', text: 'there: ' + last }], stop_reason: last === 'long' ? 'max_tokens' : 'end_turn' }];
});
const jiraFake = () => fakeUpstream((m, u, b) => {
  const p = u.split('?')[0], q = new URLSearchParams(u.split('?')[1] || '');
  if (/PZ-401/.test(p)) return [401, {}];
  if (/PZ-500/.test(p)) return [400, { errorMessages: ['Field x is bad', 'second'] }];
  if (p === '/rest/api/2/project/search') return [200, { values: [{ key: 'PZ', id: 10 }], total: 1 }];
  if (p === '/rest/api/3/search/jql') return [200, b.nextPageToken ? { issues: [{ key: 'PZ-2' }], isLast: true } : { issues: [{ key: 'PZ-1', fields: { summary: 'One' } }], nextPageToken: 'tok2' }];
  if (p === '/rest/agile/1.0/board') return [200, { values: [{ id: 1, type: 'scrum' }, { id: 2, type: 'kanban' }, { id: 3, type: 'scrum' }] }];
  if (p === '/rest/agile/1.0/board/1/sprint') return [200, q.get('startAt') === '0' ? { values: [{ id: 5, name: 'S1', state: 'closed', goal: 'x' }, { id: 6, name: 'S2', state: 'active' }], isLast: false } : { values: [{ id: 7, name: 'S3', state: 'future' }], isLast: true }];
  if (p === '/rest/agile/1.0/board/3/sprint') return [200, { values: [{ id: 6, name: 'S2', state: 'active' }, { id: 8, name: 'S4' }] }];
  if (p === '/rest/agile/1.0/board/1/configuration') return [404, { errorMessages: ['no board'] }];
  if (p === '/rest/agile/1.0/board/3/configuration') return [200, { estimation: { field: { fieldId: 'customfield_10016', displayName: 'Story points' } } }];
  if (p === '/rest/api/2/issue/PZ-1/transitions') return m === 'GET' ? [200, { transitions: [{ id: '31', name: 'Done' }] }] : [204];
  if (p === '/rest/api/2/issue/PZ-9/transitions') return [400, { errorMessages: ['cannot'] }];
  if (p === '/rest/api/2/issue/PZ-1/comment') return [201, { id: 'c1', body: b.body }];
  if (p === '/rest/api/2/issue/PZ-1') return [204];
  if (p === '/rest/api/2/issue') return [201, { key: 'PZ-9', id: '10009', self: 'x' }];
  if (p === '/wiki/api/v2/spaces') return [200, { results: [{ id: 'S1', key: 'PZ' }] }];
  if (p === '/wiki/api/v2/pages') return [200, { id: '77', title: b.title, _links: { webui: '/p/77' }, extra: 1 }];
  if (p === '/wiki/api/v2/pages/77') return m === 'GET' ? [200, { id: '77', title: 'Old title', version: { number: 4 } }] : [200, { id: '77', title: b.title, version: b.version }];
  return [404, { message: 'no such thing' }];
});

test('Rust server answers like the Node server: approvals, AI, Jira, Confluence, Asana, events and the audit log', { skip: !have && 'build server-rs first' }, async () => {
  const { hashOf } = require('../server/lib/approvals');
  const asanaFake = require('./fixtures/asana-fake');
  const ai = await anthropicFake(), jr = await jiraFake(), as = await asanaFake.start();
  const env = { ANTHROPIC_API_KEY: 'sk-test', ANTHROPIC_BASE_URL: ai.base, JIRA_SITE: jr.base + '/', JIRA_EMAIL: 'bot@x.org', JIRA_API_TOKEN: 'jt', ASANA_TOKEN: 'tok-asana', ASANA_BASE: as.base + '/', NO_PROXY: '127.0.0.1,localhost' };
  const strip = v => JSON.parse(JSON.stringify(v, (k, x) => (k === 'at' || k === 'created' ? '<date>' : k === 'token' ? '<token>' : k === 'id' && typeof x === 'string' && /^[A-Za-z0-9_-]{14}$/.test(x) ? '<id>' : x)));
  const flow = async s => {
    ai.S.calls.length = 0; jr.S.calls.length = 0; as.S.calls.length = 0; as.S.mode = 'board';
    const out = [];
    const q = async (name, p, o) => { const x = await call(s, p, o); out.push([name, { status: x.status, type: x.head['content-type'], body: x.json !== null ? strip(x.json) : x.text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<date>') }]); return x; };
    const ann = (await call(s, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } })).cookie;
    for (const [n, e, r] of [['Pat', 'pat@x.org', 'pm'], ['Mo', 'mo@x.org', 'management']]) await call(s, '/api/users', { cookie: ann, body: { action: 'add', name: n, email: e, password: 'correct horse battery', role: r } });
    const login = async e => (await call(s, '/auth/login', { body: { email: e, password: 'correct horse battery' } })).cookie;
    const pat = await login('pat@x.org'), mo = await login('mo@x.org');
    await call(s, '/api/db/set', { cookie: pat, body: { path: 'workspace/projects', data: { list: [{ id: 'p1', name: 'Alpha' }] } } });
    await call(s, '/api/db/set', { cookie: pat, body: { path: 'projects/p1/project/integrations', data: { jira: { projectKey: 'PZ' }, confluence: { spaceId: 'S1' } } } });
    await call(s, '/api/db/set', { cookie: pat, body: { path: 'projects/p1/project/jira_fields', data: { map: { points: 'customfield_10016', none: '' }, extra: [{ id: 'customfield_10030' }], fill: { customfield_777: 'x' } } } });
    const P = { 'x-pmp-project': 'p1' };
    const mcp = (name, tool, input, cookie, headers) => q(name, '/api/mcp/' + tool, { cookie: cookie || pat, body: input === undefined ? {} : input, headers: Object.assign({}, P, headers || {}) });
    const approve = async (items, cookie) => (await q('approve ' + items.map(i => i.tool).join('+'), '/api/approve', { cookie: cookie || pat, headers: P, body: { items } })).json;
    const item = (tool, input) => ({ tool, hash: hashOf(tool, input) });

    /* AI */
    await q('ai: text', '/api/ai', { cookie: pat, body: { input: 'hello' } });
    await q('ai: turns, quick tier', '/api/ai', { cookie: mo, body: { input: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 5 }], modelTier: 'quick', maxTokens: 100 } });
    await q('ai: last turn not the user', '/api/ai', { cookie: pat, body: { input: [{ role: 'assistant', content: 'x' }] } });
    await q('ai: rate limited', '/api/ai', { cookie: pat, body: { input: 'rate' } });
    await q('ai: upstream error', '/api/ai', { cookie: pat, body: { input: 'boom', modelTier: 'complex' } });
    await q('ai: not JSON', '/api/ai', { cookie: pat, body: { input: 'bad' } });
    await q('ai: truncated, unknown tier', '/api/ai', { cookie: pat, body: { input: 'long', modelTier: 'nonsense' } });
    await q('ai: no input', '/api/ai', { cookie: pat, body: {} });
    await q('ai: bad JSON', '/api/ai', { cookie: pat, body: '{x' });

    /* reads */
    await mcp('sites', 'getAccessibleAtlassianResources');
    await mcp('projects', 'getVisibleJiraProjects', { maxResults: 5 }, mo);
    await mcp('search', 'searchJiraIssuesUsingJql', { jql: 'project = PZ', fields: ['summary'] });
    await mcp('search page 2', 'searchJiraIssuesUsingJql', { jql: 'project = PZ', nextPageToken: 'tok2' });
    await mcp('sprints', 'getJiraBoardSprints', { projectKey: 'PZ' });
    await mcp('sprints: bad key', 'getJiraBoardSprints', { projectKey: '1bad' });
    await mcp('board config', 'getJiraBoardConfig', { projectKey: 'PZ' });
    await mcp('transitions', 'getTransitionsForJiraIssue', { issueIdOrKey: 'PZ-1' });
    await mcp('spaces', 'getConfluenceSpaces', {});
    await mcp('unknown tool', 'getFooBar', {});
    await mcp('broken tool name', '%E0%A4%A', {});
    await mcp('null body', 'getConfluenceSpaces', null);
    await mcp('not my project header', 'getConfluenceSpaces', {}, pat, { 'x-pmp-project': 'p9' });
    await mcp('asana workspaces', 'getAsanaWorkspaces');
    await mcp('asana projects', 'getAsanaProjects', { workspaceGid: '77' });
    await mcp('asana: bad workspace', 'getAsanaProjects', { workspaceGid: 'x' });
    await mcp('asana project (board)', 'getAsanaProjectData', { projectGid: '555' });
    await mcp('asana project, 5 tasks', 'getAsanaProjectData', { projectGid: '555', maxTasks: '5' });
    as.S.mode = 'statusfield'; await mcp('asana project (status field)', 'getAsanaProjectData', { projectGid: 555 });
    as.S.mode = 'plain'; await mcp('asana project (plain)', 'getAsanaProjectData', { projectGid: '555', maxTasks: 0 });

    /* writes need an approval, only within the project's rules */
    const edit = { cloudId: 'site', issueIdOrKey: 'PZ-1', fields: { duedate: '2026-12-31', customfield_10016: 3, customfield_777: 'y' } };
    await mcp('management may not write', 'editJiraIssue', edit, mo);
    await mcp('no approval', 'editJiraIssue', edit);
    await mcp('another project item', 'editJiraIssue', Object.assign({}, edit, { issueIdOrKey: 'OT-1' }));
    await mcp('a field PM Pilot does not manage', 'editJiraIssue', Object.assign({}, edit, { fields: { customfield_999: 1, summary: 'x' } }));
    await mcp('nothing to change', 'editJiraIssue', Object.assign({}, edit, { fields: {} }));
    await mcp('extra top-level key', 'editJiraIssue', Object.assign({ evil: 1 }, edit));
    await approve([], pat);
    await approve([item('getVisibleJiraProjects', {})]);
    await approve([{ tool: 'a b', hash: 'x' }]);
    await q('management may not approve', '/api/approve', { cookie: mo, headers: P, body: { items: [item('editJiraIssue', edit)] } });
    const t1 = await approve([item('editJiraIssue', edit)]);
    await mcp('approved edit', 'editJiraIssue', edit, pat, { 'x-pmp-approval': t1.token });
    await mcp('the same token twice', 'editJiraIssue', edit, pat, { 'x-pmp-approval': t1.token });
    const create = { cloudId: 'site', projectKey: 'PZ', issueTypeName: 'Story', summary: 'New story', description: 'Text\nmore', parent: 'PZ-1', additional_fields: { labels: ['a'], customfield_777: 'x', customfield_10016: 2.5 }, transition: { id: '31' } };
    const comment = { cloudId: 'site', issueIdOrKey: 'PZ-1', commentBody: 'Looks good' };
    const move = { cloudId: 'site', issueIdOrKey: 'PZ-1', transition: { id: '31' } };
    const page = { cloudId: 'site', spaceId: 'S1', title: 'Charter', body: '<p>Hi</p>', parentId: '12' };
    const upd = { cloudId: 'site', pageId: '77', body: '<p>New</p>', versionMessage: 'from PM Pilot' };
    const batch = await approve([item('createJiraIssue', create), item('createJiraIssue', create), item('addCommentToJiraIssue', comment), item('transitionJiraIssue', move), item('createConfluencePage', page), item('updateConfluencePage', upd)]);
    const ab = await approve([item('createJiraIssue', create)], ann);
    await mcp("another person's token", 'createJiraIssue', create, pat, { 'x-pmp-approval': ab.token });
    await mcp('create 1', 'createJiraIssue', create, pat, { 'x-pmp-approval': batch.token });
    await mcp('create 2', 'createJiraIssue', create, pat, { 'x-pmp-approval': batch.token });
    await mcp('create 3 (only two approved)', 'createJiraIssue', create, pat, { 'x-pmp-approval': batch.token });
    await mcp('a changed payload', 'addCommentToJiraIssue', Object.assign({}, comment, { commentBody: 'Changed' }), pat, { 'x-pmp-approval': batch.token });
    await mcp('comment', 'addCommentToJiraIssue', comment, pat, { 'x-pmp-approval': batch.token });
    await mcp('transition', 'transitionJiraIssue', move, pat, { 'x-pmp-approval': batch.token });
    await mcp('page', 'createConfluencePage', page, pat, { 'x-pmp-approval': batch.token });
    await mcp('page update', 'updateConfluencePage', upd, pat, { 'x-pmp-approval': batch.token });
    await mcp('the batch is used up', 'updateConfluencePage', upd, pat, { 'x-pmp-approval': batch.token });
    await mcp('create in another Jira project', 'createJiraIssue', Object.assign({}, create, { projectKey: 'XX' }));
    await mcp('create with an unmapped field', 'createJiraIssue', Object.assign({}, create, { additional_fields: { customfield_1: 1 } }));
    await mcp('page in another space', 'createConfluencePage', Object.assign({}, page, { spaceId: 'S2' }));
    const bad = { cloudId: 'site', issueIdOrKey: 'PZ-401', fields: { duedate: '2027-01-01' } }, bad2 = { cloudId: 'site', issueIdOrKey: 'PZ-500', fields: { labels: ['x'] } };
    const t2 = await approve([item('editJiraIssue', bad), item('editJiraIssue', bad2)]);
    await mcp('Jira refuses the sign-in', 'editJiraIssue', bad, pat, { 'x-pmp-approval': t2.token });
    await mcp('Jira error messages', 'editJiraIssue', bad2, pat, { 'x-pmp-approval': t2.token });

    /* events from the browser */
    const evt = (name, b, cookie, headers) => q(name, '/api/audit', { cookie: cookie || pat, body: b, headers });
    await evt('charter event', { kind: 'charter', action: 'Saved charter', detail: 'version 2', target: 'Charter.docx', project: 'p1' });
    await evt('unknown kind is client', { kind: 'weird', action: 'Clicked', event: 'Hello World! éx', ok: false });
    await evt('no action', { kind: 'risk', action: '', project: 'p1' });
    await evt('not on the project', { action: 'x', project: 'p9' });
    await evt('no activity line', { action: 'Quiet', project: 'p1', activity: false });
    await evt('management: no activity line', { action: 'Looked', project: 'p1', kind: 'team' }, mo);
    await evt('another site', { action: 'x' }, pat, { origin: 'https://evil.example' });
    await q('activity list', '/api/db/get?path=projects/p1/activity', { cookie: pat });
    let n = 0, st = 200; while (st === 200 && n < 300) { st = (await call(s, '/api/audit', { cookie: mo, body: { action: 'tick' } })).status; n++; }
    out.push(['events allowed per minute', [n, st]]);

    /* reading the audit log */
    await q('PM may not read the log', '/api/audit', { cookie: pat });
    await q('log: kind charter', '/api/audit?kind=charter', { cookie: ann });
    await q('log: search', '/api/audit?q=SAVED', { cookie: ann });
    await q('log: by user', '/api/audit?user=PAT@X.ORG&action=jira.&limit=4', { cookie: ann });
    await q('log: project and dates', '/api/audit?project=p1&since=2000-01-01&until=2999-01-01&limit=6', { cookie: ann });
    await q('log: denied', '/api/audit?kind=denied', { cookie: ann });
    await q('log: csv', '/api/audit?format=csv&kind=write', { cookie: ann });
    await q('log: json', '/api/audit?format=json&limit=5', { cookie: ann });
    await q('log: everything', '/api/audit?limit=5000', { cookie: ann });
    await q('log: none', '/api/audit?limit=-1', { cookie: ann });
    out.push(['sent to the AI service', ai.S.calls.map(c => JSON.stringify(c))]);
    out.push(['sent to Jira', jr.S.calls.map(c => JSON.stringify(c))]);
    out.push(['sent to Asana', as.S.calls.slice()]);
    return out;
  };
  try {
    const a = await start('node', tmp(), env); let node; try { node = await flow(a); } finally { await a.stop(); }
    const b = await start('rust', tmp(), env); let rust; try { rust = await flow(b); } finally { await b.stop(); }
    assert.strictEqual(rust.length, node.length);
    node.forEach(([name, x], i) => assert.deepStrictEqual(rust[i][1], x, 'differs at: ' + name));
    /* and the flow did what it says, so the comparison is not of two refusals */
    const st = Object.fromEntries(node.filter(x => x[1] && x[1].status).map(([k, v]) => [k, v.status]));
    assert.deepStrictEqual([st['ai: text'], st['ai: rate limited'], st['approved edit'], st['the same token twice'], st['create 2'], st['create 3 (only two approved)'], st['page update'], st['asana project (board)'], st['Jira refuses the sign-in'], st['log: csv']], [200, 429, 200, 403, 200, 403, 200, 200, 502, 200]);
    assert.deepStrictEqual(node.find(x => x[0] === 'events allowed per minute')[1], [240, 429]);
  } finally { await ai.close(); await jr.close(); await as.close(); }
});

/* Stage 7: company sign-in (OIDC). Both servers run as team servers (not desktop mode) against the same mock identity
   provider; the sign-in addresses, cookies, pages, errors, audit lines and what is sent to the provider are compared. */
const net = require('net');
const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function startTeam(kind, extra) {
  const port = await freePort(), dir = tmp(), cwd = tmp();
  const env = Object.assign({}, process.env, { PORT: String(port), BASE_URL: 'http://127.0.0.1:' + port, DATA_DIR: dir, PMP_ROOT: ROOT, PMP_NO_SEED: '1', NO_PROXY: '127.0.0.1,localhost' }, extra);
  const p = kind === 'node' ? spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd }) : spawn(RUST, [], { env, cwd });
  let err = ''; p.stderr.on('data', d => { err += d; });
  const exited = new Promise(r => p.on('exit', code => r(code)));
  for (let i = 0; i < 100; i++) {
    const done = await Promise.race([exited.then(c => ({ c })), new Promise(r => setTimeout(r, 100))]); if (done) return { exited: done.c, err };
    try { if ((await fetch('http://127.0.0.1:' + port + '/healthz')).ok) break; } catch (e) { /* not yet */ }
  }
  return { url: 'http://127.0.0.1:' + port, dir, stop: () => { p.kill('SIGTERM'); return exited; } };
}
async function mockIdp() {
  const jose = require('jose');
  const good = await jose.generateKeyPair('RS256'), other = await jose.generateKeyPair('RS256');
  const jwk = await jose.exportJWK(good.publicKey); jwk.kid = 'k1'; jwk.alg = 'RS256'; jwk.use = 'sig';
  const idp = { next: null, calls: [], tokenStatus: 200, opt: {} };
  idp.token = async claims => { const o = idp.opt; let j = new jose.SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(o.iss || idp.issuer).setAudience(o.aud || 'cid').setIssuedAt();
    j = j.setExpirationTime(o.expired ? Math.floor(Date.now() / 1000) - 60 : '5m'); return j.sign(o.badKey ? other.privateKey : good.privateKey); };
  idp.server = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', async () => {
    idp.calls.push(q.method + ' ' + q.url + (b ? ' ' + b : ''));
    const send = (o, st) => { r.writeHead(st || 200, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.url.startsWith('/.well-known')) return send({ issuer: idp.issuer, authorization_endpoint: idp.issuer + '/authorize?tenant=a+b&prompt=login', token_endpoint: idp.issuer + '/token', jwks_uri: idp.issuer + '/jwks' });
    if (q.url === '/jwks') return send({ keys: [jwk] });
    if (q.url === '/token') return idp.tokenStatus !== 200 ? send({ error: 'invalid_grant' }, idp.tokenStatus) : send({ id_token: await idp.token(idp.next), access_token: 'a' });
    send({}, 404); }); });
  await new Promise(r => idp.server.listen(0, '127.0.0.1', r)); idp.issuer = 'http://127.0.0.1:' + idp.server.address().port; return idp;
}

test('Rust server answers like the Node server: company sign-in (OIDC)', { skip: !have && 'build server-rs first' }, async () => {
  const idp = await mockIdp();
  const env = { AUTH_MODE: 'oidc', OIDC_ISSUER: idp.issuer + '/', OIDC_CLIENT_ID: 'cid', OIDC_CLIENT_SECRET: 's e/cret', OIDC_SCOPE: 'openid email', OIDC_ADMIN_VALUES: 'Admin, boss', OIDC_PM_VALUES: 'pm', OIDC_MANAGEMENT_VALUES: 'management' };
  const hide = t => String(t).replace(/127\.0\.0\.1(:|%3A)\d+/g, 'HOST').replace(/(state|nonce|code_challenge|code_verifier)=[A-Za-z0-9_-]+/g, '$1=<r>');
  const flow = async s => {
    idp.calls.length = 0; idp.tokenStatus = 200; idp.opt = {};
    const out = [];
    const raw = (p, cookie, method) => fetch(s.url + p, { redirect: 'manual', method: method || 'GET', headers: cookie ? { cookie } : {} });
    const cookiesOf = r => r.headers.getSetCookie();
    const rec = async (name, r) => { const text = await r.text(); let body; try { body = JSON.parse(text); } catch (e) { body = text.replace(/127\.0\.0\.1:\d+/g, 'HOST'); }
      out.push([name, { status: r.status, location: hide(r.headers.get('location') || ''), type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), cookies: cookiesOf(r).map(c => c.replace(/=[^;]+;/, '=<v>;')), body }]); return r; };
    const signIn = async (name, claims, o) => {
      o = o || {}; const login = await rec(name + ': login', await raw('/auth/login' + (o.q || ''), o.cookie));
      const u = new URL(login.headers.get('location')), pend = cookiesOf(login).find(c => c.startsWith('pmp_oidc=')).split(';')[0];
      idp.next = Object.assign({ nonce: u.searchParams.get('nonce') }, claims); if (o.nonce !== undefined) { if (o.nonce === null) delete idp.next.nonce; else idp.next.nonce = o.nonce; }
      const cb = await rec(name + ': callback', await raw('/auth/callback?code=abc' + (o.noState ? '' : '&state=' + (o.state || u.searchParams.get('state'))) + (o.error ? '&error=' + o.error : ''), o.noPending ? '' : (o.pending || pend)));
      const sess = cookiesOf(cb).find(c => c.startsWith('pmp_session=')); return { u, pend, cb, session: sess ? sess.split(';')[0] : '' };
    };
    await rec('app before sign-in', await raw('/'));
    await rec('api before sign-in', await raw('/api/me'));
    await rec('no first-account setup in company mode', await raw('/auth/setup', '', 'POST'));
    const mgr = await signIn('management', { email: ' Boss@X.org ', email_verified: true, name: 'Bo', roles: ['management'] });
    await rec('me (management)', await raw('/api/me', mgr.session));
    const adm = await signIn('admin by a scalar claim, any case', { email: 'ann@x.org', email_verified: 'true', roles: 'BOSS' });
    await rec('me (admin, no name: the email)', await raw('/api/me', adm.session));
    await rec('no People page in company mode', await raw('/users', adm.session));
    await rec('no People API in company mode', await raw('/api/users', adm.session));
    await rec('access view lists nobody', await raw('/api/access', adm.session));
    await rec('audit page', await raw('/audit', adm.session));
    const pm = await signIn('pm', { email: 'pat@x.org', email_verified: true, name: 'Pat', roles: ['intern', 'PM'] });
    await rec('app page', await raw('/', pm.session));
    await signIn('no role', { email: 'rando@x.org', email_verified: true, name: 'R <b>', roles: ['intern'] });
    await signIn('no roles claim', { email: 'r2@x.org', email_verified: true });
    await signIn('wrong nonce', { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { nonce: 'not-ours' });
    await signIn('no nonce', { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { nonce: null });
    await signIn('email not verified', { email: 'a@x.org', email_verified: false, roles: ['pm'] });
    await signIn('email_verified missing', { email: 'a@x.org', roles: ['pm'] });
    await signIn('no email', { email_verified: true, roles: ['pm'] });
    await signIn('someone else\'s state', { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { state: 'nope' });
    await signIn('no state', { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { noState: true });
    await signIn('no sign-in cookie', { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { noPending: true });
    await signIn('a session is not a sign-in state', { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { pending: 'pmp_oidc=' + pm.session.split('=')[1] });
    await rec('a sign-in state is not a session', await raw('/api/me', 'pmp_session=' + mgr.pend.split('=')[1]));
    idp.opt = { badKey: true }; await signIn('signed by another key', { email: 'a@x.org', email_verified: true, roles: ['pm'] });
    idp.opt = { aud: 'other' }; await signIn('for another client', { email: 'a@x.org', email_verified: true, roles: ['pm'] });
    idp.opt = { iss: 'https://evil.example' }; await signIn('from another issuer', { email: 'a@x.org', email_verified: true, roles: ['pm'] });
    idp.opt = { expired: true }; await signIn('expired token', { email: 'a@x.org', email_verified: true, roles: ['pm'] });
    idp.opt = {}; idp.tokenStatus = 400; await signIn('provider refuses the code', { email: 'a@x.org', email_verified: true, roles: ['pm'] }); idp.tokenStatus = 200;
    /* silent sign-in once a person has signed in before */
    await signIn('silent sign-in tried', { email: 'pat@x.org', email_verified: true, roles: ['pm'] }, { cookie: 'pmp_sso=1', error: 'login_required' });
    await signIn('silent sign-in, other error', { email: 'pat@x.org', email_verified: true, roles: ['pm'] }, { cookie: 'pmp_sso=1', error: 'access_denied' });
    await signIn('interactive, login_required', { email: 'pat@x.org', email_verified: true, roles: ['pm'] }, { error: 'login_required' });
    await signIn('silent=0 even with the cookie', { email: 'pat@x.org', email_verified: true, roles: ['pm'] }, { cookie: 'pmp_sso=1', q: '?silent=0' });
    await signIn('silent=1 asked for', { email: 'pat@x.org', email_verified: true, roles: ['pm'] }, { q: '?silent=1' });
    await rec('sign out', await raw('/auth/logout', pm.session));
    out.push(['sent to the provider', idp.calls.map(hide)]);
    out.push(['audit log', fs.readFileSync(path.join(s.dir, 'audit.log'), 'utf8').split('\n').filter(Boolean).map(l => { const x = JSON.parse(l); delete x.at; delete x.h; return x; })]);
    return out;
  };
  try {
    const a = await startTeam('node', env); let node; try { node = await flow(a); } finally { await a.stop(); }
    const b = await startTeam('rust', env); let rust; try { rust = await flow(b); } finally { await b.stop(); }
    assert.strictEqual(rust.length, node.length);
    node.forEach(([name, x], i) => assert.deepStrictEqual(rust[i][1], x, 'differs at: ' + name));
    const st = Object.fromEntries(node.map(([k, v]) => [k, v.status]));
    assert.deepStrictEqual([st['management: callback'], st['me (management)'], st['no role: callback'], st['wrong nonce: callback'], st['email not verified: callback'], st['signed by another key: callback'], st['silent sign-in tried: callback']], [302, 200, 403, 401, 403, 401, 302]);
    /* settings the Node server refuses to start with, the Rust server refuses too */
    for (const bad of [{ AUTH_MODE: 'ldap' }, { AUTH_MODE: 'oidc' }]) {
      const [n, r] = [await startTeam('node', bad), await startTeam('rust', bad)];
      assert.ok(n.exited && r.exited, 'both stop: ' + JSON.stringify(bad));
      const msg = bad.AUTH_MODE === 'ldap' ? 'AUTH_MODE must be "local" or "oidc"' : 'OIDC needs OIDC_ISSUER and OIDC_CLIENT_ID';
      assert.ok(n.err.includes(msg) && r.err.includes(msg), msg);
    }
  } finally { idp.server.close(); }
});
